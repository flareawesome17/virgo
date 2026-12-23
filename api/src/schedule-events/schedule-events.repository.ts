import { Injectable } from '@nestjs/common';
import { assertIdentifier, OwnedRepository } from '../common/owned.repository';
import { DatabaseService } from '../database/database.service';
import { blockedBetween } from '../safety/block-sql';
import { shownNameSql } from '../common/display-name';

export type EventType =
  | 'event'
  | 'editing'
  | 'review'
  | 'delivery'
  | 'meeting'
  | 'other';

export interface ScheduleEventRow {
  id: string;
  user_id: string;
  workspace_id: string | null;
  title: string;
  description: string | null;
  event_date: string;
  event_time: string | null;
  event_type: EventType;
  /** What the user called it. Set only when `event_type` is `other`. */
  event_type_other: string | null;
  /** Where it happens, as typed. Canonicalised when we recognise the place. */
  location: string | null;
  created_at: Date;
}

/** A row from a read path that also returns events you were invited to. */
export interface VisibleScheduleEventRow extends ScheduleEventRow {
  /** False when you are attending someone else's event. */
  is_owner: boolean;
  /** Absent on a write's returned row, which goes back to the organiser anyway. */
  organiser_name?: string | null;
  organiser_avatar_url?: string | null;
}

@Injectable()
export class ScheduleEventsRepository extends OwnedRepository<ScheduleEventRow> {
  protected readonly table = 'schedule_events';

  protected readonly writableColumns = [
    'id',
    'workspace_id',
    'title',
    'description',
    'event_date',
    'event_time',
    'event_type',
    'event_type_other',
    'location',
  ];

  protected readonly filterableColumns = [
    'workspace_id',
    'event_type',
    'event_date',
  ];

  // No updated_at on this table, matching the original schema.
  protected readonly sortableColumns = ['event_date', 'created_at', 'title'];
  protected readonly defaultOrderBy = 'event_date';
  protected readonly defaultDirection = 'asc' as const;

  constructor(db: DatabaseService) {
    super(db);
  }

  /**
   * Events on a user's calendar: their own, plus ones they accepted an
   * invitation to.
   *
   * Written out here rather than going through the base class, which scopes
   * every statement to `user_id = $1` on purpose. That rule is what replaces
   * row level security, so widening it is done in one named place, spelled out,
   * where the extra predicate is visible — not by relaxing the base and hoping
   * every other table still holds.
   *
   * A pending or declined invitation is deliberately not here. Only a yes puts
   * something on your calendar.
   */
  private static readonly VISIBLE_TO_$1 = `(e.user_id = $1
          or exists (select 1
                       from event_attendees a
                      where a.event_id = e.id
                        and a.user_id = $1
                        and a.status = 'accepted'))`;

  private static readonly VISIBLE = `
    from schedule_events e
   where ${ScheduleEventsRepository.VISIBLE_TO_$1}`;

  /**
   * Who organised it, for a guest: they could see who else was going but not
   * whose event it was.
   */
  private static readonly ORGANISER = `(select ${shownNameSql('o')}
                 from users o where o.id = e.user_id) as organiser_name,
              (select o.avatar_url from users o where o.id = e.user_id) as organiser_avatar_url`;

  /**
   * The centre of the town on somebody's own address, for an event that
   * doesn't say where it is. Never a shared location: this is about where
   * they work from, not where their phone is.
   */
  async homeTown(
    userId: string,
  ): Promise<{ address_place: string; address_latitude: number; address_longitude: number } | null> {
    return this.db.queryOne(
      `select address_place, address_latitude, address_longitude
         from users
        where id = $1
          and address_place is not null
          and address_latitude is not null
          and address_longitude is not null`,
      [userId],
    );
  }

  /** Calendar and agenda screens need a window, not offset pagination. */
  async findInRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<VisibleScheduleEventRow[]> {
    return this.db.query<VisibleScheduleEventRow>(
      `select e.*, (e.user_id = $1) as is_owner,
              ${ScheduleEventsRepository.ORGANISER}
       ${ScheduleEventsRepository.VISIBLE}
         and e.event_date between $2 and $3
       order by e.event_date asc, e.event_time asc nulls last`,
      [userId, from, to],
    );
  }

  /**
   * The paginated list, same visibility rule as findInRange.
   *
   * The two filters are named explicitly instead of looped over
   * `filterableColumns`: this statement is hand-written, and an interpolated
   * column name deserves to be a literal in the source rather than something
   * assembled from a list.
   */
  async findAllVisible(
    userId: string,
    options: {
      workspaceId?: string;
      eventType?: string;
      limit?: number;
      offset?: number;
      orderBy?: string;
      direction?: 'asc' | 'desc';
    } = {},
  ): Promise<VisibleScheduleEventRow[]> {
    const params: unknown[] = [userId];
    let where = '';

    if (options.workspaceId) {
      params.push(options.workspaceId);
      where += ` and e.workspace_id = $${params.length}`;
    }
    if (options.eventType) {
      params.push(options.eventType);
      where += ` and e.event_type = $${params.length}`;
    }

    const orderBy = this.sortableColumns.includes(options.orderBy ?? '')
      ? (options.orderBy as string)
      : this.defaultOrderBy;
    const direction = options.direction === 'desc' ? 'DESC' : 'ASC';
    // Within a day, by time: ordering by date alone left a day's events in
    // whatever order the rows came, so 4 pm could list above 9 am. The id makes
    // the order stable, so paging never repeats or skips a row.
    const timeWithinDay = orderBy === 'event_date' ? `, e.event_time ${direction} nulls last` : '';

    params.push(Math.min(Math.max(options.limit ?? 50, 1), this.maxLimit));
    params.push(Math.max(options.offset ?? 0, 0));

    // The organiser too, so a guest's list can say whose event each one is
    // without a read per row.
    return this.db.query<VisibleScheduleEventRow>(
      `select e.*, (e.user_id = $1) as is_owner,
              ${ScheduleEventsRepository.ORGANISER}
       ${ScheduleEventsRepository.VISIBLE}${where}
       order by e.${orderBy} ${direction}${timeWithinDay}, e.id
       limit $${params.length - 1} offset $${params.length}`,
      params,
    );
  }

  async countVisible(
    userId: string,
    options: { workspaceId?: string; eventType?: string } = {},
  ): Promise<number> {
    const params: unknown[] = [userId];
    let where = '';

    if (options.workspaceId) {
      params.push(options.workspaceId);
      where += ` and e.workspace_id = $${params.length}`;
    }
    if (options.eventType) {
      params.push(options.eventType);
      where += ` and e.event_type = $${params.length}`;
    }

    const row = await this.db.queryOne<{ count: string }>(
      `select count(*)::text as count
       ${ScheduleEventsRepository.VISIBLE}${where}`,
      params,
    );
    return Number(row?.count ?? 0);
  }

  /** One event, if the user owns it or is attending it. */
  async findVisible(
    userId: string,
    id: string,
  ): Promise<VisibleScheduleEventRow | null> {
    return this.db.queryOne<VisibleScheduleEventRow>(
      `select e.*, (e.user_id = $1) as is_owner,
              ${ScheduleEventsRepository.ORGANISER}
       ${ScheduleEventsRepository.VISIBLE}
         and e.id = $2`,
      [userId, id],
    );
  }

  /**
   * Whether this guest and the event's organiser have blocked each other,
   * either way. A block declines pending invitations but leaves an accepted
   * one standing, so a guest blocked by the organiser could otherwise keep
   * editing the event — and every edit pushes and emails the organiser.
   */
  async blockedWithOrganiser(userId: string, id: string): Promise<boolean> {
    const row = await this.db.queryOne<{ blocked: boolean }>(
      `select ${blockedBetween('$1', 'e.user_id')} as blocked
         from schedule_events e
        where e.id = $2 and e.user_id <> $1`,
      [userId, id],
    );
    return row?.blocked ?? false;
  }

  /**
   * An edit by somebody who is on the event but does not own it.
   *
   * The base class cannot express this. Every statement it builds ends in
   * `user_id = $n`, structurally, because that rule is what stands in for row
   * level security — so the way to let an attendee write is a second statement
   * that names its own predicate out loud, not a relaxed base that every other
   * table then inherits.
   *
   * The predicate is the same one the reads use, character for character: if
   * you can see this event, you may change it. Anything narrower would be a
   * second, subtly different definition of "on this event", and the two would
   * eventually disagree.
   *
   * Assignments are still built from `writableColumns`, so a caller cannot
   * reach a column the whitelist excludes. `workspace_id` is on that list and
   * is refused for attendees a layer up, in the service, where the reason —
   * they do not own the workspace — is checkable.
   */
  async updateVisible(
    userId: string,
    id: string,
    data: Record<string, unknown>,
  ): Promise<ScheduleEventRow | null> {
    const entries = Object.entries(data).filter(
      ([column, value]) =>
        value !== undefined && this.writableColumns.includes(column),
    );

    if (entries.length === 0) return this.findVisible(userId, id);

    // The user id is $1 so the shared predicate above reads here exactly as it
    // does in the SELECTs — assignments take $2 onwards.
    const params: unknown[] = [userId, ...entries.map(([, v]) => v)];
    const assignments = entries.map(
      ([column], i) => `${assertIdentifier(column, 'column')} = $${i + 2}`,
    );
    params.push(id);

    return this.db.queryOne<ScheduleEventRow>(
      `update schedule_events as e
          set ${assignments.join(', ')}
        where e.id = $${params.length}
          and ${ScheduleEventsRepository.VISIBLE_TO_$1}
          -- Never across a block with the organiser (blockedWithOrganiser),
          -- here too so a block made mid-request still holds.
          and not ${blockedBetween('$1', 'e.user_id')}
        returning e.*, (e.user_id = $1) as is_owner`,
      params,
    );
  }

  /**
   * Moves the reminders set for an event along with it.
   *
   * A reminder stores the moment it goes off, not "an hour before", so a shoot
   * moved to the afternoon left every attendee's reminder at the old morning
   * hour. Each unfinished one moves by however far the event did: the days,
   * plus the time of day when the event had a time both before and after.
   * Finished ones stay where they were. Moving one re-arms it (migration 081).
   *
   * Returns who had a reminder moved, so their phones can be told.
   */
  async shiftReminders(
    eventId: string,
    before: { event_date: string; event_time: string | null },
    after: { event_date: string; event_time: string | null },
  ): Promise<string[]> {
    const rows = await this.db.query<{ user_id: string }>(
      `update reminders
          set reminder_time = reminder_time
                + ($2::date - $3::date) * interval '1 day'
                + case
                    when $4::time is not null and $5::time is not null
                      then $4::time - $5::time
                    else interval '0'
                  end
        where schedule_event_id = $1
          and is_completed = false
        returning user_id`,
      [eventId, after.event_date, before.event_date, after.event_time, before.event_time],
    );
    return [...new Set(rows.map((r) => r.user_id))];
  }
}
