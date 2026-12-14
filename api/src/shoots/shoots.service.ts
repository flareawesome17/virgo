import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { StorageService } from '../storage/storage.service';

/**
 * From the computer (phone editor round 2, part 4; migration 136): shoots in
 * the desktop Library that are also edited on the phone. The computer makes
 * the share and uploads editing copies; the phone lists them, edits the
 * copies through /photo-edits, and changes picks and stars here; the computer
 * picks both up from `changes`.
 */

/** Photos one request may add or take away. */
export const MAX_ITEMS_PER_CALL = 500;
/** Shoots one person may share with the phone at once. */
export const MAX_SHARES = 50;
/** Copies whose found mattes one request may fetch: up to eight each, at most 72 KB a matte. */
export const MAX_MATTE_KEYS = 20;

export interface ShootShare {
  id: string;
  name: string;
  computer: string | null;
  photoCount: number;
  /** The computer finds subjects, skies and people for its copies (migration 137). */
  findMattes: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShootItem {
  localId: number;
  key: string;
  name: string;
  taken: string | null;
  width: number | null;
  height: number | null;
  flag: -1 | 0 | 1;
  rating: number;
  marksAt: string | null;
  /** When the copy's edit last changed; null for none. */
  editedAt: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  /** Mattes the computer found for this copy (subject, sky, person, areas of people). */
  mattes: string[];
  /** When the newest of them was made; null for none. */
  mattesAt: string | null;
}

/** A matte the computer found for a copy, for the phone to keep. */
export interface ShootMatte {
  key: string;
  model: string;
  width: number;
  height: number;
  png: string;
  madeAt: string;
}

export interface ShootItemInput {
  localId: number;
  key: string;
  name: string;
  taken?: string | null;
  width?: number | null;
  height?: number | null;
  flag?: number;
  rating?: number;
}

export interface ShootChanges {
  /** Every photo's edit time, so a reset on the phone (no edit) shows too. */
  edits: { localId: number; key: string; updatedAt: string | null; recipe?: Record<string, unknown> }[];
  /** Picks and stars the phone changed since `since`. */
  marks: { localId: number; flag: -1 | 0 | 1; rating: number; marksAt: string }[];
  /** The server's clock, for the next `since`. */
  now: string;
}

interface ShareRow {
  id: string;
  name: string;
  computer: string | null;
  photo_count: string;
  find_mattes: boolean;
  created_at: Date;
  updated_at: Date;
}

const share = (row: ShareRow): ShootShare => ({
  id: row.id,
  name: row.name,
  computer: row.computer,
  photoCount: Number(row.photo_count),
  findMattes: row.find_mattes === true,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const flagOf = (value: number | null | undefined): -1 | 0 | 1 => (value === 1 ? 1 : value === -1 ? -1 : 0);
const ratingOf = (value: number | null | undefined) => Math.max(0, Math.min(5, Math.round(Number(value) || 0)));

@Injectable()
export class ShootsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  async list(userId: string): Promise<ShootShare[]> {
    const rows = await this.db.query<ShareRow>(
      `select s.id, s.name, s.computer, s.find_mattes, s.created_at, s.updated_at,
              (select count(*) from shoot_share_items i where i.share_id = s.id)::text as photo_count
         from shoot_shares s
        where s.user_id = $1
        order by s.updated_at desc`,
      [userId],
    );
    return rows.map(share);
  }

  async create(userId: string, input: { name: string; computer?: string | null; findMattes?: boolean }): Promise<ShootShare> {
    const count = await this.db.queryOne<{ n: string }>('select count(*)::text as n from shoot_shares where user_id = $1', [userId]);
    if (Number(count?.n ?? 0) >= MAX_SHARES) {
      throw new BadRequestException(`You can edit up to ${MAX_SHARES} shoots on your phone at once. Stop one first.`);
    }
    const row = await this.db.queryOne<ShareRow>(
      `insert into shoot_shares (user_id, name, computer, find_mattes) values ($1, $2, $3, $4)
       returning id, name, computer, find_mattes, created_at, updated_at, '0' as photo_count`,
      [userId, clean(input.name, 200, 'name'), input.computer ? clean(input.computer, 100, 'computer') : null, input.findMattes === true],
    );
    return share(row!);
  }

  async update(userId: string, id: string, input: { name?: string; computer?: string | null; findMattes?: boolean }): Promise<ShootShare> {
    await this.own(userId, id);
    await this.db.query(
      `update shoot_shares
          set name = coalesce($3, name),
              computer = case when $4::boolean then $5 else computer end,
              find_mattes = coalesce($6, find_mattes),
              updated_at = now()
        where id = $1 and user_id = $2`,
      [
        id,
        userId,
        input.name === undefined ? null : clean(input.name, 200, 'name'),
        input.computer !== undefined,
        input.computer ? clean(input.computer, 100, 'computer') : null,
        typeof input.findMattes === 'boolean' ? input.findMattes : null,
      ],
    );
    return (await this.list(userId)).find((item) => item.id === id)!;
  }

  /** Stops sharing: the copies are deleted, and with them their edits on Virgo. */
  async remove(userId: string, id: string): Promise<{ deleted: number }> {
    await this.own(userId, id);
    const keys = (await this.db.query<{ key: string }>('select key from shoot_share_items where share_id = $1', [id])).map((row) => row.key);
    let deleted = 0;
    for (let i = 0; i < keys.length; i += MAX_ITEMS_PER_CALL) {
      deleted += (await this.storage.deleteMany(userId, keys.slice(i, i + MAX_ITEMS_PER_CALL))).deleted;
    }
    await this.db.query('delete from shoot_shares where id = $1 and user_id = $2', [id, userId]);
    return { deleted };
  }

  async items(userId: string, id: string): Promise<ShootItem[]> {
    await this.own(userId, id);
    const rows = await this.db.query<{
      local_id: string;
      key: string;
      name: string;
      taken: string | null;
      width: number | null;
      height: number | null;
      flag: number;
      rating: number;
      marks_at: Date | null;
      edited_at: Date | null;
      thumb_key: string | null;
      mattes: string[] | null;
      mattes_at: Date | null;
    }>(
      `select i.local_id::text, i.key, i.name, i.taken, i.width, i.height, i.flag, i.rating, i.marks_at,
              e.updated_at as edited_at, f.thumb_key, m.mattes, m.mattes_at
         from shoot_share_items i
         join user_files f on f.key = i.key
         left join photo_edits e on e.key = i.key
         left join lateral (
           select array_agg(pm.model order by pm.model) as mattes, max(pm.made_at) as mattes_at
             from photo_edit_mattes pm
            where pm.key = i.key and pm.model not like 'object-%'
         ) m on true
        where i.share_id = $1
        order by i.taken nulls last, i.name`,
      [id],
    );
    const [urls, thumbs] = await Promise.all([
      this.storage.mediaUrls(rows.map((row) => row.key)),
      this.storage.mediaUrls(rows.map((row) => row.thumb_key)),
    ]);
    return rows.map((row, i) => ({
      localId: Number(row.local_id),
      key: row.key,
      name: row.name,
      taken: row.taken,
      width: row.width,
      height: row.height,
      flag: flagOf(row.flag),
      rating: ratingOf(row.rating),
      marksAt: row.marks_at?.toISOString() ?? null,
      editedAt: row.edited_at?.toISOString() ?? null,
      url: urls[i],
      thumbnailUrl: thumbs[i] ?? urls[i],
      mattes: row.mattes ?? [],
      mattesAt: row.mattes_at?.toISOString() ?? null,
    }));
  }

  /**
   * The mattes the computer found for some of the shoot's copies, whole, for
   * the phone to keep beside them so Subject, Sky and People work offline.
   * Objects stay with the photo they were boxed on: the phone never boxes.
   */
  async mattes(userId: string, id: string, keys: readonly string[]): Promise<ShootMatte[]> {
    await this.own(userId, id);
    if (keys.length > MAX_MATTE_KEYS) throw new BadRequestException(`At most ${MAX_MATTE_KEYS} photos at a time.`);
    if (keys.length === 0) return [];
    const rows = await this.db.query<{ key: string; model: string; width: number; height: number; png: Buffer; made_at: Date }>(
      `select pm.key, pm.model, pm.width, pm.height, pm.png, pm.made_at
         from photo_edit_mattes pm
         join shoot_share_items i on i.key = pm.key and i.share_id = $1
        where pm.key = any($2::text[]) and pm.model not like 'object-%'
        order by pm.key, pm.model`,
      [id, [...new Set(keys)]],
    );
    return rows.map((row) => ({
      key: row.key,
      model: row.model,
      width: row.width,
      height: row.height,
      png: row.png.toString('base64'),
      madeAt: row.made_at.toISOString(),
    }));
  }

  /**
   * Adds photos, or replaces their copies (a RAW changed on the computer).
   * A replaced copy's file is deleted, and its edit with it: the computer
   * sends the edit again for the new copy.
   */
  async putItems(userId: string, id: string, input: ShootItemInput[]): Promise<{ saved: number; replaced: number }> {
    await this.own(userId, id);
    if (input.length > MAX_ITEMS_PER_CALL) throw new BadRequestException(`At most ${MAX_ITEMS_PER_CALL} photos at a time.`);
    if (input.length === 0) return { saved: 0, replaced: 0 };
    const prefix = `users/${userId}/shoots/`;
    for (const item of input) {
      if (!Number.isSafeInteger(item.localId) || item.localId <= 0) throw new BadRequestException('That is not a photo of this shoot.');
      if (typeof item.key !== 'string' || !item.key.startsWith(prefix) || item.key.includes('..')) {
        throw new BadRequestException('A shoot’s photos have to be its editing copies.');
      }
    }
    const keys = input.map((item) => item.key);
    const owned = await this.db.query<{ key: string }>('select key from user_files where key = any($1::text[]) and user_id = $2', [keys, userId]);
    if (owned.length !== new Set(keys).size) throw new BadRequestException('Some of those copies have not finished uploading.');

    const before = await this.db.query<{ local_id: string; key: string }>(
      'select local_id::text, key from shoot_share_items where share_id = $1 and local_id = any($2::bigint[])',
      [id, input.map((item) => item.localId)],
    );
    const oldKey = new Map(before.map((row) => [Number(row.local_id), row.key]));

    await this.db.transaction(async (client) => {
      for (const item of input) {
        await client.query(
          `insert into shoot_share_items (share_id, local_id, key, name, taken, width, height, flag, rating)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           on conflict (share_id, local_id) do update
             set key = excluded.key, name = excluded.name, taken = excluded.taken,
                 width = excluded.width, height = excluded.height,
                 flag = excluded.flag, rating = excluded.rating`,
          [
            id,
            item.localId,
            item.key,
            clean(item.name, 255, 'name'),
            item.taken ? String(item.taken).slice(0, 40) : null,
            positive(item.width),
            positive(item.height),
            flagOf(item.flag),
            ratingOf(item.rating),
          ],
        );
      }
      await client.query('update shoot_shares set updated_at = now() where id = $1', [id]);
    });

    const stale = input.map((item) => oldKey.get(item.localId)).filter((key, i): key is string => !!key && key !== input[i].key);
    if (stale.length) await this.storage.deleteMany(userId, stale);
    return { saved: input.length, replaced: stale.length };
  }

  /** Takes photos off the phone: their copies, and the copies' edits, are deleted. */
  async removeItems(userId: string, id: string, localIds: number[]): Promise<{ removed: number }> {
    await this.own(userId, id);
    if (localIds.length > MAX_ITEMS_PER_CALL) throw new BadRequestException(`At most ${MAX_ITEMS_PER_CALL} photos at a time.`);
    if (localIds.length === 0) return { removed: 0 };
    const keys = (
      await this.db.query<{ key: string }>('select key from shoot_share_items where share_id = $1 and local_id = any($2::bigint[])', [id, localIds])
    ).map((row) => row.key);
    if (keys.length) await this.storage.deleteMany(userId, keys);
    // A copy the bucket held on to keeps its file; the photo still leaves the shoot.
    await this.db.query('delete from shoot_share_items where share_id = $1 and local_id = any($2::bigint[])', [id, localIds]);
    await this.db.query('update shoot_shares set updated_at = now() where id = $1', [id]);
    return { removed: keys.length };
  }

  /** The phone picks, rejects or stars a photo. */
  async setMarks(userId: string, id: string, localId: number, marks: { flag?: number; rating?: number }) {
    await this.own(userId, id);
    const row = await this.db.queryOne<{ flag: number; rating: number; marks_at: Date }>(
      `update shoot_share_items
          set flag = coalesce($3, flag), rating = coalesce($4, rating), marks_at = now()
        where share_id = $1 and local_id = $2
        returning flag, rating, marks_at`,
      [id, localId, marks.flag === undefined ? null : flagOf(marks.flag), marks.rating === undefined ? null : ratingOf(marks.rating)],
    );
    if (!row) throw new NotFoundException('That photo is not in this shoot any more.');
    return { localId, flag: flagOf(row.flag), rating: ratingOf(row.rating), marksAt: row.marks_at.toISOString() };
  }

  /**
   * What changed for the computer to pick up: every photo's edit time (with
   * the recipe when it changed after `since`), and the phone's marks since.
   */
  async changes(userId: string, id: string, since: string | null): Promise<ShootChanges> {
    await this.own(userId, id);
    const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since) : null;
    const now = await this.db.queryOne<{ now: Date }>('select now() as now');
    const edits = await this.db.query<{ local_id: string; key: string; updated_at: Date | null; recipe: Record<string, unknown> | null }>(
      `select i.local_id::text, i.key, e.updated_at,
              case when e.updated_at is not null and ($2::timestamptz is null or e.updated_at > $2) then e.recipe end as recipe
         from shoot_share_items i
         left join photo_edits e on e.key = i.key
        where i.share_id = $1`,
      [id, from],
    );
    const marks = await this.db.query<{ local_id: string; flag: number; rating: number; marks_at: Date }>(
      `select local_id::text, flag, rating, marks_at from shoot_share_items
        where share_id = $1 and marks_at is not null and ($2::timestamptz is null or marks_at > $2)`,
      [id, from],
    );
    return {
      edits: edits.map((row) => ({
        localId: Number(row.local_id),
        key: row.key,
        updatedAt: row.updated_at?.toISOString() ?? null,
        ...(row.recipe ? { recipe: row.recipe } : {}),
      })),
      marks: marks.map((row) => ({ localId: Number(row.local_id), flag: flagOf(row.flag), rating: ratingOf(row.rating), marksAt: row.marks_at.toISOString() })),
      now: (now?.now ?? new Date()).toISOString(),
    };
  }

  private async own(userId: string, id: string): Promise<void> {
    const row = await this.db.queryOne<{ id: string }>('select id from shoot_shares where id = $1 and user_id = $2', [id, userId]);
    if (!row) throw new NotFoundException('That shoot is not on your phone any more.');
  }
}

function clean(value: unknown, max: number, what: string): string {
  if (typeof value !== 'string') throw new BadRequestException(`That is not a ${what}.`);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text) throw new BadRequestException(`The ${what} can’t be empty.`);
  return text.slice(0, max);
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 100_000 ? n : null;
}
