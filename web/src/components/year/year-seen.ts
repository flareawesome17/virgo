import { useCallback, useSyncExternalStore } from 'react';
import { isNewYear } from '@/lib/year-wrap';

/**
 * What Home remembers about the year card, per account and per half of the
 * night: before midnight it is the year, from midnight it is the greeting.
 *
 * Two answers rather than one, so putting the year card away on New Year's Eve
 * does not put away the greeting that takes its place at midnight.
 */
export type YearPhase = 'eve' | 'new-year';
/** Watched to the end: one slim row from then on. Hidden: nothing at all. */
type Seen = 'watched' | 'hidden';

const seenKey = (userId: string, phase: YearPhase) => `virgo.yearWrap.${phase}.${userId}`;

// Read as a store, like the finish-setup banner's Later: the card changes the
// moment it is watched or put away, and in other tabs through `storage`.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Kept here too, so the X still works for this visit where storage is refused. */
const thisVisit = new Map<string, Seen>();

function read(key: string): Seen | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'watched' || raw === 'hidden') return raw;
  } catch {
    // Storage refused (private mode).
  }
  return thisVisit.get(key) ?? null;
}

function write(key: string, value: Seen) {
  // Watching it again from the slim row must not bring back what was hidden.
  if (read(key) === 'hidden') return;
  thisVisit.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage refused: it lasts until the page reloads.
  }
  listeners.forEach((listener) => listener());
}

/**
 * What this account has done with the card in this half of the night; undefined
 * while the page renders on the server, where there is no localStorage, so the
 * card never flashes in and out during hydration.
 */
export function useYearSeen(userId: string | null, phase: YearPhase | undefined) {
  const seen = useSyncExternalStore(
    subscribe,
    () => (userId && phase ? read(seenKey(userId, phase)) : undefined),
    () => undefined,
  );
  const mark = useCallback(
    (value: Seen) => {
      if (userId && phase) write(seenKey(userId, phase), value);
    },
    [userId, phase],
  );
  return { seen, mark };
}

const MIDNIGHT = new Date(2027, 0, 1).getTime();
/** The longest a browser's timer can wait; anything more fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * One timer, to midnight on this computer's own clock. Coming back to the tab
 * looks again: a laptop that slept through midnight does not run its timers.
 */
function subscribeMidnight(listener: () => void) {
  const left = MIDNIGHT - Date.now();
  const timer =
    left > 0 && left <= LONGEST_TIMER_MS ? window.setTimeout(listener, left + 50) : undefined;
  document.addEventListener('visibilitychange', listener);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', listener);
  };
}

/** Which half of the night it is here; undefined in the server's render, which has another clock. */
export function useYearPhase(): YearPhase | undefined {
  return useSyncExternalStore<YearPhase | undefined>(
    subscribeMidnight,
    () => (isNewYear() ? 'new-year' : 'eve'),
    () => undefined,
  );
}
