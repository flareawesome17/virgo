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
