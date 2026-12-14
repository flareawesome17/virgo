import { useEffect, useSyncExternalStore } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { nameFor } from '../offline/names';

/**
 * What the Photo editor tab knows about the phone's own photos (boards
 * 221–225): each photo's edit, its pick or reject, its stars, and when it was
 * last sent to an album. Kept on this phone only, in one file an account;
 * nothing here goes to Virgo, and the photos in Photos never change.
 *
 * Keyed by the photo's id in the phone's library (MediaLibrary's asset id).
 */

export type Flag = 'pick' | 'reject';

export interface PhoneMark {
  recipe?: Record<string, unknown> | null;
  editedAt?: string;
  flag?: Flag | null;
  /** 0–5. */
  stars?: number;
  /** The album it was last sent to, and when. */
  sentTo?: string;
  sentAt?: string;
  /** Masks Virgo found on it (phone-mattes.ts): each matte's name, and when. */
  mattes?: Record<string, string>;
}

type Marks = Readonly<Record<string, PhoneMark>>;

const EMPTY: Marks = {};
let owner: string | null = null;
let marks: Marks = EMPTY;
const listeners = new Set<() => void>();
let writeTimer: ReturnType<typeof setTimeout> | undefined;

function file(userId: string): File {
  return new File(new Directory(Paths.document, 'phone-edits', nameFor(userId)), 'marks.json');
}

function save(): void {
  clearTimeout(writeTimer);
  const userId = owner;
  if (!userId) return;
  writeTimer = setTimeout(() => {
    try {
      const target = file(userId);
      target.parentDirectory.create({ intermediates: true, idempotent: true });
      target.write(JSON.stringify(marks));
    } catch {
      // A full disk: the marks still hold until the app closes.
    }
  }, 300);
}

function publish(next: Marks): void {
  marks = next;
  save();
  for (const listener of listeners) listener();
}

export function loadPhoneMarks(userId: string): void {
  if (owner === userId) return;
  owner = userId;
  marks = EMPTY;
  try {
    const stored = file(userId);
    if (stored.exists) {
      const parsed = JSON.parse(stored.textSync()) as unknown;
      if (parsed && typeof parsed === 'object') marks = parsed as Marks;
    }
  } catch {
    marks = EMPTY;
  }
  for (const listener of listeners) listener();
}

export function resetPhoneMarks(): void {
  clearTimeout(writeTimer);
  owner = null;
  marks = EMPTY;
  for (const listener of listeners) listener();
}

/** Whose marks are loaded: the account signed in, or null. */
export function phoneMarksOwner(): string | null {
  return owner;
}

export function phoneMark(id: string): PhoneMark | undefined {
  return marks[id];
}

/** Changes some of a photo's marks; undefined leaves one as it is, null clears it. */
export function setPhoneMark(id: string, change: PhoneMark): void {
  const next = { ...(marks[id] ?? {}), ...change };
  publish({ ...marks, [id]: next });
}

/** Keeps a photo's edit; null is "as shot". */
export function keepPhoneEdit(id: string, recipe: Record<string, unknown> | null): void {
  setPhoneMark(id, { recipe, editedAt: new Date().toISOString() });
}

export function isEdited(mark: PhoneMark | undefined): boolean {
  return !!mark?.recipe;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePhoneMarks(): Marks {
  return useSyncExternalStore(subscribe, () => marks, () => EMPTY);
}

/** Mounted once with the session. */
export function usePhoneMarksLoader(userId: string | undefined): void {
  useEffect(() => {
    if (userId) loadPhoneMarks(userId);
    else resetPhoneMarks();
  }, [userId]);
}
