/**
 * The lens table, from the website (public/lensfun/lenses.json there, about
 * 1 MB, 290 KB as sent), loaded once while the app runs, when a photo first
 * needs it. See lens.ts.
 */
import { SITE } from '@/src/lib/profile-media';
import { isLensTable, type LensTable } from './lens';

let loading: Promise<LensTable> | null = null;

export function loadLensTable(): Promise<LensTable> {
  loading ??= fetch(`${SITE.replace(/\/+$/, '')}/lensfun/lenses.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`The lens table did not load (${response.status}).`);
      return response.json() as Promise<unknown>;
    })
    .then((table) => {
      if (!isLensTable(table)) throw new Error('The lens table is not one this app can read.');
      return table;
    })
    .catch((err: unknown) => {
      // Try again next time rather than keep the failure while the app runs.
      loading = null;
      throw err;
    });
  return loading;
}

/** How much of a file's start holds its camera details (Exif sits near the front). */
export const DETAILS_BYTES = 256 * 1024;

/**
 * The first part of the original, for its camera and lens: the copy the
 * phone edits is a smaller one without them. Null when it cannot be had.
 */
export async function originalHead(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url, { headers: { Range: `bytes=0-${DETAILS_BYTES - 1}` } });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > DETAILS_BYTES ? bytes.subarray(0, DETAILS_BYTES) : bytes;
  } catch {
    return null;
  }
}
