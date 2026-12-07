import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Which files this phone has saved to Photos, by storage key.
 *
 * Saving asks for add-only access (see photo-permission.ts), which cannot
 * read the library back, so the app cannot ask Photos whether a picture is
 * there. This is the phone's own record instead: written when a save
 * finishes, read by every Save button, so a photo saved last week says Saved.
 * Deleting it from Photos is not something the app can see; saving again is
 * always allowed.
 */

const STORAGE_KEY = 'virgo.saved-to-device.v1';
/** Oldest first; past this the oldest are forgotten. */
const LIMIT = 5000;

let keys: string[] = [];
let set = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

const loading = AsyncStorage.getItem(STORAGE_KEY)
  .then((raw) => {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      const stored = parsed.filter((value): value is string => typeof value === 'string');
      // Anything saved before the read came back is kept as well.
      keys = [...stored.filter((key) => !set.has(key)), ...keys].slice(-LIMIT);
      set = new Set(keys);
    }
  })
  .catch(() => undefined)
  .finally(notify);

/** Records the files with `fileKeys` as saved to this phone. */
export function markSavedToDevice(fileKeys: string[]): void {
  const fresh = fileKeys.filter((key) => !set.has(key));
  if (fresh.length === 0) return;
  keys = [...keys, ...fresh].slice(-LIMIT);
  set = new Set(keys);
  notify();
  void loading.then(() => AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(keys)).catch(() => undefined));
}

/** Whether this phone has saved the file, for code outside React. */
export function isSavedToDevice(key: string | null | undefined): boolean {
  return !!key && set.has(key);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether this phone has saved the file with `key`. */
export function useSavedToDevice(key: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => !!key && set.has(key));
}
