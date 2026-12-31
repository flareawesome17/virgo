/** Upright's notes (upright-done.ts), kept on this phone for the photos last straightened. */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { UprightDone } from './upright-done';

const KEY = 'virgo.photo-edit.upright.v1';
const PHOTOS = 60;
const NONE: readonly UprightDone[] = [];

/** By photo key, the last straightened at the end. */
let notes = new Map<string, readonly UprightDone[]>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const read = raw ? (JSON.parse(raw) as [string, readonly UprightDone[]][]) : [];
      // One made before the read finished is newer than what was on disk.
      notes = new Map([...read, ...notes]);
      for (const listener of listeners) listener();
    })
    // Without them no button is lit, which is all that is lost.
    .catch(() => {});
  return loading;
}

export function setUprightNotes(photo: string, next: readonly UprightDone[]): void {
  notes.delete(photo);
  notes.set(photo, next);
  for (const listener of listeners) listener();
  void load().then(() => AsyncStorage.setItem(KEY, JSON.stringify([...notes].slice(-PHOTOS))).catch(() => {}));
}

export function useUprightNotes(photo: string): readonly UprightDone[] {
  const read = () => notes.get(photo) ?? NONE;
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    void load();
    return () => listeners.delete(listener);
  }, read, read);
}
