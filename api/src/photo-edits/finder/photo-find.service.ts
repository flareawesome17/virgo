/**
 * Finding a part of one photo for a phone: Subject, Sky, People or an
 * Object (boards 238–243), with MaskFinderService.
 *
 * An album photo's answer is kept in photo_edit_mattes, as a computer's is,
 * so it is found once and then opens on every device, offline too. A photo
 * that is only on the phone (the Photo editor tab) comes as a small copy;
 * what is found in it goes back to the phone and nothing is kept here.
 */
import { BadRequestException, Injectable, PayloadTooLargeException, UnprocessableEntityException } from '@nestjs/common';
import sharp, { type Metadata } from 'sharp';
import { displayKeyFor, MediaLinkService } from '../../storage/media-link.service';
import { StorageService } from '../../storage/storage.service';
import { PhotoEditsService, type MatteModel, type PhotoMatte } from '../photo-edits.service';
import { FINDER_MODELS, MIN_OBJECT_BOX, PERSON_AREAS, objectKey, type FinderModel } from './finder-models';
import { MaskFinderService } from './mask-finder.service';

/** A phone's copy of its own photo, at most. */
export const MAX_LOCAL_BYTES = 2 * 1024 * 1024;
/** A phone's copy's long edge, at most (it sends 1024). */
export const MAX_LOCAL_EDGE = 2048;
/** An original read when a photo has no display copy on this server, at most. */
const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;
/** Originals sharp reads as they are. */
const READABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/tiff', 'image/avif'];

/** A matte found in a phone's own photo: sent back, not kept. */
export interface LocalMatte {
  model: string;
  width: number;
  height: number;
  png: string;
}

export function checkFinderModel(model: unknown): FinderModel {
  if (typeof model === 'string' && (FINDER_MODELS as readonly string[]).includes(model)) return model as FinderModel;
  throw new BadRequestException('That is not something Virgo finds.');
}

/**
 * An object's box: left, top, right, bottom, fractions of the photograph, in
 * order and at least MIN_OBJECT_BOX a side. Kept exactly as sent, because the
 * phone names the matte from the same numbers.
 */
export function checkBox(box: unknown): [number, number, number, number] {
  if (
    !Array.isArray(box) ||
    box.length !== 4 ||
    !box.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)
  ) {
    throw new BadRequestException('Draw a box round the thing to find.');
  }
  const [left, top, right, bottom] = box as number[];
  if (right - left < MIN_OBJECT_BOX || bottom - top < MIN_OBJECT_BOX) {
    throw new BadRequestException('That box is too small. Draw it round the whole thing.');
  }
  return [left, top, right, bottom];
}

/** The mattes a model makes, by name. */
export function matteNames(model: FinderModel, box?: readonly number[]): string[] {
  if (model === 'people') return ['person', ...PERSON_AREAS];
  if (model === 'object') return [objectKey(box!)];
  return [model];
}

@Injectable()
export class PhotoFindService {
  constructor(
    private readonly edits: PhotoEditsService,
    private readonly media: MediaLinkService,
    private readonly storage: StorageService,
    private readonly finder: MaskFinderService,
  ) {}

  /** Whether phones may ask, and for what. */
  status(): { available: boolean; models: readonly FinderModel[] } {
    const available = this.finder.available();
    return { available, models: available ? FINDER_MODELS : [] };
  }

  /**
   * `model`'s mattes for an album photo the caller may edit: found now, or
   * as found before (by this server or a computer), which costs nothing.
   */
  async find(userId: string, key: string, model: unknown, box: unknown): Promise<PhotoMatte[]> {
    const which = checkFinderModel(model);
    const area = which === 'object' ? checkBox(box) : undefined;
    const photo = await this.edits.photoToFind(userId, key);
    const names = matteNames(which, area);
    const before = await Promise.all(names.map((name) => this.edits.matte(userId, key, name)));
    if (before.every((m): m is PhotoMatte => !!m)) return before;

    const bytes = await this.photoBytes(key, photo);
    const found = await this.finder.find(bytes, which, { box: area, study: key });
    const kept: PhotoMatte[] = [];
    for (const matte of found) {
      const name = matte.model as MatteModel;
      const madeAt = await this.edits.keepMatte(userId, key, name, matte.png, matte.width, matte.height);
      kept.push({ key, model: name, width: matte.width, height: matte.height, png: matte.png.toString('base64'), madeAt });
    }
    return kept;
  }

  /** `model`'s mattes for a photo that is only on the caller's phone: a small JPEG, PNG or WebP copy of it. */
  async findLocal(body: Buffer, model: unknown, box: unknown): Promise<LocalMatte[]> {
    const which = checkFinderModel(model);
    const area = which === 'object' ? checkBox(box) : undefined;
    if (!body.length) throw new BadRequestException('Send a copy of the photo.');
    if (body.length > MAX_LOCAL_BYTES) throw new PayloadTooLargeException('Send a smaller copy of the photo, 1024 pixels across.');
    let meta: Metadata;
    try {
      meta = await sharp(body, { failOn: 'none' }).metadata();
    } catch {
      throw new UnprocessableEntityException('Virgo couldn’t read that copy of the photo.');
    }
    if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '') || !meta.width || !meta.height) {
      throw new UnprocessableEntityException('Send the copy as a JPEG, PNG or WebP.');
    }
    if (Math.max(meta.width, meta.height) > MAX_LOCAL_EDGE || Math.min(meta.width, meta.height) < 32) {
      throw new UnprocessableEntityException('Send a copy 1024 pixels across.');
    }
    const found = await this.finder.find(body, which, { box: area });
    return found.map((m) => ({ model: m.model, width: m.width, height: m.height, png: m.png.toString('base64') }));
  }

  /**
   * The photo to look at: a display copy on this server's volume (2048 px
   * when there is one, upright and quick to read), else the original when
   * it is a kind sharp reads.
   */
  private async photoBytes(key: string, photo: { contentType: string; displayWidths: number[] }): Promise<Buffer> {
    const widths = [...new Set(photo.displayWidths)].filter((w) => Number.isInteger(w) && w > 0).sort((a, b) => a - b);
    const first = widths.find((w) => w >= 2048) ?? widths[widths.length - 1];
    const order = first === undefined ? [] : [first, ...widths.filter((w) => w !== first).reverse()];
    for (const width of order) {
      const copy = await this.media.readRendition(displayKeyFor(key, width));
      if (copy) return copy;
    }
    if (!READABLE.includes(photo.contentType)) {
      throw new UnprocessableEntityException('This photo is still being prepared. Try again in a minute.');
    }
    const { stream, size } = await this.storage.readStreamWithSize(key);
    if (size !== undefined && size > MAX_ORIGINAL_BYTES) {
      stream.destroy();
      throw new UnprocessableEntityException('This photo is still being prepared. Try again in a minute.');
    }
    const parts: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += part.length;
      if (total > MAX_ORIGINAL_BYTES) {
        stream.destroy();
        throw new UnprocessableEntityException('This photo is still being prepared. Try again in a minute.');
      }
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
}
