/**
 * Getting the original into the editor.
 *
 * The editor needs the photograph's pixels, and a page may only read pixels
 * it fetched with the bucket's permission (CORS). The bucket's rules have
 * always been set for uploads; whether they let a page read is not something
 * the app controls. So the signed URL is tried first — it is the fast path,
 * straight from storage — and when the bucket refuses, the same file comes
 * through the API instead, which checks the person may download it.
 */
import { requestBlob } from '@/api/client';
import type { StoredFile } from '@/api';
import { IS_DESKTOP } from '@/lib/desktop';
import { isRawType, rawTypeForName, readDeveloped, type Developed, type DevelopedHeader, type DevelopOptions } from './raw';

/** Set after the bucket refuses once, so later photos skip straight to the API. */
let bucketRefusesPages = false;

const SOURCE_TIMEOUT_MS = 180_000;

export async function loadOriginal(file: Pick<StoredFile, 'key' | 'url'>, signal?: AbortSignal): Promise<Blob> {
  if (file.url && !bucketRefusesPages) {
    try {
      const response = await fetch(file.url, { mode: 'cors', credentials: 'omit', signal });
      if (response.ok) return await response.blob();
    } catch (err) {
      if (signal?.aborted) throw err;
      bucketRefusesPages = true;
    }
  }
  return requestBlob('/photo-edits/source', {
    query: { key: file.key },
    signal,
    timeoutMs: SOURCE_TIMEOUT_MS,
  });
}

export class UnreadablePhoto extends Error {
  constructor() {
    super("This kind of photo can't be opened in the editor yet.");
    this.name = 'UnreadablePhoto';
  }
}

/** The photograph drawn upright, as the browser decodes it. */
export async function decodePhoto(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, {
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
    });
  } catch {
    throw new UnreadablePhoto();
  }
}

/** A smaller copy for drawing while editing; the full one is kept for saving. */
export async function previewOf(bitmap: ImageBitmap, longEdge: number): Promise<ImageBitmap> {
  const longest = Math.max(bitmap.width, bitmap.height);
  if (longest <= longEdge) return bitmap;
  const factor = longEdge / longest;
  return createImageBitmap(bitmap, {
    resizeWidth: Math.max(1, Math.round(bitmap.width * factor)),
    resizeHeight: Math.max(1, Math.round(bitmap.height * factor)),
    resizeQuality: 'high',
    premultiplyAlpha: 'none',
  });
}

/** A camera RAW file, by its stored type or, failing that, its name. */
export function isRawFile(file: Pick<StoredFile, 'contentType' | 'originalName' | 'key'>): boolean {
  return isRawType(file.contentType) || rawTypeForName(file.originalName) !== null || rawTypeForName(file.key) !== null;
}

/** Half-float pixels (RGBA, sRGB-encoded, may pass 1.0) for the engine. */
export interface DeepPixels {
  width: number;
  height: number;
  data: Uint16Array;
}

/** Said where a RAW can't be developed: anywhere but the desktop app. */
export const RAW_NEEDS_DESKTOP = 'RAW files are edited in the Virgo desktop app. Open this photo there, or edit a JPEG of it here.';

/** Where the desktop server reads a RAW from: a Library photo on this computer, or bytes the page holds. */
export type RawSource = { libraryId: number } | { blob: Blob };

/**
 * Develops a RAW file in the desktop app, where the app's server runs the RAW
 * decoder (app/desktop-editor/develop; see raw.ts). The website has none.
 */
export async function developRaw(source: RawSource, options: DevelopOptions, signal?: AbortSignal): Promise<Developed> {
  if (!IS_DESKTOP) throw new Error(RAW_NEEDS_DESKTOP);
  const query = new URLSearchParams({ half: options.half ? '1' : '0', edge: String(options.maxEdge) });
  const headers = { 'X-Virgo-Library': '1' };
  const response =
    'libraryId' in source
      ? await fetch(`/desktop-editor/develop?id=${source.libraryId}&${query}`, { headers, signal, cache: 'no-store' })
      : await fetch(`/desktop-editor/develop?${query}`, { method: 'POST', body: source.blob, headers, signal, cache: 'no-store' });
  if (!response.ok) {
    const said = (await response.json().catch(() => null)) as { message?: unknown } | null;
    throw new Error(typeof said?.message === 'string' ? said.message : 'This RAW file could not be opened.');
  }
  let header: DevelopedHeader;
  try {
    header = JSON.parse(decodeURIComponent(response.headers.get('X-Virgo-Raw') ?? '')) as DevelopedHeader;
  } catch {
    throw new Error('This RAW file could not be opened.');
  }
  return readDeveloped(header, await response.arrayBuffer(), options);
}
