/**
 * Send to Virgo's arithmetic (L3), kept apart from the screens so it can be
 * tested: which section each photo goes into, roughly how much space the
 * copies take, and what each copy is called.
 */
import type { LibraryPhoto, LibraryRoot } from './types';

/** The long edge Send offers first (the user's decision, 2026-12-10), at quality 90. */
export const DEFAULT_LONG_EDGE = 4096;
export const DEFAULT_QUALITY = 90;
export const SIZE_CHOICES: readonly (number | null)[] = [4096, null, 2048];

/** Pixels a camera of unknown size is guessed at: 24 megapixels, 3:2. */
const GUESS = { width: 6000, height: 4000 };

/**
 * Bytes a JPEG takes per pixel at `quality`: about 0.27 at 90 for a
 * photograph, halving every ten points down and doubling every ten up. A
 * guess, shown as "about"; real sizes replace it as photos are sent.
 */
export function bytesPerPixel(quality: number): number {
  return 0.27 * 2 ** ((Math.min(Math.max(quality, 1), 100) - 90) / 10);
}

/** The size a photo is sent at: its own, or shrunk so the long edge is `longEdge` (never enlarged). */
export function sentSize(photo: Pick<LibraryPhoto, 'width' | 'height' | 'pw' | 'ph'>, longEdge: number | null): { width: number; height: number } {
  const width = photo.width ?? photo.pw ?? GUESS.width;
  const height = photo.height ?? photo.ph ?? GUESS.height;
  const long = Math.max(width, height);
  if (longEdge == null || long <= longEdge) return { width, height };
  const scale = longEdge / long;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Roughly how many bytes `photos` take when sent at `longEdge` and `quality`. */
export function estimateBytes(photos: readonly Pick<LibraryPhoto, 'width' | 'height' | 'pw' | 'ph'>[], longEdge: number | null, quality: number): number {
  const perPixel = bytesPerPixel(quality);
  let total = 0;
  for (const photo of photos) {
    const { width, height } = sentSize(photo, longEdge);
    total += width * height * perPixel;
  }
  return Math.round(total);
}

/**
 * The section a photo goes into with "A section for each folder": the
 * folder it is in, by its own name (Reception/Speeches → Speeches), or the
 * shoot's name for photos at its top.
 */
export function sectionFor(photo: Pick<LibraryPhoto, 'dir' | 'root'>, roots: readonly Pick<LibraryRoot, 'id' | 'name'>[]): string {
  const leaf = photo.dir.split('/').filter(Boolean).pop();
  if (leaf) return leaf;
  return roots.find((r) => r.id === photo.root)?.name ?? 'Photos';
}

/** Each section and how many photos go into it, in the order they first appear. */
export function sectionCounts(photos: readonly Pick<LibraryPhoto, 'dir' | 'root'>[], roots: readonly Pick<LibraryRoot, 'id' | 'name'>[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const name = sectionFor(photo, roots);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

/** What a photo's copy is called in the album: its own name, as a JPEG. */
export function sentName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '') || name;
  return `${base}.jpg`;
}

/** A section's name matched to one the album already has, ignoring case and spaces at the ends. */
export function sameSection(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** "4096 px", "Full size", "2048 px". */
export function sizeLabel(longEdge: number | null): string {
  return longEdge == null ? 'Full size' : `${longEdge} px`;
}
