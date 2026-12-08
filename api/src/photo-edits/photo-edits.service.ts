import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { DatabaseService } from '../database/database.service';
import { QuotaService, accessAllows, type MediaAccess, type ResolvedAccess } from '../quota/quota.service';
import { StorageService } from '../storage/storage.service';

/** The most a recipe may weigh as JSON. Sliders alone are under 2 KB; brush masks fill the rest. */
export const MAX_RECIPE_BYTES = 65_536;
/** Photos one lookup may ask about: an album's filmstrip, a page at a time. */
export const MAX_LOOKUP_KEYS = 500;
/** Photos one paste may change. */
export const MAX_PASTE = 200;
/** Versions one photo may keep. */
export const MAX_VERSIONS = 50;
/** The longest a version's name may be. */
export const MAX_VERSION_NAME = 80;

export interface PhotoEdit {
  key: string;
  recipe: Record<string, unknown> | null;
  updatedAt: string | null;
}

/** A named snapshot of a photo's edit. */
export interface PhotoEditVersion {
  id: string;
  key: string;
  name: string;
  recipe: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface VersionRow {
  id: string;
  key: string;
  name: string;
  recipe: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

const VERSION_COLUMNS = 'id, key, name, recipe, created_at, updated_at';

function versionOf(row: VersionRow): PhotoEditVersion {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    recipe: row.recipe,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

interface FileRow {
  content_type: string | null;
  size_bytes: string;
}

interface ListedRow {
  key: string;
  user_id: string;
  album_id: string | null;
  content_type: string | null;
  recipe: Record<string, unknown> | null;
  updated_at: Date | null;
}

export interface PasteItem {
  key: string;
  /** Null puts the photo back as it came. */
  recipe: unknown;
}

export interface PasteResult {
  saved: PhotoEdit[];
  /** Photos left as they were, and why: gone, not a photo, or not the caller's to edit. */
  refused: { key: string; message: string }[];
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

  /**
   * The edits of many photos at once, for the filmstrip's marks and for
   * pasting onto photos that are not open. Photos the caller may not read are
   * left out rather than failing the rest.
   */
  async lookup(userId: string, keys: readonly string[]): Promise<PhotoEdit[]> {
    const unique = [...new Set(keys)];
    if (unique.length > MAX_LOOKUP_KEYS) {
      throw new BadRequestException(`Ask about up to ${MAX_LOOKUP_KEYS} photos at a time.`);
    }
    if (unique.length === 0) return [];
    const rows = await this.listed(unique);
    const access = this.accessCache(userId);
    const edits: PhotoEdit[] = [];
    for (const row of rows) {
      if (!row.content_type?.startsWith('image/')) continue;
      if (!accessAllows(await access(row), 'download')) continue;
      edits.push({
        key: row.key,
        recipe: row.recipe,
        updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
      });
    }
    return edits;
  }

  /**
   * Saves a recipe onto each of many photos: "Paste to 6". Each photo is
   * checked on its own, and one the caller may not edit is reported, not
   * fatal, so a mixed pick still pastes onto the photos that can take it.
   */
  async saveMany(userId: string, items: readonly PasteItem[]): Promise<PasteResult> {
    if (items.length > MAX_PASTE) {
      throw new BadRequestException(`Paste onto up to ${MAX_PASTE} photos at a time.`);
    }
    const wanted = new Map<string, Record<string, unknown> | null>();
    for (const item of items) {
      if (typeof item.key !== 'string' || !item.key || item.key.includes('..') || item.key.startsWith('/')) {
        throw new BadRequestException('That is not a file key.');
      }
      wanted.set(item.key, item.recipe === null ? null : checkRecipe(item.recipe));
    }
    const result: PasteResult = { saved: [], refused: [] };
    if (wanted.size === 0) return result;
    const rows = new Map((await this.listed([...wanted.keys()])).map((row) => [row.key, row]));
    const access = this.accessCache(userId);
    for (const [key, recipe] of wanted) {
      const row = rows.get(key);
      if (!row) {
        result.refused.push({ key, message: 'That photo is not in your library.' });
      } else if (!row.content_type?.startsWith('image/')) {
        result.refused.push({ key, message: 'Only photos can be edited.' });
      } else if (!accessAllows(await access(row), 'manage')) {
        result.refused.push({ key, message: 'Only the album’s owner and people who manage it can edit its photos.' });
      } else if (recipe === null) {
        await this.db.query('delete from photo_edits where key = $1', [key]);
        result.saved.push({ key, recipe: null, updatedAt: null });
      } else {
        const saved = await this.db.queryOne<{ updated_at: Date }>(
          `insert into photo_edits (key, recipe, updated_by, updated_at)
           values ($1, $2::jsonb, $3, now())
           on conflict (key) do update
             set recipe = excluded.recipe,
                 updated_by = excluded.updated_by,
                 updated_at = excluded.updated_at
           returning updated_at`,
          [key, JSON.stringify(recipe), userId],
        );
        result.saved.push({ key, recipe, updatedAt: saved ? saved.updated_at.toISOString() : null });
      }
    }
    return result;
  }

  /** Back to the photo as it came. Nothing to remove is not an error. */
  async reset(userId: string, key: string): Promise<void> {
    await this.assertPhoto(userId, key, 'manage');
    await this.db.query('delete from photo_edits where key = $1', [key]);
  }

  /** A photo's saved versions, oldest first. */
  async versions(userId: string, key: string): Promise<PhotoEditVersion[]> {
    await this.assertPhoto(userId, key, 'download');
    const rows = await this.db.query<VersionRow>(
      `select ${VERSION_COLUMNS} from photo_edit_versions where key = $1 order by created_at, id`,
      [key],
    );
    return rows.map(versionOf);
  }

  /** Keeps a recipe under a name: "Save this as a version". */
  async addVersion(userId: string, key: string, name: unknown, recipe: unknown): Promise<PhotoEditVersion> {
    const cleanName = checkVersionName(name);
    const checked = checkRecipe(recipe);
    await this.assertPhoto(userId, key, 'manage');
    // The count and the insert in one statement, so two quick saves cannot pass 50 together.
    const row = await this.db.queryOne<VersionRow>(
      `insert into photo_edit_versions (key, name, recipe, created_by)
       select $1, $2, $3::jsonb, $4
        where (select count(*) from photo_edit_versions where key = $1) < $5
       returning ${VERSION_COLUMNS}`,
      [key, cleanName, JSON.stringify(checked), userId, MAX_VERSIONS],
    );
    if (!row) {
      throw new BadRequestException(`A photo can keep up to ${MAX_VERSIONS} versions. Delete one to save another.`);
    }
    return versionOf(row);
  }

  /** Renames a version, or replaces its recipe with the current edit. */
  async updateVersion(
    userId: string,
    id: string,
    changes: { name?: unknown; recipe?: unknown },
  ): Promise<PhotoEditVersion> {
    const name = changes.name === undefined ? null : checkVersionName(changes.name);
    const recipe = changes.recipe === undefined ? null : checkRecipe(changes.recipe);
    if (name === null && recipe === null) throw new BadRequestException('Nothing to change.');
    await this.assertVersion(userId, id);
    const row = await this.db.queryOne<VersionRow>(
      `update photo_edit_versions
          set name = coalesce($2, name),
              recipe = coalesce($3::jsonb, recipe),
              updated_at = now()
        where id = $1
       returning ${VERSION_COLUMNS}`,
      [id, name, recipe === null ? null : JSON.stringify(recipe)],
    );
    if (!row) throw new NotFoundException('That version is gone.');
    return versionOf(row);
  }

  async deleteVersion(userId: string, id: string): Promise<void> {
    await this.assertVersion(userId, id);
    await this.db.query('delete from photo_edit_versions where id = $1', [id]);
  }

  /** A version whose photo the caller may change. */
  private async assertVersion(userId: string, id: string): Promise<void> {
    const version = await this.db.queryOne<{ key: string }>('select key from photo_edit_versions where id = $1', [id]);
    if (!version) throw new NotFoundException('That version is gone.');
    await this.assertPhoto(userId, version.key, 'manage');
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

  private listed(keys: readonly string[]): Promise<ListedRow[]> {
    return this.db.query<ListedRow>(
      `select f.key, f.user_id, f.album_id, f.content_type, e.recipe, e.updated_at
         from user_files f
         left join photo_edits e on e.key = f.key
        where f.key = any($1::text[])`,
      [keys],
    );
  }

  /**
   * What the caller may do with each listed file, asking about each album
   * once: a filmstrip's 500 photos are usually one album, so one query.
   */
  private accessCache(userId: string): (row: Pick<ListedRow, 'user_id' | 'album_id'>) => Promise<ResolvedAccess> {
    const albums = new Map<string, Promise<ResolvedAccess>>();
    return (row) => {
      if (row.user_id === userId) return Promise.resolve('owner');
      if (!row.album_id) return Promise.resolve(null);
      let access = albums.get(row.album_id);
      if (!access) {
        access = this.quota.accessForAlbum(userId, row.album_id);
        albums.set(row.album_id, access);
      }
      return access;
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

/** A version's name, trimmed: 1 to 80 characters. */
export function checkVersionName(name: unknown): string {
  const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  if (!clean) throw new BadRequestException('Give the version a name.');
  if ([...clean].length > MAX_VERSION_NAME) {
    throw new BadRequestException(`Keep a version's name to ${MAX_VERSION_NAME} characters.`);
  }
  return clean;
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
