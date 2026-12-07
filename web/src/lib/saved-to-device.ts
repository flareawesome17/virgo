'use client';

import { useSyncExternalStore } from 'react';

/**
 * Which files this browser (or the desktop app) has saved, by storage key.
 *
 * A browser cannot look into the Downloads folder, so "saved to this device"
 * is this device's own record of having saved it: written when a save
 * finishes, kept in localStorage, and read by every Save button so a photo
 * saved yesterday says Saved today. Deleting the file from Downloads is not
 * something a page can see; saving again is always allowed.
 *
 * Every read and write is guarded — a private window or blocked storage
 * throws — and the set then lives for the session only.
 */

const STORAGE_KEY = 'virgo.saved-to-device.v1';
/** Oldest first; past this the oldest are forgotten. */
const LIMIT = 5000;

let keys: string[] | null = null;
let set: Set<string> = new Set();
const listeners = new Set<() => void>();

function load(): void {
  if (keys) return;
  keys = [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) keys = parsed.filter((value): value is string => typeof value === 'string');
  } catch {
    keys = [];
  }
  set = new Set(keys);
}

function persist(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Full or blocked: the record lasts as long as the page does.
  }
}

/** Records `key` as saved on this device. */
export function markSavedToDevice(key: string): void {
  load();
  if (set.has(key)) return;
  keys = [...(keys ?? []).filter((k) => k !== key), key].slice(-LIMIT);
  set = new Set(keys);
  persist();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab saving the same photo.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    keys = null;
    load();
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Whether this device has saved the file with `key`. */
export function useSavedToDevice(key: string | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!key) return false;
      load();
      return set.has(key);
    },
    () => false,
  );
}
