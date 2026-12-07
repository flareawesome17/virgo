import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ChatCrewService } from '../messages/crew/chat-crew.service';
import { MoneyPayMethodsService, type PayCardMethod } from '../money/money-pay-methods.service';
import { NotifyService } from '../notifications/notify.service';
import { MEDIA_LOCAL_ZONE } from '../storage/capture-time';
import { isPastCalendarDate } from '../common/validators/calendar-date';
import { shownName } from '../common/display-name';

/** The two people on a booking, and which one the reader is. */
export type BookingSide = 'poster' | 'creative';

export interface Booking {
  id: string;
  applicationId: string;
  postId: string;
  postTitle: string;
  postSlug: string;
  /** Which side the reader is on. Every screen branches on this. */
  yourSide: BookingSide;
  /** The other person, as much of them as is public. */
  otherParty: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
    handle: string | null;
  };
  role: string | null;
  eventDate: string | null;
  location: string | null;
  /** Centavos, like every other money field. */
  rateMinor: number | null;
  currency: string;
  notes: string | null;
  /**
   * Whether the creative has agreed to the terms as they currently stand.
   *
   * One flag, not a pair. The poster writes the terms — that is their part —
   * and the creative agrees or does not, which is what hiring somebody is.
   * Asking the poster to also confirm their own offer was a step with no
   * decision in it.
   *
   * Any edit clears it, so this is always about the terms on screen now.
   */
  confirmed: boolean;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * How to pay the creative, for the poster who owes them: their main way to
   * pay, once they have confirmed and while the booking stands. Null when
   * they have none yet. Absent on a list, on the creative's own view, and
   * before confirming — a way to pay is shown to who pays, when they owe.
   */
  payTo?: PayCardMethod | null;
}

interface BookingRow {
  id: string;
  application_id: string;
  post_id: string;
  poster_id: string;
  creative_id: string;
  role: string | null;
  event_date: string | null;
  location: string | null;
  rate_minor: number | null;
  currency: string;
  notes: string | null;
  poster_confirmed_at: Date | null;
  creative_confirmed_at: Date | null;
  locked_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Date;
  updated_at: Date;
  post_title: string;
  post_slug: string;
  other_id: string;
  other_name: string | null;
  other_avatar_url: string | null;
  other_handle: string | null;
  conversation_id: string | null;
}

/** What either side may change while the booking is unlocked. */
export interface BookingPatch {
  role?: string | null;
  eventDate?: string | null;
  location?: string | null;
  rateMinor?: number | null;
  notes?: string | null;
}

/** Said when a booking was cancelled before a write reached it. */
const CANCELLED = 'This booking was cancelled';

/** Said when the creative confirms terms that changed since their screen read them. */
export const TERMS_CHANGED =
  'The terms changed since you opened them. Look them over, then confirm again.';

/**
 * The creative's confirmation, only of the terms they were shown.
 *
 * The same moment under two names: creative_confirmed_at is what happened,
 * locked_at is what it means. They moved apart only while agreement needed
 * two people. $3 is the updatedAt the app showed, or null from an older app;
 * within a millisecond, because the app has it to the millisecond and
 * Postgres keeps microseconds.
 */
export const CONFIRM_SQL = `update job_bookings
          set creative_confirmed_at = now(),
              locked_at             = now()
        where id = $1 and creative_id = $2
          and cancelled_at is null
          and creative_confirmed_at is null
          and ($3::timestamptz is null
               or abs(extract(epoch from (updated_at - $3::timestamptz))) < 0.001)
        returning id`;

/**
 * Cancels booking $1 for participant $2, with reason $3, once.
 *
 * Its application is released in the same statement (released_at, 127): the
 * role is open again, and so is applying for it. Before, the application
 * stayed accepted for ever, and one application per person per role meant
 * the creative whose booking fell through could never be booked for that
 * role again, by applying or by being accepted.
 */
export const CANCEL_SQL = `with cancelled as (
         update job_bookings
            set cancelled_at = now(), cancelled_by = $2, cancel_reason = $3
          where id = $1 and (poster_id = $2 or creative_id = $2)
            -- Once: a second cancel would restamp who cancelled it and why.
            and cancelled_at is null
          returning id, application_id
       ), released as (
         update hiring_applications a
            set released_at = now()
           from cancelled c
          where a.id = c.application_id and a.released_at is null
       )
       select id from cancelled`;

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifier: NotifyService,
    // Optional so a module without Money still builds; payTo is then absent.
    @Optional() private readonly payMethods?: MoneyPayMethodsService,
    // Optional for the same reason: without it the crew chat keeps somebody
    // whose booking fell through.
    @Optional() private readonly crews?: ChatCrewService,
  ) {}

  /**
   * Everything the reader needs, from either side.
   *
   * `$1` appears throughout as "me", which is what makes one query serve both
   * the poster's view and the creative's — the alternative is two nearly
   * identical selects that drift.
   */
  private select(): string {
    return `
      select b.*,
             p.title as post_title,
             p.slug  as post_slug,
             o.id    as other_id,
             o.display_name as other_name,
             o.avatar_url   as other_avatar_url,
             case when o.public_profile then o.handle end as other_handle,
             (select c.id
                from conversations c
                join conversation_participants cp1
                  on cp1.conversation_id = c.id and cp1.user_id = b.poster_id
                join conversation_participants cp2
                  on cp2.conversation_id = c.id and cp2.user_id = b.creative_id
               where c.is_group = false
               limit 1) as conversation_id
        from job_bookings b
        join hiring_posts p on p.id = b.post_id
        join users o
          on o.id = case when b.poster_id = $1 then b.creative_id else b.poster_id end`;
  }

  private present(row: BookingRow, viewerId: string): Booking {
    const yourSide: BookingSide =
      row.poster_id === viewerId ? 'poster' : 'creative';

    return {
      id: row.id,
      applicationId: row.application_id,
      postId: row.post_id,
      postTitle: row.post_title,
      postSlug: row.post_slug,
      yourSide,
      otherParty: {
        id: row.other_id,
        displayName: shownName(row.other_name),
        avatarUrl: row.other_avatar_url,
        handle: row.other_handle,
      },
      role: row.role,
      eventDate: row.event_date,
      location: row.location,
      rateMinor: row.rate_minor,
      currency: row.currency,
      notes: row.notes,
      confirmed: !!row.creative_confirmed_at,
      confirmedAt: row.creative_confirmed_at?.toISOString() ?? null,
      cancelledAt: row.cancelled_at?.toISOString() ?? null,
      cancelReason: row.cancel_reason,
      conversationId: row.conversation_id,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * Creates the booking that acceptance implies.
   *
   * Called from inside HiringService.respond's transaction, so a booking and
   * an acceptance land together or not at all — an accepted application with
   * no booking would be exactly the state this feature exists to remove.
   *
   * Pre-filled from the post: whatever was advertised is the obvious opening
   * position, and both sides can change it before either confirms.
   */
  async createForAcceptance(
    client: PoolClient,
    input: {
      applicationId: string;
      postId: string;
      posterId: string;
      creativeId: string;
      role: string | null;
      eventDate: string | null;
      location: string | null;
      rateMinor: number | null;
    },
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `insert into job_bookings
         (application_id, post_id, poster_id, creative_id,
          role, event_date, location, rate_minor)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       -- Re-accepting an application that already has one must not fail the
       -- whole transaction.
       on conflict (application_id) do nothing
       returning id`,
      [
        input.applicationId,
        input.postId,
        input.posterId,
        input.creativeId,
        input.role,
        input.eventDate,
        input.location,
        input.rateMinor,
      ],
    );
    if (rows[0]) return rows[0].id;

    // The conflict path. Deliberately a second read rather than an upsert that
    // touches the row to force a return: this booking may already have terms
    // both people confirmed, and a no-op update would still fire the
    // updated_at trigger and make an agreement look freshly changed.
    const existing = await client.query<{ id: string }>(
      'select id from job_bookings where application_id = $1',
      [input.applicationId],
    );
    return existing.rows[0].id;
  }

  /** Every booking the caller is on, either side. */
  async list(userId: string): Promise<Booking[]> {
    const rows = await this.db.query<BookingRow>(
      `${this.select()}
        where b.poster_id = $1 or b.creative_id = $1
        order by b.cancelled_at nulls first, b.event_date nulls last, b.created_at desc
        limit 100`,
      [userId],
    );
    return rows.map((row) => this.present(row, userId));
  }

  /**
   * One booking.
   *
   * Scoped by participation, never by id alone — a booking id must not be
   * enough to read what two other people agreed and what it pays.
   */
  async byId(userId: string, id: string): Promise<Booking> {
    const row = await this.db.queryOne<BookingRow>(
      `${this.select()} where b.id = $2 and (b.poster_id = $1 or b.creative_id = $1)`,
      [userId, id],
    );
    if (!row) throw new NotFoundException('Booking not found');
    const booking = this.present(row, userId);
    // The poster pays: once the creative has confirmed, and while it stands,
    // the poster sees the creative's main way to pay. Nobody else does.
    if (
      this.payMethods &&
      booking.yourSide === 'poster' &&
      booking.confirmed &&
      !booking.cancelledAt
    ) {
      booking.payTo = await this.payMethods.mainCardOf(row.creative_id);
    }
    return booking;
  }

  private async requireOpen(userId: string, id: string): Promise<BookingRow> {
    const row = await this.db.queryOne<BookingRow>(
      `${this.select()} where b.id = $2 and (b.poster_id = $1 or b.creative_id = $1)`,
      [userId, id],
    );
    if (!row) throw new NotFoundException('Booking not found');
    if (row.cancelled_at) {
      throw new BadRequestException(CANCELLED);
    }
    return row;
  }

  /**
   * Changes the terms, and un-agrees them.
   *
   * Only the poster. They are the one hiring and paying, and the terms are
   * their offer; the creative's answer is to confirm it or not. Letting both
   * sides edit turned the booking into a negotiation carried out by editing a
   * form at each other, which is a worse way to argue about a rate than the
   * chat sitting next to it — and it made "who changed this" a question the
   * record could not answer.
   *
   * Clearing both confirmations is still the entire mechanism, and it is what
   * stops this being one-sided: the poster can move the rate, but doing so
   * takes the creative's agreement away with it, so nothing is ever agreed
   * that both people have not confirmed as it stands now. A locked booking
   * stays editable for the same reason — plans change — but editing unlocks it.
   */
  async update(userId: string, id: string, patch: BookingPatch): Promise<Booking> {
    const row = await this.requireOpen(userId, id);

    if (row.poster_id !== userId) {
      throw new ForbiddenException(
        'Only the person who posted the job can change the terms. Ask them in the chat.',
      );
    }

    const touches = (Object.keys(patch) as (keyof BookingPatch)[]).filter(
      (k) => patch[k] !== undefined,
    );
    if (touches.length === 0) {
      throw new BadRequestException('Nothing to change');
    }

    /*
     * Only what actually changed counts.
     *
     * Saving the form unchanged cleared both confirmations all the same, and
     * told the creative the terms had moved when nothing had — so they had to
     * agree again to exactly what they had already agreed to.
     */
    const stored: Record<keyof BookingPatch, unknown> = {
      role: row.role,
      eventDate: row.event_date,
      location: row.location,
      rateMinor: row.rate_minor,
      notes: row.notes,
    };
    const changed = touches.filter((k) => (patch[k] ?? null) !== (stored[k] ?? null));
    if (changed.length === 0) return this.byId(userId, id);
    if (
      changed.includes('eventDate') &&
      patch.eventDate != null &&
      isPastCalendarDate(patch.eventDate)
    ) {
      throw new BadRequestException('That date has already passed');
    }
    if (patch.rateMinor != null && patch.rateMinor < 0) {
      throw new BadRequestException('A rate cannot be negative');
    }
    // The most a role can be posted at. Past an int it was a server error.
    if (patch.rateMinor != null && patch.rateMinor > 50_000_000) {
      throw new BadRequestException('A rate can be at most ₱500,000');
    }

    const saved = await this.db.query(
      `update job_bookings
          set role       = case when $3::boolean then $4::text else role end,
              event_date = case when $5::boolean then $6::date else event_date end,
              location   = case when $7::boolean then $8::text else location end,
              rate_minor = case when $9::boolean then $10::int else rate_minor end,
              notes      = case when $11::boolean then $12::text else notes end,
              -- The terms moved, so nobody has agreed to these ones yet.
              poster_confirmed_at   = null,
              creative_confirmed_at = null,
              locked_at             = null
        where id = $1 and poster_id = $2
          -- Cancelled since the read above: a cancelled booking's terms stay
          -- as they were when it ended.
          and cancelled_at is null
        returning id`,
      [
        id,
        userId,
        patch.role !== undefined,
        patch.role ?? null,
        patch.eventDate !== undefined,
        patch.eventDate ?? null,
        patch.location !== undefined,
        patch.location ?? null,
        patch.rateMinor !== undefined,
        patch.rateMinor ?? null,
        patch.notes !== undefined,
        patch.notes ?? null,
      ],
    );
    if (saved.length === 0) throw new BadRequestException(CANCELLED);

    // Always the creative: the guard above is what makes that true.
    await this.notifier.notify([row.creative_id], {
      topic: 'booking',
      title: row.locked_at ? 'Booking terms changed' : 'Booking updated',
      body: row.locked_at
        ? `The terms for “${row.post_title}” changed. Confirm them again.`
        : `The booking for “${row.post_title}” was updated.`,
      data: { type: 'booking', bookingId: id },
    });

    return this.byId(userId, id);
  }

  /**
   * Agree to the terms as they currently stand.
   *
   * Only the creative. The poster wrote the terms — that is their part of it,
   * and clicking "I agree" underneath your own offer is a step with no
   * decision in it. It also let a poster sit on a booking they had authored
   * and not confirmed, which reads to the other person as hesitation about
   * their own terms.
   *
   * Confirming twice is a no-op rather than an error — a double tap should
   * not be a failure.
   *
   * `expectedUpdatedAt` is the booking's updatedAt as the screen showing the
   * terms read it. When it is sent and the terms have changed since — the
   * poster cut the rate while the creative's screen still showed the old one
   * — it is refused with a 409 rather than agreeing to terms they never saw.
   * Optional, so an app too old to send it confirms as it always did.
   */
  async confirm(userId: string, id: string, expectedUpdatedAt?: string): Promise<Booking> {
    const row = await this.requireOpen(userId, id);

    if (row.creative_id !== userId) {
      throw new ForbiddenException(
        'These are your terms — the person you hired is the one who confirms them.',
      );
    }
    if (row.creative_confirmed_at) return this.byId(userId, id);

    const confirmed = await this.db.query(CONFIRM_SQL, [id, userId, expectedUpdatedAt ?? null]);
    if (confirmed.length === 0) {
      // Why not: cancelled meanwhile (requireOpen says so), confirmed by a
      // second tap a moment ago (a no-op, as above), or the terms changed.
      const now = await this.requireOpen(userId, id);
      if (now.creative_confirmed_at) return this.byId(userId, id);
      throw new ConflictException(TERMS_CHANGED);
    }

    // The creative's own name: `other_name` is read from the caller's side,
    // which here is the poster, so the poster was being told they themselves
    // had agreed.
    const me = await this.db.queryOne<{ display_name: string | null }>(
      'select display_name from users where id = $1',
      [userId],
    );
    await this.notifier.notify([row.poster_id], {
      topic: 'booking',
      title: 'Booking agreed',
      body: `${me?.display_name?.trim() || 'They'} confirmed the terms for “${row.post_title}”.`,
      data: { type: 'booking', bookingId: id },
    });

    this.logger.log(`booking ${id} agreed`);
    return this.byId(userId, id);
  }

  /**
   * Cancels, without deleting.
   *
   * A booking that fell through is part of what happened. Removing the row
   * would lose the fact that it was agreed at all, which is the one thing
   * somebody would later want to point at.
   */
  async cancel(userId: string, id: string, reason?: string): Promise<Booking> {
    const row = await this.requireOpen(userId, id);

    const cancelled = await this.db.query(CANCEL_SQL, [
      id,
      userId,
      reason?.trim().slice(0, 500) ?? null,
    ]);
    if (cancelled.length === 0) throw new BadRequestException(CANCELLED);

    const other = row.poster_id === userId ? row.creative_id : row.poster_id;
    await this.notifier.notify([other], {
      topic: 'booking',
      title: 'Booking cancelled',
      body: `The booking for “${row.post_title}” was cancelled.`,
      data: { type: 'booking', bookingId: id },
    });
    // Not on the job any more, so not in its crew chat.
    await this.crews?.unbooked(row.post_id, row.creative_id);

    return this.byId(userId, id);
  }

  /** The booking for one application, if acceptance created one. */
  async forApplication(
    userId: string,
    applicationId: string,
  ): Promise<Booking | null> {
    const row = await this.db.queryOne<BookingRow>(
      `${this.select()}
        where b.application_id = $2 and (b.poster_id = $1 or b.creative_id = $1)`,
      [userId, applicationId],
    );
    return row ? this.present(row, userId) : null;
  }

  /**
   * Jobs this person finished as the creative: agreed, not cancelled, and
   * dated before today in Manila. The count on a profile's stats line.
   *
   * "Today" is Manila's, bound as a parameter, never current_date. That
   * follows the session's zone, which nothing sets and so is most likely
   * UTC, and would leave yesterday's job uncounted for the first eight hours
   * of every Manila morning. An undated booking is never done: nobody can
   * say when it happened.
   */
  async jobsDoneCount(userId: string): Promise<number> {
    const row = await this.db.queryOne<{ n: number }>(
      `select count(*)::int as n
         from job_bookings jb
        where jb.creative_id = $1
          and jb.creative_confirmed_at is not null
          and jb.cancelled_at is null
          and jb.event_date < (now() at time zone $2::text)::date`,
      [userId, MEDIA_LOCAL_ZONE],
    );
    return Number(row?.n ?? 0);
  }

  /** Refuses a caller who is on neither side. Used by the controller guard. */
  async assertParticipant(userId: string, id: string): Promise<void> {
    const row = await this.db.queryOne<{ id: string }>(
      'select id from job_bookings where id = $1 and (poster_id = $2 or creative_id = $2)',
      [id, userId],
    );
    if (!row) throw new ForbiddenException('Not your booking');
  }
}
