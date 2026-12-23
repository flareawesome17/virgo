import { api } from '../client';
import type {
  EventAttendee,
  EventInvitation,
  EventType,
  ListParams,
  ListResponse,
  ScheduleEvent,
} from '../types';

/** Mirrors EventSunset in api/src/schedule-events/schedule-events.service.ts. */
export interface EventSunset {
  /** "17:29", in Philippine time. */
  time: string;
  /** The town it was worked out for. */
  place: string;
  /** Your own town, because the event names none. */
  assumed: boolean;
}

export interface ListScheduleEventsParams extends ListParams {
  workspace_id?: string;
  event_type?: EventType;
  /** Supplying both switches the endpoint to date-range mode (calendar/agenda). */
  from?: string;
  to?: string;
}

export interface CreateScheduleEventInput {
  id?: string;
  workspace_id?: string | null;
  title: string;
  description?: string | null;
  event_date: string;
  event_time?: string | null;
  event_type?: EventType;
  /**
   * Required when `event_type` is `other`, and null for every other type.
   *
   * Declared here so a caller that changes the type without clearing the label
   * is a compile error rather than a 400 — the two only make sense together.
   */
  event_type_other?: string | null;
  /** Where it happens. Null clears it; the server settles the spelling. */
  location?: string | null;
}

export type UpdateScheduleEventInput = Partial<
  Omit<CreateScheduleEventInput, 'id'>
>;

export const scheduleEventsApi = {
  list(
    params: ListScheduleEventsParams = {},
  ): Promise<ListResponse<ScheduleEvent>> {
    return api.get<ListResponse<ScheduleEvent>>('/schedule-events', {
      query: params,
    });
  },

  /** Convenience wrapper over the range mode used by calendar and agenda. */
  listRange(from: string, to: string): Promise<ListResponse<ScheduleEvent>> {
    return api.get<ListResponse<ScheduleEvent>>('/schedule-events', {
      query: { from, to },
    });
  },

  get(id: string): Promise<ScheduleEvent> {
    return api.get<ScheduleEvent>(`/schedule-events/${encodeURIComponent(id)}`);
  },

  create(input: CreateScheduleEventInput): Promise<ScheduleEvent> {
    return api.post<ScheduleEvent>('/schedule-events', { body: input });
  },

  update(
    id: string,
    input: UpdateScheduleEventInput,
  ): Promise<ScheduleEvent> {
    return api.patch<ScheduleEvent>(`/schedule-events/${encodeURIComponent(id)}`, { body: input });
  },

  remove(id: string): Promise<void> {
    return api.delete<void>(`/schedule-events/${encodeURIComponent(id)}`);
  },

  /** When the sun sets on it. Null when nothing says where it is. */
  sunset(id: string): Promise<{ sunset: EventSunset | null }> {
    return api.get<{ sunset: EventSunset | null }>(`/schedule-events/${encodeURIComponent(id)}/sunset`);
  },

  // ─── Invitations ───────────────────────────────────────────────────────────

  /** Invites people to an event. Organiser only, and friends only. */
  invite(eventId: string, userIds: string[]): Promise<{ invited: number }> {
    return api.post<{ invited: number }>(`/schedule-events/${encodeURIComponent(eventId)}/invite`, {
      body: { user_ids: userIds },
    });
  },

  /** Who was invited and what they said. */
  attendees(eventId: string): Promise<ListResponse<EventAttendee>> {
    return api.get<ListResponse<EventAttendee>>(
      `/schedule-events/${encodeURIComponent(eventId)}/attendees`,
    );
  },

  /** Withdraws an invitation. Organiser only. */
  uninvite(eventId: string, userId: string): Promise<{ removed: boolean }> {
    return api.delete<{ removed: boolean }>(
      `/schedule-events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(userId)}`,
    );
  },

  /** Invitations addressed to the signed-in user and not yet answered. */
  invitations(): Promise<ListResponse<EventInvitation>> {
    return api.get<ListResponse<EventInvitation>>(
      '/schedule-events/invitations',
    );
  },

  /** Keyed by event, not by invitation row — one invitation per event per person. */
  respondToInvitation(
    eventId: string,
    accept: boolean,
  ): Promise<{ status: 'accepted' | 'declined' }> {
    return api.post<{ status: 'accepted' | 'declined' }>(
      `/schedule-events/invitations/${encodeURIComponent(eventId)}/${accept ? 'accept' : 'decline'}`,
    );
  },
};
