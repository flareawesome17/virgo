import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import type { Album } from '@/src/api';
import type { NewUpload } from '@/src/providers/UploadProvider';
import { crsNumber } from '../crs';
import { cameraDetails, readCameraDetails, withCameraDetails } from '../exif';
import { lookupLens } from '../lens';
import { loadLensTable } from '../lens-table';
import { isDefaultRecipe, normaliseRecipe, type CrsSettings, type Recipe } from '../recipe';
import { PhotoEngine } from '../skia-engine';
import { mattesFor, type MatteSet } from '../skia-masks';
import { matteFor } from '../use-photo-mattes';
import { decodePhoto } from '../offline/draw-save';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { inCloud, localUriOf, phoneCopy, phoneFileSize, phoneJpeg, phoneKey, phoneOriginalBytes, contentTypeOf } from './phone-photos';
import { phoneMark, setPhoneMark } from './phone-marks';

/**
 * Exporting the phone's edited photos into Photos (board 225), and sending
 * them to an album (board 224, To an album). Drawn on the phone, with no
 * internet: the edit is drawn on the original, upright, full size or 2048.
 */

export type ExportSize = 'full' | '2048';

export interface ExportOptions {
  size: ExportSize;
  /** Date, camera and lens from the original. */
  details: boolean;
  /** Where it was taken, from the original. Only with details. */
  place: boolean;
}

const TYPE_BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8 };
const TAG_GPS_IFD = 0x8825;
/** FFE1, the length, then "Exif\0\0": where the TIFF starts in a details segment. */
const TIFF_AT = 10;

/** The details without where the photo was taken: the GPS block emptied and its values zeroed. */
export function withoutPlace(details: Uint8Array): Uint8Array {
  const copy = details.slice();
  if (copy.length < TIFF_AT + 8) return copy;
  const view = new DataView(copy.buffer, copy.byteOffset + TIFF_AT, copy.length - TIFF_AT);
  const little = view.getUint16(0) === 0x4949;
  const inside = (at: number, bytes: number) => at >= 0 && at + bytes <= view.byteLength;
  const u16 = (at: number) => (inside(at, 2) ? view.getUint16(at, little) : 0);
  const u32 = (at: number) => (inside(at, 4) ? view.getUint32(at, little) : 0);
  const zero = (at: number, bytes: number) => {
    if (inside(at, bytes)) for (let i = 0; i < bytes; i++) view.setUint8(at + i, 0);
  };
  const ifd0 = u32(4);
  const count = u16(ifd0);
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (u16(entry) !== TAG_GPS_IFD) continue;
    const gps = u32(entry + 8);
    const fields = u16(gps);
    for (let j = 0; j < fields; j++) {
      const field = gps + 2 + j * 12;
      const size = (TYPE_BYTES[u16(field + 2)] ?? 1) * u32(field + 4);
      if (size > 4) zero(u32(field + 8), size);
      zero(field, 12);
    }
    if (inside(gps, 2)) view.setUint16(gps, 0, little);
  }
  return copy;
}

async function lensFor(recipe: Recipe, original: Uint8Array | null) {
  if (crsNumber(recipe.crs, 'LensProfileEnable') <= 0) return null;
  try {
    const [table, choices] = await Promise.all([loadLensTable(), photoEditsApi.lensChoices().catch(() => [])]);
    const own: CrsSettings = {};
    for (const name of ['LensProfileSetup', 'LensProfileName', 'LensProfileFocalLength'] as const) if (recipe.crs[name] !== undefined) own[name] = recipe.crs[name];
    return lookupLens(table, (original ? readCameraDetails(original) : null) ?? {}, own, choices).profile;
  } catch {
    // The lens table needs the internet once; without it the photo goes uncorrected.
    return null;
  }
}

/**
 * One phone photo with its edit drawn on, as a JPEG. Full size draws on the
 * whole original; 2048 on the editing copy.
 */
export async function drawPhonePhoto(
  assetId: string,
  { size, details, place }: ExportOptions,
  recipeOverride?: Recipe,
  onProgress?: (share: number) => void,
): Promise<Uint8Array> {
  const recipe = recipeOverride ?? normaliseRecipe(phoneMark(assetId)?.recipe ?? null);
  const original = details ? await phoneOriginalBytes(assetId) : null;
  const preview = decodePhoto(await phoneCopy(assetId));
  if (!preview) throw new Error('This phone could not read the photo.');
  const engine = new PhotoEngine();
  try {
    let source = preview;
    let full = { width: preview.width(), height: preview.height() };
    if (size === 'full') {
      const jpeg = await phoneJpeg(assetId, null, 0.98);
      const decoded = decodePhoto(jpeg.bytes);
      if (!decoded) throw new Error('This phone could not read the original.');
      source = decoded;
      full = { width: jpeg.width, height: jpeg.height };
    }
    engine.setSource(preview, full);
    // Subject, Sky, People and Object masks: what Virgo found, kept on this phone (phone-mattes.ts).
    const mattes: MatteSet = {};
    for (const model of mattesFor(recipe.masks.filter((mask) => !mask.off))) {
      const matte = await matteFor(phoneKey(assetId), model);
      if (matte) mattes[model] = matte;
    }
    engine.setMattes(mattes);
    engine.setLensProfile(await lensFor(recipe, original ?? (await phoneOriginalBytes(assetId))));
    const made = await engine.saveJpeg(source, recipe, 95, onProgress);
    let camera = original ? cameraDetails(original, made.width, made.height) : null;
    if (camera && !place) camera = withoutPlace(camera);
    return camera ? withCameraDetails(made.bytes, camera) : made.bytes;
  } finally {
    engine.dispose();
  }
}

function stemOf(filename: string): string {
  return filename.replace(/\.[^.]+$/, '') || 'photo';
}

/** Writes a JPEG to the cache, for Photos or an upload to read. */
async function written(jpeg: Uint8Array, name: string): Promise<string> {
  const folder = `${FileSystem.cacheDirectory}phone-export-${Date.now()}-${Math.random().toString(36).slice(2, 6)}/`;
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const target = `${folder}${name}`;
  new File(target).write(jpeg);
  return target;
}

export interface ExportResult {
  saved: number;
  /** The photos not saved, by id: what failed, and what a cancel left. */
  left: string[];
  /** Why any failed, a sentence each. */
  problems: string[];
}

/**
 * Saves a new edited copy of each photo into Photos; the originals stay as
 * they are. Answers which went and why any didn't, so asking again can be for
 * those alone. A cancel stops before the next photo is saved, so nothing
 * lands after Cancel is tapped.
 */
export async function exportPhonePhotos(
  photos: readonly { id: string; filename: string }[],
  options: ExportOptions,
  onProgress: (done: number, share: number) => void,
  signal?: AbortSignal,
): Promise<ExportResult> {
  const left = new Set(photos.map((photo) => photo.id));
  const problems: string[] = [];
  let cloud = 0;
  for (const [index, photo] of photos.entries()) {
    if (signal?.aborted) break;
    try {
      const jpeg = await drawPhonePhoto(photo.id, options, undefined, (share) => onProgress(index, share));
      if (signal?.aborted) break;
      const target = await written(jpeg, `${stemOf(photo.filename)}-edit.jpg`);
      await MediaLibrary.saveToLibraryAsync(target);
      await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
      left.delete(photo.id);
    } catch (error) {
      if (await inCloud(photo.id)) cloud++;
      else problems.push(`${photo.filename}: ${error instanceof Error ? error.message : 'it couldn’t be exported.'}`);
    }
    onProgress(index + 1, 0);
  }
  if (cloud > 0) {
    problems.unshift(cloud === 1 ? '1 photo is still in iCloud and couldn’t be fetched.' : `${cloud} photos are still in iCloud and couldn’t be fetched.`);
  }
  return { saved: photos.length - left.size, left: [...left], problems };
}

/**
 * The upload that sends a phone photo to an album: the edited JPEG, full size,
 * when it has an edit; the original itself when it hasn't.
 */
export async function phonePhotoUpload(photo: { id: string; filename: string }, album: Pick<Album, 'id' | 'name'>): Promise<NewUpload> {
  const recipe = normaliseRecipe(phoneMark(photo.id)?.recipe ?? null);
  let upload: NewUpload;
  if (isDefaultRecipe(recipe)) {
    const uri = await localUriOf(photo.id);
    upload = { uri, name: photo.filename, mimeType: contentTypeOf(photo.filename), sizeBytes: await phoneFileSize(uri), albumId: album.id };
  } else {
    const jpeg = await drawPhonePhoto(photo.id, { size: 'full', details: true, place: false });
    const name = `${stemOf(photo.filename)}-edit.jpg`;
    upload = { uri: await written(jpeg, name), name, mimeType: 'image/jpeg', sizeBytes: jpeg.length, albumId: album.id };
  }
  setPhoneMark(photo.id, { sentTo: album.name, sentAt: new Date().toISOString() });
  return upload;
}
