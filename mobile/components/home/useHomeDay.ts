import { useMemo } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useWorkspaceCoverAlbum } from '@/components/WorkspaceCover';
import {
  useAuth,
  useEventAttendees,
  useScheduleEventRange,
  useWorkspace,
  useWorkspaces,
} from '@/src/hooks';
import { queryKeys, type ScheduleEvent, type Workspace } from '@/src/api';
import { homeDay, keyOf, LOOK_BACK_DAYS } from '@/src/lib/home-day';
import { useMinuteClock } from '@/src/lib/minute-clock';

/** How far ahead Home looks for what is next. */
const AHEAD_DAYS = 60;

/**
 * The calendar as this phone last had it, from a window that reaches today.
 *
 * Each day asks for a window of its own, so at midnight, or opened offline
 * the next morning, today's was empty while yesterday's held every event in
 * it. The furthest-reaching one is the latest that Home asked for.
 */
function lastKnownEvents(client: QueryClient, today: string): ScheduleEvent[] | undefined {
  let best: { to: string; events: ScheduleEvent[] } | undefined;
  const windows = client.getQueriesData<{ data: ScheduleEvent[] }>({ queryKey: queryKeys.scheduleEvents.list().slice(0, 2) });
  for (const [key, cached] of windows) {
    const { from, to } = (key[2] ?? {}) as { from?: string; to?: string };
    if (!cached?.data || !from || !to || from > today || to < today) continue;
    if (!best || to > best.to) best = { to, events: cached.data };
  }
  return best?.events;
}

const NO_EVENTS: ScheduleEvent[] = [];

/** The day on the clock, and everything on the calendar around it. */
export function useHomeDay() {
  // Read for the tick; the exact moment is asked for in the render.
  const minute = useMinuteClock();
  const today = keyOf(new Date(minute));
  const range = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    return {
      from: keyOf(new Date(y, m - 1, d - LOOK_BACK_DAYS)),
      to: keyOf(new Date(y, m - 1, d + AHEAD_DAYS)),
    };
  }, [today]);
  const queryClient = useQueryClient();
  const query = useScheduleEventRange(range.from, range.to);
  const known = query.data?.data ?? lastKnownEvents(queryClient, today);
  const events = known ?? NO_EVENTS;

  const now = useMemo(() => new Date(minute), [minute]);
  const day = useMemo(() => homeDay(events, now), [events, now]);
  return {
    now,
    day,
    events,
    /** Nothing to show yet, and still asking. */
    loading: !known && !query.loadFailed,
    /** Nothing to show, and the asking failed. */
    failed: !known && query.loadFailed,
    refetch: query.refetch,
  };
}

/** The workspaces touched last. Several parts of Home read this one list. */
export function useRecentWork() {
  const { user } = useAuth();
  return useWorkspaces({ orderBy: 'updated_at', direction: 'desc', limit: 6 }, { enabled: !!user?.id });
}

/**
 * The workspace an event belongs to: from the recent ones when it is there,
 * asked for when it is not. `undefined` until it is known, null for none.
 */
export function useEventWorkspace(
  event: Pick<ScheduleEvent, 'workspace_id'> | null | undefined,
): Workspace | null | undefined {
  const recent = useRecentWork();
  const id = event?.workspace_id ?? null;
  const known = recent.workspaces.find((workspace) => workspace.id === id);
  const asked = useWorkspace(id && !known && !recent.isLoading ? id : undefined);
  if (!id) return null;
  if (known) return known;
  return asked.data ?? (asked.isError || asked.isPaused ? null : undefined);
}

export interface CoverPhoto {
  albumId: string;
  /** The card-sized picture, to show until the large one is here. */
  thumb: string;
  /** Whose photograph it is, for "Your photo from …". */
  from: string;
}

/**
 * The photograph for the cover: the event's own work, or on a free day the
 * newest of yours. `undefined` while that is being found out, null for none.
 */
export function useCoverPhoto(event: ScheduleEvent | null): CoverPhoto | null | undefined {
  const recent = useRecentWork();
  const ofEvent = useEventWorkspace(event);
  const workspace = event
    ? ofEvent
    : recent.isLoading
      ? undefined
      : (recent.workspaces.find((w) => w.media_count > 0) ?? null);
  const album = useWorkspaceCoverAlbum(workspace ?? undefined);
  if (workspace === undefined) return undefined;
  if (workspace === null) return null;
  if (album === undefined) return undefined;
  return album?.cover_url ? { albumId: album.id, thumb: album.cover_url, from: workspace.name } : null;
}

export interface CrewMember {
  id: string;
  name: string;
  url: string | null;
}

/** Everybody else going to an event: who said yes, and whose it is. */
export function useCrew(event: ScheduleEvent | null): CrewMember[] {
  const { user } = useAuth();
  const { attendees } = useEventAttendees(event?.id);
  if (!event) return [];
  const crew = attendees
    .filter((person) => person.status === 'accepted' && person.user_id !== user?.id)
    .map((person) => ({ id: person.user_id, name: person.name, url: person.avatar_url }));
  // A guest sees the organiser too: they are the one to write to.
  if (event.is_owner === false && event.organiser_name) {
    crew.unshift({
      id: event.user_id,
      name: event.organiser_name,
      url: event.organiser_avatar_url ?? null,
    });
  }
  return crew;
}

/** "Jun", from "Jun Dela Cruz". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
