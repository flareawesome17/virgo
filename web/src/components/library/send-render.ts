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
import { cameraKey, lookupLens, type CameraDetails, type LensTable } from '@/lib/photo-edit/lens';
import { fitUsable, type CameraFit } from '@/lib/photo-edit/camera-match';
import { loadCameraFits } from '@/components/editor/use-camera-fits';
import { bakedProfileFor } from '@/components/editor/use-user-profiles';
import { loadLensTable } from '@/lib/photo-edit/lens-table';
import { maskFinder } from '@/lib/photo-edit/detect';
import { mattesFor, type MatteSet } from '@/lib/photo-edit/masks-raster';
import { normaliseRecipe, type CrsSettings, type Recipe } from '@/lib/photo-edit/recipe';
import { outputSize } from '@/lib/photo-edit/geometry';
import { libraryRawType } from '@/lib/photo-edit/raw';
import { decodePhoto, developRaw, previewOf, type DeepPixels } from '@/lib/photo-edit/source';
import type { JpegJob, JpegReply } from '@/lib/photo-edit/jpeg.worker';
import { sentName } from '@/lib/library/send-plan';
import type { SendItem } from '@/lib/library/types';
import { libraryApi } from './library-api';
import { localEditStore, localKey } from './local-edit-store';

/** The size the subject and sky are found at, and the engine's working picture: the editor's. */
const PREVIEW_EDGE = 2560;
/** How much of a JPEG original holds its Exif. */
const HEAD_BYTES = 256 * 1024;

/** What drawing a photo needs to know about it: a queued send's item, or a Library photo being exported. */
export type RenderItem = Pick<SendItem, 'photoId' | 'name' | 'taken' | 'camera' | 'lens' | 'iso' | 'shutter' | 'aperture' | 'focal'>;

export interface Prepared {
  item: RenderItem;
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

/** The lens table, the lens chosen per camera and Camera Matching's fits, read once per run. */
export interface LensContext {
  table: LensTable | null;
  choices: readonly LensChoice[];
  fits: readonly CameraFit[];
}

export async function lensContext(): Promise<LensContext> {
  const [table, choices, fits] = await Promise.all([
    loadLensTable().catch(() => null),
    localEditStore.lensChoices().catch(() => [] as LensChoice[]),
    loadCameraFits().then((all) => all.fits, () => [] as CameraFit[]),
  ]);
  return { table, choices, fits };
}

/** The photo's pixels and edit, ready to draw. */
/**
 * `longEdge` is the copy's long edge (null for full size): a RAW is developed
 * only as large as that needs. `asShot` leaves the edit out: the phone's
 * editing copy (phone-sync.ts), which the edit travels beside.
 */
export async function prepare(
  item: RenderItem,
  engine: Pick<PhotoEngine, 'canDrawDeep' | 'maxTextureSize'>,
  signal: AbortSignal,
  longEdge: number | null = null,
  { asShot = false }: { asShot?: boolean } = {},
): Promise<Prepared> {
  const edit = asShot ? { recipe: null, updatedAt: null } : await libraryApi.edit(item.photoId);
  const recipe = normaliseRecipe(edit.recipe);
  const editAt = edit.updatedAt ?? 0;
  const raw = libraryRawType(item.name) !== null;

  if (raw) {
    const deep = engine.canDrawDeep;
    const source = { libraryId: item.photoId };
    const small = await developRaw(source, { half: true, maxEdge: Math.min(PREVIEW_EDGE, engine.maxTextureSize), deep, rgba: true }, signal);
    const preview = await createImageBitmap(new ImageData(small.rgba!, small.width, small.height));
    const previewDeep = small.deep ? { width: small.width, height: small.height, data: small.deep } : undefined;
    // Only as many pixels as the copy needs: a 2048-pixel copy of a 24-megapixel
    // RAW draws from the preview already made, a 4096 one from the decoder's
    // half size, and only larger copies (or tight crops) develop it whole,
    // which takes the decoder five times as long.
    const enough = (width: number, height: number) => longEdge != null && longestSide(outputSize(recipe, width, height)) >= longEdge;
    if (enough(small.width, small.height)) {
      const full: ImageBitmap | DeepPixels = previewDeep ?? preview;
      return {
        item, recipe, editAt, preview, previewDeep, size: small.full, full,
        camera: small.camera ?? null, head: null,
        release: () => preview.close(),
      };
    }
    const half = enough(Math.floor(small.full.width / 2), Math.floor(small.full.height / 2));
    let large;
    try {
      large = await developRaw(source, { half, maxEdge: engine.maxTextureSize, deep, rgba: !deep }, signal);
    } catch (err) {
      preview.close();
      throw err;
    }
    const full: ImageBitmap | DeepPixels = large.deep
      ? { width: large.width, height: large.height, data: large.deep }
      : await createImageBitmap(new ImageData(large.rgba!, large.width, large.height));
    return {
      item, recipe, editAt, preview, previewDeep,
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

let jpegWorker: Worker | null | undefined;
let jpegJobs = 0;
const jpegWaiting = new Map<number, { resolve: (jpeg: Uint8Array) => void; reject: (err: Error) => void }>();

/** The JPEG of finished pixels, made in a worker so the page keeps moving; on the page where workers can't. */
async function encodeJpeg(image: ImageData, quality: number): Promise<Uint8Array> {
  if (jpegWorker === undefined) {
    try {
      jpegWorker = new Worker(new URL('../../lib/photo-edit/jpeg.worker.ts', import.meta.url), { type: 'module', name: 'virgo-jpeg' });
      jpegWorker.onmessage = (event: MessageEvent<JpegReply>) => {
        const reply = event.data;
        const waiting = jpegWaiting.get(reply.id);
        jpegWaiting.delete(reply.id);
        if (!waiting) return;
        if (reply.ok) waiting.resolve(new Uint8Array(reply.jpeg));
        else waiting.reject(new Error(reply.message));
      };
      jpegWorker.onerror = () => {
        for (const waiting of jpegWaiting.values()) waiting.reject(new Error('This computer could not make the JPEG.'));
        jpegWaiting.clear();
        jpegWorker = null;
      };
    } catch {
      jpegWorker = null;
    }
  }
  const worker = jpegWorker;
  if (worker) {
    const id = ++jpegJobs;
    const pixels = image.data.buffer as ArrayBuffer;
    return new Promise<Uint8Array>((resolve, reject) => {
      jpegWaiting.set(id, { resolve, reject });
      worker.postMessage({ id, width: image.width, height: image.height, pixels, quality } satisfies JpegJob, [pixels]);
    });
  }
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This computer could not make the JPEG.');
  context.putImageData(image, 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
  canvas.width = 0;
  canvas.height = 0;
  return jpeg;
}

function longestSide(size: { width: number; height: number }): number {
  return Math.max(size.width, size.height);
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
  engine.setSource(prepared.preview, prepared.size, prepared.previewDeep, libraryRawType(item.name) !== null);

  // The subject and sky, found as the editor finds them (kept, so a photo opened there since needs no second look).
  const mattes: MatteSet = {};
  for (const request of mattesFor(recipe.masks)) mattes[request.key] = await maskFinder().find(localKey(item.photoId), request, prepared.preview);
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
  // Camera Matching, as the editor draws it: this RAW's camera's fit, if good enough.
  const key = prepared.camera ? cameraKey(prepared.camera) : null;
  engine.setCameraFit((key && lens.fits.find((fit) => fit.camera === key && fitUsable(fit))) || null);
  // A profile brought to this computer that the edit names, as the editor draws it.
  const raw = libraryRawType(item.name) !== null;
  engine.setUserProfile(await bakedProfileFor(recipe.crs.CameraProfile, raw, prepared.camera?.make, prepared.camera?.model));

  const image = await engine.renderFullAsync(prepared.full, recipe, options.longEdge ?? undefined);
  const jpeg = await encodeJpeg(image, options.quality / 100);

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
