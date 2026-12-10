/**
 * Opening a photo in the editor: the preview the engine draws from, the
 * full-size pixels for a JPEG, and the camera details.
 *
 * Photos on this computer (the Library) are also loaded ahead: while one is
 * edited, the ones either side are developed in the background, so the
 * arrow keys move on at once instead of waiting for the RAW decoder. Only a
 * neighbour is ever kept, and nothing is kept once the editor closes.
 */
import type { StoredFile } from '@/api';
import { readCameraDetails } from '@/lib/photo-edit/exif';
import type { CameraDetails } from '@/lib/photo-edit/lens';
import { decodePhoto, developRaw, isRawFile, previewOf, type DeepPixels, type RawSource } from '@/lib/photo-edit/source';
import type { EditStore } from './edit-store';

/** The largest preview the editor draws from: its working picture. */
export const PREVIEW_EDGE = 2560;
/** How much of a JPEG holds its Exif. */
const HEAD_BYTES = 256 * 1024;

export interface OpenedPhoto {
  /** The decoded JPEG at full size; null for a RAW, which is developed again for a copy. */
  full: ImageBitmap | null;
  preview: ImageBitmap;
  /** Deep (half-float) preview pixels, for a RAW where the engine draws them. */
  deep?: DeepPixels;
  /** The file as stored; null when the decoder read it from the drive and nothing needed it here. */
  original: Blob | null;
  size: { width: number; height: number };
  raw: RawSource | null;
  camera: CameraDetails | null;
}

type Caps = { canDrawDeep: boolean; maxTextureSize: number };

export function closePhoto(photo: OpenedPhoto): void {
  if (photo.preview !== photo.full) photo.preview.close();
  photo.full?.close();
}

export async function openPhoto(file: StoredFile, store: EditStore, engine: Caps, signal: AbortSignal): Promise<OpenedPhoto> {
  if (isRawFile(file)) {
    // On this computer the decoder reads the RAW from its drive by itself.
    const direct = store.directRawSource?.(file);
    const original = direct ? null : await store.loadOriginal(file, signal);
    const source = direct ?? store.rawSource(file, original!);
    const deep = engine.canDrawDeep;
    const out = await developRaw(source, { half: true, maxEdge: Math.min(PREVIEW_EDGE, engine.maxTextureSize), deep, rgba: true }, signal);
    const preview = await createImageBitmap(new ImageData(out.rgba!, out.width, out.height));
    if (signal.aborted) {
      preview.close();
      throw new DOMException('Aborted', 'AbortError');
    }
    return {
      full: null,
      preview,
      deep: out.deep ? { width: out.width, height: out.height, data: out.deep } : undefined,
      original,
      size: out.full,
      raw: source,
      camera: out.camera ?? null,
    };
  }
  const original = await store.loadOriginal(file, signal);
  const full = await decodePhoto(original);
  const camera = readCameraDetails(new Uint8Array(await original.slice(0, HEAD_BYTES).arrayBuffer()));
  if (signal.aborted) {
    full.close();
    throw new DOMException('Aborted', 'AbortError');
  }
  const preview = await previewOf(full, Math.min(PREVIEW_EDGE, engine.maxTextureSize));
  return { full, preview, original, size: { width: full.width, height: full.height }, raw: null, camera };
}

// ---------------------------------------------------------------- loading ahead

interface Ahead {
  promise: Promise<OpenedPhoto>;
  controller: AbortController;
}

const ahead = new Map<string, Ahead>();

function drop(entry: Ahead): void {
  entry.controller.abort();
  void entry.promise.then(closePhoto, () => undefined);
}

/** The photo opened ahead for `key`, now the caller's to close; null when there is none. */
export function takeAhead(key: string): Promise<OpenedPhoto> | null {
  const entry = ahead.get(key);
  if (!entry) return null;
  ahead.delete(key);
  return entry.promise;
}

/** Opens `files` ahead (RAW and JPEG alike) and lets go of any other photo opened ahead. */
export function openAhead(files: readonly StoredFile[], store: EditStore, engine: Caps): void {
  const wanted = new Set(files.map((f) => f.key));
  for (const [key, entry] of ahead) {
    if (!wanted.has(key)) {
      ahead.delete(key);
      drop(entry);
    }
  }
  for (const file of files) {
    if (ahead.has(file.key)) continue;
    const controller = new AbortController();
    const promise = openPhoto(file, store, engine, controller.signal);
    promise.catch(() => {
      // A photo that can't open ahead is opened again, and says why, when it's shown.
      if (ahead.get(file.key)?.promise === promise) ahead.delete(file.key);
    });
    ahead.set(file.key, { promise, controller });
  }
}

/** Lets go of everything opened ahead: the editor closed, or the photo list changed. */
export function dropAhead(): void {
  for (const entry of ahead.values()) drop(entry);
  ahead.clear();
}
