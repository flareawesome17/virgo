/**
 * One Library photo, made into the JPEG Send to Virgo uploads (L3).
 *
 * Exactly what the editor's Save does, without the editor: the photo's edit
 * as the catalog (or its .xmp) has it now, drawn by the same engine from the
 * full-size pixels — the RAW developed again by the desktop app's decoder —
 * with its lens profile and its subject and sky found as the editor finds
 * them. The copy keeps when it was taken, the camera and the lens, so it
 * sorts in the album by the moment it was taken.
 *
 * Two steps, so the queue can develop the next photo (on the decoder, off
 * this thread) while this one draws on the graphics card: `prepare` gets the
 * pixels and `draw` makes the JPEG.
 */
import type { LensChoice } from '@/api/endpoints/photoEdits';
import type { PhotoEngine } from '@/lib/photo-edit/engine';
import { cameraDetails, withCameraDetails, writtenCameraDetails } from '@/lib/photo-edit/exif';
import { lookupLens, type CameraDetails, type LensTable } from '@/lib/photo-edit/lens';
import { loadLensTable } from '@/lib/photo-edit/lens-table';
import { maskFinder } from '@/lib/photo-edit/detect';
import { modelsFor, type MatteSet } from '@/lib/photo-edit/masks-raster';
import { normaliseRecipe, type CrsSettings, type Recipe } from '@/lib/photo-edit/recipe';
import { decodePhoto, developRaw, isRawFile, previewOf, type DeepPixels } from '@/lib/photo-edit/source';
import { sentName } from '@/lib/library/send-plan';
import type { SendItem } from '@/lib/library/types';
import { libraryApi } from './library-api';
import { localEditStore, localKey } from './local-edit-store';

/** The size the subject and sky are found at, and the engine's working picture: the editor's. */
const PREVIEW_EDGE = 2560;
/** How much of a JPEG original holds its Exif. */
const HEAD_BYTES = 256 * 1024;

export interface Prepared {
  item: SendItem;
  recipe: Recipe;
  /** The edit's updatedAt (0 for none), recorded with the copy so a later edit shows it is out of date. */
  editAt: number;
  preview: ImageBitmap;
  previewDeep?: DeepPixels;
  /** The photograph's full size, upright. */
  size: { width: number; height: number };
  full: ImageBitmap | DeepPixels;
  camera: CameraDetails | null;
  /** The start of a JPEG original, for its own Exif; null for a RAW. */
  head: Uint8Array | null;
  release: () => void;
}

export interface SendCopy {
  blob: Blob;
  name: string;
}

/** The lens table and the lens chosen per camera, read once per run. */
export interface LensContext {
  table: LensTable | null;
  choices: readonly LensChoice[];
}

export async function lensContext(): Promise<LensContext> {
  const [table, choices] = await Promise.all([
    loadLensTable().catch(() => null),
    localEditStore.lensChoices().catch(() => [] as LensChoice[]),
  ]);
  return { table, choices };
}

/** The photo's pixels and edit, ready to draw. */
export async function prepare(item: SendItem, engine: Pick<PhotoEngine, 'canDrawDeep' | 'maxTextureSize'>, signal: AbortSignal): Promise<Prepared> {
  const edit = await libraryApi.edit(item.photoId);
  const recipe = normaliseRecipe(edit.recipe);
  const editAt = edit.updatedAt ?? 0;
  const raw = isRawFile({ contentType: '', originalName: item.name, key: localKey(item.photoId) });

  if (raw) {
    const deep = engine.canDrawDeep;
    const source = { libraryId: item.photoId };
    // Both at once: the decoder runs two side by side.
    const [small, large] = await Promise.all([
      developRaw(source, { half: true, maxEdge: Math.min(PREVIEW_EDGE, engine.maxTextureSize), deep, rgba: true }, signal),
      developRaw(source, { half: false, maxEdge: engine.maxTextureSize, deep, rgba: !deep }, signal),
    ]);
    const preview = await createImageBitmap(new ImageData(small.rgba!, small.width, small.height));
    const full: ImageBitmap | DeepPixels = large.deep
      ? { width: large.width, height: large.height, data: large.deep }
      : await createImageBitmap(new ImageData(large.rgba!, large.width, large.height));
    return {
      item, recipe, editAt, preview,
      previewDeep: small.deep ? { width: small.width, height: small.height, data: small.deep } : undefined,
      size: small.full,
      full,
      camera: large.camera ?? small.camera ?? null,
      head: null,
      release: () => {
        preview.close();
        if (!('data' in full)) full.close();
      },
    };
  }

  const blob = await libraryApi.original(item.photoId, signal);
  const decoded = await decodePhoto(blob);
  const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
  const size = { width: decoded.width, height: decoded.height };
  const full = Math.max(decoded.width, decoded.height) > engine.maxTextureSize ? await previewOf(decoded, engine.maxTextureSize) : decoded;
  const preview = await previewOf(decoded, PREVIEW_EDGE);
  if (full !== decoded) decoded.close();
  return {
    item, recipe, editAt, preview, size, full, camera: null, head,
    release: () => {
      preview.close();
      full.close();
    },
  };
}

/** The make and model as the catalog has them ("Canon EOS R5"), for a RAW the decoder didn't name. */
function makeAndModel(camera: CameraDetails | null, catalog: string | null): { make: string | null; model: string | null } {
  if (camera?.make || camera?.model) return { make: camera.make ?? null, model: camera.model ?? null };
  if (!catalog) return { make: null, model: null };
  const [make, ...rest] = catalog.split(' ');
  return { make, model: rest.length ? catalog : null };
}

/** Draws the prepared photo with its edit and makes the JPEG. Releases nothing: the caller does. */
export async function draw(
  prepared: Prepared,
  engine: PhotoEngine,
  options: { longEdge: number | null; quality: number },
  lens: LensContext,
): Promise<SendCopy> {
  const { item, recipe } = prepared;
  engine.setSource(prepared.preview, prepared.size, prepared.previewDeep);

  // The subject and sky, found as the editor finds them (kept, so a photo opened there since needs no second look).
  const mattes: MatteSet = {};
  for (const model of modelsFor(recipe.masks)) mattes[model] = await maskFinder().find(localKey(item.photoId), model, prepared.preview);
  engine.setMattes(mattes);

  let profile = null;
  if (lens.table) {
    const own: CrsSettings = {};
    for (const name of ['LensProfileSetup', 'LensProfileName', 'LensProfileFocalLength'] as const) {
      if (recipe.crs[name] !== undefined) own[name] = recipe.crs[name];
    }
    const details: CameraDetails = prepared.camera ?? {};
    profile = lookupLens(lens.table, details, own, lens.choices).profile;
  }
  engine.setLensProfile(profile);

  const image = engine.renderFull(prepared.full, recipe, options.longEdge ?? undefined);
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This computer could not make the JPEG.');
  context.putImageData(image, 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: options.quality / 100 })).arrayBuffer());
  canvas.width = 0;
  canvas.height = 0;

  const lifted = prepared.head ? cameraDetails(prepared.head, image.width, image.height) : null;
  const details = lifted ?? writtenCameraDetails({
    ...makeAndModel(prepared.camera, item.camera),
    lens: prepared.camera?.lens ?? item.lens,
    taken: item.taken,
    iso: item.iso,
    shutter: item.shutter,
    aperture: item.aperture ?? prepared.camera?.aperture ?? null,
    focal: item.focal ?? prepared.camera?.focal ?? null,
    width: image.width,
    height: image.height,
  });
  const withDetails = withCameraDetails(jpeg, details);
  return { blob: new Blob([withDetails.slice()], { type: 'image/jpeg' }), name: sentName(item.name) };
}
