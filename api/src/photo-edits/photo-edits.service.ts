import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { DatabaseService } from '../database/database.service';
import { QuotaService, accessAllows, type MediaAccess } from '../quota/quota.service';
import { StorageService } from '../storage/storage.service';

/** The most a recipe may weigh as JSON. A full one today is under 2 KB. */
export const MAX_RECIPE_BYTES = 16_384;

export interface PhotoEdit {
  key: string;
  recipe: Record<string, unknown> | null;
  updatedAt: string | null;
}

interface FileRow {
  content_type: string | null;
  size_bytes: string;
}

/**
 * The edit a photo carries, and the photo's bytes for the editor to draw.
 *
 * Who may do what follows the file's album, as every other file route does:
 * reading an edit and the original needs `download` (the editor works on the
 * original, which a view-only client may not have), and changing it needs
 * `manage` — the owner and the album's Manage members, the people who may
 * also delete the photo.
 */
@Injectable()
export class PhotoEditsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly quota: QuotaService,
    private readonly storage: StorageService,
  ) {}

  async get(userId: string, key: string): Promise<PhotoEdit> {
    await this.assertPhoto(userId, key, 'download');
    const row = await this.db.queryOne<{ recipe: Record<string, unknown>; updated_at: Date }>(
      'select recipe, updated_at from photo_edits where key = $1',
      [key],
    );
    return {
      key,
      recipe: row?.recipe ?? null,
      updatedAt: row ? row.updated_at.toISOString() : null,
    };
  }

  async save(userId: string, key: string, recipe: unknown): Promise<PhotoEdit> {
    const checked = checkRecipe(recipe);
    await this.assertPhoto(userId, key, 'manage');
    const row = await this.db.queryOne<{ updated_at: Date }>(
      `insert into photo_edits (key, recipe, updated_by, updated_at)
       values ($1, $2::jsonb, $3, now())
       on conflict (key) do update
         set recipe = excluded.recipe,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at
       returning updated_at`,
      [key, JSON.stringify(checked), userId],
    );
    return { key, recipe: checked, updatedAt: row ? row.updated_at.toISOString() : null };
  }

  /** Back to the photo as it came. Nothing to remove is not an error. */
  async reset(userId: string, key: string): Promise<void> {
    await this.assertPhoto(userId, key, 'manage');
    await this.db.query('delete from photo_edits where key = $1', [key]);
  }

  /**
   * The original's bytes, for an editor that cannot read the storage link
   * itself.
   *
   * The apps read the signed link straight from storage first; a page the
   * bucket's CORS rules do not cover cannot read pixels from it, and comes
   * here instead. Through this server costs its bandwidth, so it is the
   * fallback, not the way.
   */
  async source(
    userId: string,
    key: string,
  ): Promise<{ stream: Readable; contentType: string; size?: number }> {
    const file = await this.assertPhoto(userId, key, 'download');
    const { stream, size } = await this.storage.readStreamWithSize(key);
    return {
      stream,
      contentType: file.content_type ?? 'application/octet-stream',
      size: size ?? (Number(file.size_bytes) || undefined),
    };
  }

  /**
   * A photograph this caller may act on at `required`, or a refusal.
   *
   * Only a recorded file: an unknown key is answered by its prefix alone in
   * QuotaService, which is right for an upload in flight and wrong here —
   * there is nothing to edit until the upload is confirmed.
   */
  private async assertPhoto(
    userId: string,
    key: string,
    required: MediaAccess,
  ): Promise<FileRow> {
    if (!key || key.includes('..') || key.startsWith('/')) {
      throw new BadRequestException('That is not a file key.');
    }
    const file = await this.db.queryOne<FileRow>(
      'select content_type, size_bytes from user_files where key = $1',
      [key],
    );
    if (!file) throw new NotFoundException('That photo is not in your library.');
    const access = await this.quota.accessForKey(userId, key);
    if (!accessAllows(access, required)) {
      throw new ForbiddenException(
        required === 'manage'
          ? 'Only the album’s owner and people who manage it can edit its photos.'
          : 'You do not have access to that photo.',
      );
    }
    if (!file.content_type?.startsWith('image/')) {
      throw new BadRequestException('Only photos can be edited.');
    }
    return file;
  }
}

/**
 * A recipe as stored: a plain object, versioned, of a sane size.
 *
 * The shape belongs to the apps — the server never reads a setting — so
 * this checks only what keeps the column healthy.
 */
export function checkRecipe(recipe: unknown): Record<string, unknown> {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
    throw new BadRequestException('An edit has to be an object.');
  }
  const object = recipe as Record<string, unknown>;
  if (typeof object.v !== 'number' || !Number.isInteger(object.v) || object.v < 1) {
    throw new BadRequestException('An edit has to say which version it is.');
  }
  if (Buffer.byteLength(JSON.stringify(object), 'utf8') > MAX_RECIPE_BYTES) {
    throw new BadRequestException('That edit is too large to save.');
  }
  return object;
}
