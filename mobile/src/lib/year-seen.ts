import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * What this account has done with "Your 2026" on this phone.
 *
 * A store rather than state inside the Home card, because two screens write
 * it: the card's X, and the clip when it has been watched to the end.
 */
export interface YearSeen {
  /** The year card, or the row it becomes, was put away. */
  hidden?: boolean;
  /**
   * The New Year greeting has had its turn. Kept apart from `hidden`: putting
   * the card away on 31 December must not take the greeting with it.
   */
  greeted?: boolean;
  /** Watched to the end once: from then on it is one quiet row. */
  watched?: boolean;
}

const storeKey = (userId: string) => `virgo.year2026.${userId}`;

const known = new Map<string, YearSeen>();
const reading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function read(userId: string): Promise<void> {
  let task = reading.get(userId);
  if (!task) {
    task = AsyncStorage.getItem(storeKey(userId))
      .then((raw) => {
        known.set(userId, raw ? (JSON.parse(raw) as YearSeen) : {});
      })
      .catch(() => {
        known.set(userId, {});
      })
      .then(() => listeners.forEach((tell) => tell()));
    reading.set(userId, task);
  }
  return task;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Undefined while it is being read: nothing shows until it is known, so a card put away never flashes up first. */
export function useYearSeen(userId: string | undefined): YearSeen | undefined {
  useEffect(() => {
    if (userId) void read(userId);
  }, [userId]);
  return useSyncExternalStore(subscribe, () => (userId ? known.get(userId) : undefined));
}

export function markYear(userId: string, change: YearSeen): void {
  void read(userId).then(() => {
    const next = { ...known.get(userId), ...change };
    known.set(userId, next);
    listeners.forEach((tell) => tell());
    AsyncStorage.setItem(storeKey(userId), JSON.stringify(next)).catch(() => undefined);
  });
}
