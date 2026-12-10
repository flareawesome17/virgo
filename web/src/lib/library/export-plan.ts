/**
 * Export to a folder's arithmetic, kept apart from the screens so it can be
 * tested: the order photos go out in and what each JPEG is called.
 *
 * "Numbered" is for a same-day edit: a slideshow plays a folder by name, so
 * the photos of two cameras, whose own names don't interleave, are numbered
 * in the order they were taken instead.
 */
import type { LibraryPhoto } from './types';

export type Naming = { kind: 'original' } | { kind: 'numbered'; base: string };

/** Characters Windows and macOS refuse in a file name, and control characters. */
const NOT_IN_NAMES = /[<>:"/\\|?*\u0000-\u001f]/g;
/** Names Windows keeps for devices, with any extension. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** `name` as a file name every system takes: no path, no refused characters, no trailing dots or spaces. */
export function safeFileName(name: string): string {
  let safe = name.replace(NOT_IN_NAMES, '_').replace(/[. ]+$/, '').trim();
  if (!safe || safe === '.' || safe === '..') safe = 'Photo';
  if (DEVICE.test(safe)) safe = `_${safe}`;
  return safe.slice(0, 180);
}

/** The order photos go out in: as taken (photos without a time last, by name), then by name. */
export function exportOrder<T extends Pick<LibraryPhoto, 'taken' | 'name' | 'id'>>(photos: readonly T[]): T[] {
  return [...photos].sort((a, b) => {
    if (a.taken !== b.taken) {
      if (a.taken == null) return 1;
      if (b.taken == null) return -1;
      return a.taken < b.taken ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id - b.id;
  });
}

/** What the `index`th (from 0) of `total` exported photos is called. */
export function exportName(photo: Pick<LibraryPhoto, 'name'>, naming: Naming, index: number, total: number): string {
  if (naming.kind === 'original') {
    const base = photo.name.replace(/\.[^./\\]+$/, '') || photo.name;
    return `${safeFileName(base)}.jpg`;
  }
  const digits = Math.max(3, String(total).length);
  const base = safeFileName(naming.base.trim() || 'Photo');
  return `${base}-${String(index + 1).padStart(digits, '0')}.jpg`;
}

/** `name` with " (2)", " (3)" … before its extension: the next try when a file already has the name. */
export function numberedAgain(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}
