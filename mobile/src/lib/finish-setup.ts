import { useCallback, useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuthUser } from '@/src/api/types';
import { LATER_DAYS, setupLeft, type SetupStep } from '@/src/lib/setup-left';

/**
 * Finish setting up, the moving parts: Later and its Undo, and opening the
 * sheets from anywhere. What is missing is decided in setup-left.ts.
 */

const LATER_MS = LATER_DAYS * 24 * 60 * 60 * 1000;
const laterKey = (userId: string) => `virgo.finishSetup.later.${userId}`;

// The time Later hides the banner until, per account, once read from disk.
const laterUntil = new Map<string, number | null>();
const laterListeners = new Set<() => void>();
const emitLater = () => laterListeners.forEach((listener) => listener());

function readLater(userId: string) {
  if (laterUntil.has(userId)) return;
  laterUntil.set(userId, null);
  AsyncStorage.getItem(laterKey(userId))
    .then((raw) => {
      const until = raw ? Date.parse(raw) : NaN;
      laterUntil.set(userId, Number.isFinite(until) ? until : null);
      emitLater();
    })
    .catch(() => undefined);
}

function setLater(userId: string, until: number | null) {
  laterUntil.set(userId, until);
  emitLater();
  const write =
    until === null
      ? AsyncStorage.removeItem(laterKey(userId))
      : AsyncStorage.setItem(laterKey(userId), new Date(until).toISOString());
  write.catch(() => undefined);
}

/**
 * The banner's state for the signed-in account: what is left, whether Later
 * is hiding it now, and Later and its Undo.
 */
export function useFinishSetup(user: AuthUser | null | undefined) {
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId) readLater(userId);
  }, [userId]);
  const until = useSyncExternalStore(
    (listener) => {
      laterListeners.add(listener);
      return () => laterListeners.delete(listener);
    },
    () => (userId ? (laterUntil.get(userId) ?? null) : null),
    () => null,
  );
  const left = setupLeft(user);
  // Of the two every account is asked, plus the name when Apple hid it.
  const total = left.includes('name') ? 3 : 2;

  const later = useCallback(() => {
    if (userId) setLater(userId, Date.now() + LATER_MS);
  }, [userId]);
  const undoLater = useCallback(() => {
    if (userId) setLater(userId, null);
  }, [userId]);

  return {
    left,
    total,
    done: total - left.length,
    /** True while Later is hiding the banner. Notifications still shows it. */
    hidden: until !== null && until > Date.now(),
    later,
    undoLater,
  };
}

/*
 * Opening the Finish setting up sheets from anywhere: the banner, the pinned
 * notification, Nearby's "Add your city", Apply's role question. One set of
 * sheets is mounted in the signed-in layout and reads this.
 */
export interface FinishSetupRequest {
  /** Straight to one step; the list when left out. */
  step?: SetupStep;
  /** The save button's words, when the step carries on to something. */
  saveLabel?: string;
  /** Called once that step is saved, e.g. to send the application. */
  onSaved?: () => void;
}

let request: FinishSetupRequest | null = null;
const requestListeners = new Set<() => void>();

export function openFinishSetup(next: FinishSetupRequest = {}) {
  request = next;
  requestListeners.forEach((listener) => listener());
}

export function closeFinishSetup() {
  request = null;
  requestListeners.forEach((listener) => listener());
}

export function useFinishSetupRequest(): FinishSetupRequest | null {
  return useSyncExternalStore(
    (listener) => {
      requestListeners.add(listener);
      return () => requestListeners.delete(listener);
    },
    () => request,
    () => null,
  );
}
