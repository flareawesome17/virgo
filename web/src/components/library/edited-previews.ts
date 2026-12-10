'use client';

/**
 * The loupe and compare with the edit on (2026-12-10). They show each file's
 * own preview, which is there the moment a key moves to it; a photo with an
 * edit has that edit drawn onto the preview with the editor's engine, the way
 * the grid's thumbnails are (edited-thumbs.ts), and swapped in once drawn.
 *
 * Two sizes: one for the screen (fitEdge), drawn after the photo has been on
 * screen for a moment so holding an arrow key doesn't draw every photo it
 * passes; and the preview's full size, only when zoomed to 100%. What the
 * preview cannot show is left out, as on the thumbnails: lens corrections and
 * masks that need the subject or sky finder.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { outputSize } from '@/lib/photo-edit/geometry';
import { isDefaultRecipe, normaliseRecipe } from '@/lib/photo-edit/recipe';
import type { LibraryPhoto } from '@/lib/library/types';
import { renderEdit, thumbProfile } from './edited-thumbs';
import { libraryApi, previewUrl } from './library-api';

/**
 * The screen-sized drawing's long edge: the most the loupe can show of it,
 * with the panels beside it, and no more. Every pixel costs: on a 1920-pixel
 * screen a 2560-pixel drawing held the page for a third of a second.
 */
function fitEdge(): number {
  const screen = Math.max(window.innerWidth, window.innerHeight) * (window.devicePixelRatio || 1);
  return Math.min(2560, Math.max(800, Math.round(screen * 0.75)));
}
/** How long a photo is on screen before its edit is drawn. */
const SETTLE_MS = 150;
/** Drawings kept, as object URLs. */
const KEEP = 8;

export interface EditedPreview {
  url: string;
  /** The edited picture's size at 100% of the preview (cropped, turned). */
  width: number;
  height: number;
}

type Size = 'fit' | 'full';

const drawn = new Map<string, Promise<EditedPreview | null>>();

function keep(key: string, drawing: Promise<EditedPreview | null>): void {
  drawn.set(key, drawing);
  drawing.catch(() => drawn.delete(key));
  while (drawn.size > KEEP) {
    const [oldest, gone] = drawn.entries().next().value as [string, Promise<EditedPreview | null>];
    drawn.delete(oldest);
    // Revoked a little later, so an <img> that has just been given it can finish loading.
    void gone.then((p) => p && setTimeout(() => URL.revokeObjectURL(p.url), 10_000), () => undefined);
  }
}

// Saves made in the editor, by photo: the loupe looks again at once rather
// than at the catalog's next poll.
const changes = new Map<number, number>();
const listeners = new Set<() => void>();

/** Called by the Library's edit store whenever photos' edits are saved or reset. */
export function editsChanged(ids: readonly number[]): void {
  for (const id of ids) changes.set(id, (changes.get(id) ?? 0) + 1);
  listeners.forEach((listen) => listen());
}

function subscribe(listen: () => void): () => void {
  listeners.add(listen);
  return () => listeners.delete(listen);
}

/** The preview's long edge, or 0 without one. */
const previewEdge = (photo: LibraryPhoto) => Math.max(photo.pw ?? 0, photo.ph ?? 0);

async function draw(photo: LibraryPhoto, size: Size, signal: AbortSignal): Promise<EditedPreview | null> {
  const edit = await libraryApi.edit(photo.id);
  if (!edit.recipe || signal.aborted) return null;
  const recipe = normaliseRecipe(edit.recipe);
  if (isDefaultRecipe(recipe)) return null;
  // A preview no bigger than the screen size is drawn once, at its own size.
  const edge = fitEdge();
  const whole = size === 'full' || previewEdge(photo) <= edge;
  const key = `${photo.id}:${photo.v}:${edit.updatedAt ?? JSON.stringify(edit.recipe)}:${whole ? 'full' : edge}`;
  const found = drawn.get(key);
  if (found) return found;
  const drawing = (async () => {
    // The browser usually has it already: the loupe asked for it first.
    const response = await fetch(previewUrl(photo));
    if (!response.ok) return null;
    const decoded = await createImageBitmap(await response.blob());
    // The 100% size, measured on the preview itself (already the right way up).
    const full = outputSize(recipe, decoded.width, decoded.height);
    let bitmap = decoded;
    if (!whole) {
      // Made smaller by the browser, off this thread: a 48 MP preview sent to
      // the graphics card whole held the page for a second.
      const factor = edge / Math.max(decoded.width, decoded.height);
      bitmap = await createImageBitmap(decoded, {
        resizeWidth: Math.max(1, Math.round(decoded.width * factor)),
        resizeHeight: Math.max(1, Math.round(decoded.height * factor)),
        resizeQuality: 'high',
      });
      decoded.close();
    }
    const profile = await thumbProfile(recipe);
    let image: ImageData;
    try {
      image = renderEdit(bitmap, recipe, undefined, profile);
    } finally {
      bitmap.close();
    }
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    return { url: URL.createObjectURL(jpeg), width: full.width, height: full.height };
  })();
  keep(key, drawing);
  return drawing;
}

/**
 * The photo with its edit drawn on, at screen size, or at the preview's full
 * size once `zoomed`; null for a photo with no edit, or one that couldn't be
 * drawn. `drawing`: it has an edit, not drawn yet.
 */
export function useEditedPreview(photo: LibraryPhoto, zoomed: boolean): { preview: EditedPreview | null; drawing: boolean } {
  const changed = useSyncExternalStore(subscribe, () => changes.get(photo.id) ?? 0, () => 0);
  const subject = useRef(photo);
  useLayoutEffect(() => {
    subject.current = photo;
  });
  // A first edit counts before the catalog's next poll says the photo has one.
  const base = (photo.edited || changed > 0) && photo.pw ? `${photo.id}:${photo.v}:${photo.et ?? ''}:${changed}` : null;
  const [fit, setFit] = useState<{ base: string; preview: EditedPreview | null } | null>(null);
  const [full, setFull] = useState<{ base: string; preview: EditedPreview | null } | null>(null);

  useEffect(() => {
    if (!base) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      draw(subject.current, 'fit', abort.signal).then(
        (preview) => !abort.signal.aborted && setFit({ base, preview }),
        // Graphics that can't draw it: the plain preview stays.
        () => !abort.signal.aborted && setFit({ base, preview: null }),
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [base]);

  useEffect(() => {
    if (!base || !zoomed) return;
    const abort = new AbortController();
    draw(subject.current, 'full', abort.signal).then(
      (preview) => !abort.signal.aborted && setFull({ base, preview }),
      () => undefined,
    );
    return () => abort.abort();
  }, [base, zoomed]);

  if (!base) return { preview: null, drawing: false };
  const atFit = fit?.base === base ? fit.preview : null;
  const atFull = full?.base === base ? full.preview : null;
  return { preview: zoomed ? (atFull ?? atFit) : atFit, drawing: fit?.base !== base };
}
