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
import { isRawType, rawTypeForName, type Developed, type DevelopOptions } from './raw';
import type { FromRawWorker, ToRawWorker } from './raw-protocol';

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

/** Develops a RAW file in a worker of its own; see raw.ts. */
export function developRawBlob(blob: Blob, options: DevelopOptions, signal?: AbortSignal): Promise<Developed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./raw.worker.ts', import.meta.url), { type: 'module', name: 'virgo-raw' });
    const stop = () => {
      worker.terminate();
      reject(signal?.reason ?? new DOMException('Stopped', 'AbortError'));
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      signal?.removeEventListener('abort', stop);
      worker.terminate();
    };
    worker.onmessage = (event: MessageEvent<FromRawWorker>) => {
      end();
      const message = event.data;
      if (message.type === 'failed') reject(new Error(message.message));
      else resolve(message);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      end();
      reject(new Error('This RAW file could not be opened.'));
    };
    blob.arrayBuffer().then(
      (bytes) => {
        const message: ToRawWorker = { bytes, options };
        worker.postMessage(message, [bytes]);
      },
      (err) => {
        end();
        reject(err);
      },
    );
  });
}
