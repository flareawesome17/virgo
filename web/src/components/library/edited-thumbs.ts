/**
 * Grid thumbnails with the edit on them (L2b).
 *
 * After every save of a Library photo's edit — from the editor, Paste to
 * many, Sync settings or Auto sync — the edit is drawn onto the photo's plain
 * grid thumbnail with the editor's own engine, on a canvas of its own that
 * nothing shows, and kept beside it. The server marks it as current only if
 * the edit has not changed since (see app/desktop-library/thumb), and the
 * grid shows it from then on.
 *
 * Drawn from the 480-pixel thumbnail, not the RAW, so it is quick: a few
 * milliseconds a photo. What the thumbnail cannot show is left out — lens
 * corrections (no lens profile here) and masks that need the subject or sky
 * finder — which at grid size is rarely missed.
 */
import { PhotoEngine } from '@/lib/photo-edit/engine';
import type { BakedProfile } from '@/lib/photo-edit/user-profiles';
import { bakedProfileFor } from '@/components/editor/use-user-profiles';
import { isDefaultRecipe, normaliseRecipe, type Recipe } from '@/lib/photo-edit/recipe';
import type { LocalEdit } from '@/lib/library/types';

const LONG_EDGE = 480;
/** The engine is let go once nothing has been drawn for this long. */
const IDLE_MS = 20_000;
const HEADERS = { 'X-Virgo-Library': '1' };

const queue = new Map<number, LocalEdit>();
let running = false;
let engine: PhotoEngine | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

function engineNow(): PhotoEngine {
  if (idle) clearTimeout(idle);
  idle = null;
  if (engine && !engine.lost) return engine;
  engine?.dispose();
  engine = new PhotoEngine(document.createElement('canvas'));
  return engine;
}

function letGoSoon(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    engine?.dispose();
    engine = null;
    idle = null;
  }, IDLE_MS);
}

/**
 * `recipe` drawn onto `bitmap` (the photo as the Library has it), scaled to
 * `longEdge`, with the brought profile it names (`profile`, from
 * `thumbProfile`). One engine serves the grid's thumbnails and the loupe's previews
 * (edited-previews.ts): a draw is synchronous, so two never meet.
 */
export function renderEdit(bitmap: ImageBitmap, recipe: Recipe, longEdge?: number, profile: BakedProfile | null = null): ImageData {
  try {
    const drawing = engineNow();
    drawing.setSource(bitmap, { width: bitmap.width, height: bitmap.height });
    drawing.setUserProfile(profile);
    return drawing.renderFull(bitmap, recipe, longEdge);
  } catch (err) {
    // Graphics that went away: a new engine next time.
    engine?.dispose();
    engine = null;
    throw err;
  } finally {
    letGoSoon();
  }
}

/**
 * The brought profile an edit names, as a thumbnail draws it: drawn from the
 * camera's own JPEG, so only a .cube look (a .dcp's place is the camera's
 * colour, which that JPEG already has).
 */
export function thumbProfile(recipe: Recipe): Promise<BakedProfile | null> {
  return bakedProfileFor(recipe.crs.CameraProfile, false, null, null);
}

async function draw(edit: LocalEdit): Promise<void> {
  if (!edit.recipe || edit.updatedAt == null) return;
  const recipe = normaliseRecipe(edit.recipe);
  if (isDefaultRecipe(recipe)) return;
  // The plain thumbnail, as the grid has it (the browser usually has it cached).
  const response = await fetch(`/desktop-library/thumb/${edit.id}`, { headers: HEADERS });
  if (!response.ok) return;
  const profile = await thumbProfile(recipe);
  const bitmap = await createImageBitmap(await response.blob());
  let image: ImageData;
  try {
    image = renderEdit(bitmap, recipe, LONG_EDGE, profile);
  } finally {
    bitmap.close();
  }
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  // 409: the edit moved on while this was drawn; the newer save draws again.
  await fetch(`/desktop-library/thumb/${edit.id}?edit=${edit.updatedAt}`, { method: 'PUT', headers: HEADERS, body: jpeg });
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.size) {
      const [id, edit] = queue.entries().next().value as [number, LocalEdit];
      queue.delete(id);
      try {
        await draw(edit);
      } catch {
        // A photo without a thumbnail yet, or graphics that went away: the grid shows the plain one.
        engine?.dispose();
        engine = null;
      }
    }
  } finally {
    running = false;
    letGoSoon();
  }
}

/** Draws each saved edit onto its photo's thumbnail, in the background; the latest save of a photo wins. */
export function drawEditedThumbs(saved: readonly LocalEdit[]): void {
  if (typeof document === 'undefined') return;
  for (const edit of saved) {
    if (!edit.recipe || edit.updatedAt == null) continue;
    queue.delete(edit.id);
    queue.set(edit.id, edit);
  }
  void drain();
}
