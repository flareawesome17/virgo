import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OwnedResourceService } from '../common/owned-resource.service';
import { canonicalLocation } from '../hiring/locations';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { EventAttendeesService } from './event-attendees.service';
import { eventPlace, sunsetTime } from './sunset';
import {
  ScheduleEventRow,
  ScheduleEventsRepository,
  VisibleScheduleEventRow,
} from './schedule-events.repository';

export interface EventSunset {
  /** "17:29", in Philippine time. */
  time: string;
  /** The town it was worked out for. */
  place: string;
  /** The caller's own town, because the event names none. */
  assumed: boolean;
}

@Injectable()
export class ScheduleEventsService extends OwnedResourceService<ScheduleEventRow> {
  constructor(
    private readonly events: ScheduleEventsRepository,
    private readonly workspaces: WorkspacesService,
    private readonly attendees: EventAttendeesService,
  ) {
    super(events, 'Schedule event');
  }

  /** workspace_id is nullable here, so only a supplied value is checked. */
  private async assertWorkspace(
    userId: string,
    workspaceId: string | undefined | null,
  ): Promise<void> {
    if (workspaceId === undefined || workspaceId === null) return;
    const owned = await this.workspaces.assertOwned(userId, workspaceId);
    if (!owned) throw new BadRequestException('Unknown workspace');
  }

  /**
   * Keeps `event_type` and `event_type_other` consistent with each other.
   *
   * The two are one choice to the person making it — "Other, and here is what
   * it is" — but they arrive as two independent fields, and a PATCH may carry
   * either without the other. So the pair is resolved against the event as it
   * currently stands rather than against the request alone: sending only a
   * label leaves the existing type, and sending only a type reuses or clears
   * the existing label.
   *
   * Switching away from `other` clears the label rather than keeping it. A
   * meeting that still remembers it was once called "Client viewing" would
   * eventually surface that name somewhere, and the database rejects the
   * combination anyway.
   */
  private resolveEventType(
    data: Record<string, unknown>,
    current: { event_type: string; event_type_other: string | null },
  ): Record<string, unknown> {
    const type = (data.event_type as string | undefined) ?? current.event_type;

    if (type !== 'other') return { ...data, event_type_other: null };

    // `undefined` means the field was not sent and the stored label stands;
    // `null` means it was sent as empty, which is a request to clear it — and
    // an `other` event with no label is exactly what this rejects.
    const supplied =
      data.event_type_other === undefined
        ? current.event_type_other
        : (data.event_type_other as string | null);

    const label = supplied?.trim();
    if (!label) {
      throw new BadRequestException(
        'Say what kind of event this is, or pick one of the listed types',
      );
    }
    return { ...data, event_type_other: label };
  }

  /**
   * Settles on one spelling of the place, server-side.
   *
   * The same treatment a job post's location gets, and for the same reason: a
   * request does not have to come from our own form, and "cebu", "Cebu" and
   * "Cebu City" are one place. Storing the canonical name means the stored
   * value is at once what is displayed and what Nearby can measure from.
   *
   * A venue we do not recognise falls through unchanged — "Shangri-La Mactan"
   * is a real answer and has to survive. It simply cannot be searched from.
   *
   * Blank becomes null rather than an empty string, so "has a location" is one
   * check everywhere instead of two.
   */
  private resolveLocation(data: Record<string, unknown>): Record<string, unknown> {
    if (data.location === undefined) return data;

    const typed = (data.location as string | null)?.trim();
    return { ...data, location: typed ? canonicalLocation(typed) : null };
  }

  async create(
    userId: string,
    data: Record<string, unknown>,
  ): Promise<ScheduleEventRow> {
    await this.assertWorkspace(userId, data.workspace_id as string | undefined);
    // Nothing stored yet, so the fallback is the column default a bare insert
    // would have taken.
    return super.create(
      userId,
      this.resolveLocation(
        this.resolveEventType(data, {
          event_type: 'event',
          event_type_other: null,
        }),
      ),
    );
  }

  /**
   * Editing an event changes it on the calendar of everyone who accepted, so
   * a move is announced.
   *
   * Read-then-write rather than trusting the request body: a client may send
   * `event_date` unchanged, and notifying on "the field was present" would
   * push to everyone every time the form is saved. Both rows come back from
   * Postgres, so the values are already normalised and compare directly.
   *
   * Anybody on the event may edit it, not only whoever created it. A shoot is
   * shared work, and the person who notices the venue moved is not reliably
   * the person who made the calendar entry — making them message the organiser
   * and wait is how a wrong time survives until somebody turns up to it.
   *
   * What an attendee may change is what the event *is*: its title, notes,
   * date, time and type. Not where it lives, not who is on it, and not whether
   * it exists. Those stay with the organiser, and the first of them is
   * enforced here rather than in the repository because the reason is
   * ownership of a different record — you cannot file an event into a
   * workspace that is not yours.
   */
  async update(
    userId: string,
    id: string,
    data: Record<string, unknown>,
  ): Promise<ScheduleEventRow> {
    // Visible, not owned: the owner-only read is what used to reject an
    // attendee here, several lines before any write was attempted.
    const before = await this.getVisible(userId, id);

    if (before.is_owner) {
      await this.assertWorkspace(
        userId,
        data.workspace_id as string | undefined,
      );
    } else {
      if (data.workspace_id !== undefined) {
        // Refused rather than quietly dropped. A silent no-op would leave the
        // client showing a workspace the event is not in.
        throw new BadRequestException(
          'Only the organiser can move this event to another workspace',
        );
      }
      // A guest blocked by the organiser, or who blocked them, keeps the
      // event on their calendar but may not change it: each edit would push
      // and email the person who blocked them.
      if (await this.events.blockedWithOrganiser(userId, id)) {
        throw new ForbiddenException('Only the organiser can edit this event now');
      }
      // The nightly cleanup deletes events some weeks past, for everyone. A
      // guest moving the date far back would delete the organiser's event, so
      // only the organiser may move it into the past. A day of slack, so a
      // guest a timezone behind the server can still say "today".
      const date = typeof data.event_date === 'string' ? data.event_date.slice(0, 10) : null;
      if (date && date !== before.event_date && date < earliestGuestDate()) {
        throw new BadRequestException('Only the organiser can move this event into the past');
      }
    }

    const payload = this.resolveLocation(this.resolveEventType(data, before));
    // Says whose it is either way. Without it a guest's own save came back
    // looking like the organiser's, and Delete and Invite flashed up for them.
    const after = before.is_owner
      ? { ...(await super.update(userId, id, payload)), is_owner: true }
      : await this.events.updateVisible(userId, id, payload);

    // The row was visible a moment ago, so this means it was deleted or the
    // invitation withdrawn in between. Same 404 the read would have given.
    if (!after) throw new NotFoundException('Schedule event not found');

    /**
     * What actually changed, in words an attendee would use.
     *
     * Compared field by field against the stored row rather than read off the
     * request body: a form that submits every field on every save would
     * otherwise report a change each time somebody opened and closed it.
     *
     * Date and time collapse into one entry. They are one fact to the person
     * reading it — "the time changed" — and listing both when a shoot slides
     * an hour is noise.
     */
    const changed: string[] = [];
    if (
      before.event_date !== after.event_date ||
      before.event_time !== after.event_time
    ) {
      changed.push('the date and time');
      // "An hour before" has to stay an hour before.
      await this.events.shiftReminders(after.id, before, after);
    }
    if (before.title !== after.title) changed.push('the title');
    if (before.description !== after.description) changed.push('the notes');
    // The label is part of the type, not a field of its own — renaming an
    // "Other" event from "Client viewing" to "Site recce" changed what kind of
    // thing it is, as far as anyone reading the calendar is concerned.
    if (
      before.event_type !== after.event_type ||
      before.event_type_other !== after.event_type_other
    ) {
      changed.push('the event type');
    }
    // Ahead of the workspace deliberately: where a shoot is decides how
    // somebody's whole morning goes, and it is the change most likely to cost
    // them if they miss it.
    if (before.location !== after.location) changed.push('the location');
    if (before.workspace_id !== after.workspace_id) {
      changed.push('the workspace');
    }

    if (changed.length > 0) {
      await this.attendees.notifyEventChanged(
        // Whoever edited it, which is no longer necessarily the organiser —
        // so the organiser is now among the people told, and the message has
        // to name who did it.
        userId,
        {
          id: after.id,
          user_id: after.user_id,
          title: after.title,
          event_date: after.event_date,
          event_time: after.event_time,
        },
        // The email says what it moved *from* as well as to. "Your shoot has
        // moved" with only the new date leaves the reader reconstructing the
        // old one from memory, which is the mistake this exists to prevent.
        { event_date: before.event_date, event_time: before.event_time },
        changed,
      );
    }

    return after;
  }

  /**
   * Used by reminders before attaching one to a schedule event.
   *
   * Visible rather than owned. A reminder is a private row on the person who
   * set it — nobody else sees it, and it changes nothing about the event — so
   * "an event on my calendar" is the right test. Owner-only meant the mobile
   * detail screen offered an attendee an Add button that always failed.
   */
  async assertVisible(userId: string, eventId: string): Promise<boolean> {
    return (await this.events.findVisible(userId, eventId)) !== null;
  }

  async listRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<VisibleScheduleEventRow[]> {
    if (from > to) {
      throw new BadRequestException('`from` must not be after `to`');
    }
    return this.events.findInRange(userId, from, to);
  }

  /**
   * The paginated list, including events the user accepted an invitation to.
   *
   * Overrides the inherited owner-only `list`, which would drop every event
   * somebody else organised — the whole point of accepting an invitation.
   */
  async listVisible(
    userId: string,
    options: {
      workspaceId?: string;
      eventType?: string;
      limit?: number;
      offset?: number;
      orderBy?: string;
      direction?: 'asc' | 'desc';
    },
  ): Promise<VisibleScheduleEventRow[]> {
    return this.events.findAllVisible(userId, options);
  }

  async countVisible(
    userId: string,
    options: { workspaceId?: string; eventType?: string },
  ): Promise<number> {
    return this.events.countVisible(userId, options);
  }

  /**
   * When the sun goes down on an event: where it is, or in the caller's own
   * town when its location names no town we know. `assumed` says which, so the
   * app can name the town instead of passing it off as the venue's.
   */
  async sunset(userId: string, id: string): Promise<EventSunset | null> {
    const event = await this.getVisible(userId, id);
    const there = eventPlace(event.location);
    const home = there ? null : await this.events.homeTown(userId);
    const place =
      there ??
      (home && {
        name: home.address_place.split(',')[0].trim(),
        latitude: home.address_latitude,
        longitude: home.address_longitude,
      });
    if (!place) return null;
    const time = sunsetTime(event.event_date, place.latitude, place.longitude);
    return time ? { time, place: place.name, assumed: !there } : null;
  }

  /** One event, readable by its owner and by anyone attending it. */
  async getVisible(
    userId: string,
    id: string,
  ): Promise<VisibleScheduleEventRow> {
    const row = await this.events.findVisible(userId, id);
    if (!row) throw new NotFoundException('Schedule event not found');
    return row;
  }
}

/** The earliest date a guest may move an event to: yesterday, by UTC. */
export function earliestGuestDate(now: Date = new Date()): string {
  return new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
}
