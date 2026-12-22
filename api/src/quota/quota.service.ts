import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SORT_AT_SQL } from '../storage/capture-time';
import { LIVE_ALBUM, NOT_IN_TRASH } from '../workspaces/live-workspace';

/** A thumbnail's or poster's key (thumbKeyFor, posterKeyFor). */
const RENDITION_NAME = /-(thumb|poster)\.webp$/;
import { limitsFor, toJsonLimit, type PlanLimits } from './quota.config';

export interface StoredFile {
  key: string;
  size_bytes: string;
  content_type: string | null;
  scope: string | null;
  album_id: string | null;
  created_at: Date;
  original_name: string | null;
  thumb_key: string | null;
  poster_key: string | null;
  /** A path on the media volume, not a B2 object. See MediaLinkService. */
  proxy_key: string | null;
  display_widths: number[] | null;
  hls_prefix: string | null;
  /** A ~300 byte `data:image/webp;base64,…` preview. See blur.ts. */
  blur_data_url: string | null;
  width_px: number | null;
  height_px: number | null;
  duration_ms: string | null;
  media_title: string | null;
  media_artist: string | null;
  processing_status: 'pending' | 'ready' | 'failed' | 'not_required';
  /** The camera's wall clock, `2026-03-14T16:42:05`, or null when unknown. */
  taken_at: string | null;
  /** What the row sorted by, to microseconds, for the next page's cursor. */
  sort_at: string;
  section_id: string | null;
  /** The client picked this one through the album's delivery link. */
  picked: boolean;
  /** Times it was saved over in the editor (migration 134); 0 before that column. */
  revision?: number;
}

export type StoredMediaKind = 'image' | 'video' | 'audio' | 'other';

/**
 * Which end of an album a listing starts from, by when things were taken.
 *
 * Newest first is the working view — what just came off the card is on top.
 * Oldest first is the story, and what a delivered album reads as.
 */
export type FileOrder = 'newest' | 'oldest';

/**
 * Columns every media listing selects, beyond the file's own.
 *
 * Both are printed by Postgres rather than returned as timestamps: node-pg
 * would turn them into Dates in the server's zone and at millisecond
 * precision, and the first shifts a wall clock that has no zone while the
 * second makes a cursor skip rows confirmed within the same millisecond.
 */
export const TAKEN_AT_TEXT_SQL = `to_char(taken_at, 'YYYY-MM-DD"T"HH24:MI:SS')`;
export const SORT_AT_TEXT_SQL = `to_char(${SORT_AT_SQL}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/** `order by` and the cursor comparison for one direction. */
export function fileOrderSql(order: FileOrder): { direction: string; after: string } {
  return order === 'oldest'
    ? { direction: 'asc', after: '>' }
    : { direction: 'desc', after: '<' };
}

export interface StoredFilePage {
  rows: StoredFile[];
  total: number;
  nextCursor: string | null;
  counts: Record<StoredMediaKind, number>;
}

/** GET /me/first-steps: each step's name once done, else null. */
export interface FirstSteps {
  workspace: string | null;
  album: { id: string; name: string } | null;
  clientLink: string | null;
}

export interface UsageSummary {
  plan: string;
  storage: { usedBytes: number; limitBytes: number | null; fileCount: number };
  workspaces: { used: number; limit: number | null };
  /** `limit` is per workspace; `used` is the total across all of them. */
  albums: { used: number; limit: number | null };
  /**
   * How much of each limit above came from claimed promos rather than the plan.
   *
   * Reported rather than left for a client to derive: the alternative is every
   * screen fetching the plan catalogue and subtracting, and the storage screen
   * doing that arithmetic wrong is how "20 GB on the free plan" ended up on
   * screen for a plan that gives 15.
   *
   * All zeroes for an account that has claimed nothing, which is most of them.
   */
  bonus: { storageBytes: number; workspaces: number; albumsPerWorkspace: number };
}

/** What a collaborator may do with the media in an album they were granted. */
export type MediaAccess = 'view' | 'download' | 'upload' | 'manage';

/** Ordered, so a check is "at least this much" rather than an exact match. */
export const MEDIA_ACCESS_RANK: Record<MediaAccess, number> = {
  view: 0,
  download: 1,
  upload: 2,
  manage: 3,
};

/** 'owner' outranks every grant: it is the person whose album it is. */
export type ResolvedAccess = MediaAccess | 'owner' | null;

export function accessAllows(access: ResolvedAccess, required: MediaAccess): boolean {
  if (access === 'owner') return true;
  if (!access) return false;
  return MEDIA_ACCESS_RANK[access] >= MEDIA_ACCESS_RANK[required];
}

/**
 * Plan limit accounting and enforcement.
 *
 * Enforcement lives on the server because the client cannot be trusted with
 * it — hiding a "New workspace" button is presentation, not a limit.
 */
@Injectable()
export class QuotaService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * What this user may do with one album's media.
   *
   * Their own album is 'owner'. Otherwise it is the grant from an accepted
   * invitation, or null. Both halves matter: a grant without an accepted
   * invitation is somebody who never agreed to be there, and an accepted
   * invitation without a grant is a workspace member who was not given this
   * particular album.
   */
  async accessForAlbum(userId: string, albumId: string): Promise<ResolvedAccess> {
    const row = await this.db.queryOne<{
      owner: boolean;
      media_access: MediaAccess | null;
    }>(
      `select (a.user_id = $1) as owner, ca.media_access
         from albums a
         -- In Recently deleted, an album is nobody's, owner included, until
         -- it, or its workspace, is restored.
         join workspaces w on w.id = a.workspace_id and w.deleted_at is null
         left join collaborators c
           on c.workspace_id = a.workspace_id
          and c.collaborator_user_id = $1
          and c.status = 'accepted'
         left join collaborator_albums ca
           on ca.collaborator_id = c.id
          and ca.album_id = a.id
        where a.id = $2
          and a.deleted_at is null
        limit 1`,
      [userId, albumId],
    );
    if (!row) return null;
    if (row.owner) return 'owner';
    return row.media_access ?? null;
  }

  /**
   * What this user may do with one stored object.
   *
   * Resolved through the file's album rather than its key prefix. The prefix
   * says who uploaded it, which stopped being the same question as who may
   * read it the moment albums could be shared. Files with no album — avatars,
   * anything not yet filed — fall back to the uploader.
   */
  async accessForKey(userId: string, key: string): Promise<ResolvedAccess> {
    const row = await this.db.queryOne<{
      user_id: string;
      album_id: string | null;
    }>('select user_id, album_id from user_files where key = $1', [key]);
    if (row) return this.accessForRow(userId, row);

    // A thumbnail or poster has no row of its own, and sits under the
    // uploader's prefix — a collaborator's, for their uploads into someone
    // else's album. Answered by the file it belongs to, so a collaborator who
    // was removed cannot delete them. Only these names: an upload key is a
    // UUID with its own extension, never one of them.
    if (RENDITION_NAME.test(key)) {
      const parent = await this.db.queryOne<{ user_id: string; album_id: string | null }>(
        `select user_id, album_id from user_files
          where thumb_key = $1 or poster_key = $1
          limit 1`,
        [key],
      );
      if (parent) return this.accessForRow(userId, parent);
    }

    // Unknown key: nothing to authorise against, so fall back to the prefix.
    // An upload in flight has no row yet, and its key was minted for this
    // caller, so this is the only case where the prefix is the whole answer.
    return key.startsWith(`users/${userId}/`) ? 'owner' : null;
  }

  private async accessForRow(
    userId: string,
    row: { user_id: string; album_id: string | null },
  ): Promise<ResolvedAccess> {
    if (row.user_id === userId) return 'owner';
    if (!row.album_id) return null;
    return this.accessForAlbum(userId, row.album_id);
  }

  /**
   * Who the storage for an album is billed to, and whose library it joins.
   *
   * A collaborator uploading into someone else's album must not spend their
   * own plan's storage on it, and the album owner must be able to see what
   * landed in their album. Both follow from attributing the row to the owner.
   */
  async albumOwner(albumId: string): Promise<string | null> {
    const row = await this.db.queryOne<{ user_id: string }>(
      'select user_id from albums where id = $1',
      [albumId],
    );
    return row?.user_id ?? null;
  }

  private async planFor(userId: string): Promise<string> {
    const row = await this.db.queryOne<{ plan: string }>(
      'select plan from users where id = $1',
      [userId],
    );
    return row?.plan ?? 'free';
  }

  /**
   * What this account has been given on top of its plan.
   *
   * Summed from claimed grants rather than kept in a counter column on users.
   * A counter is one bad write away from being wrong with nothing to
   * reconcile against; this can always be explained — every byte traces to a
   * promo somebody claimed on a date.
   *
   * Unclaimed grants are worth nothing, and an expired one stops counting
   * even if it was claimed late: `claimed_at` is only ever set while the
   * grant is live, so the expiry check here is belt and braces.
   */
  private async bonusFor(userId: string): Promise<PlanLimits> {
    const row = await this.db.queryOne<{
      storage_bytes: string;
      extra_workspaces: string;
      extra_albums: string;
    }>(
      `select coalesce(sum(p.storage_bytes), 0)::text              as storage_bytes,
              coalesce(sum(p.extra_workspaces), 0)::text           as extra_workspaces,
              coalesce(sum(p.extra_albums_per_workspace), 0)::text as extra_albums
         from promo_grants g
         join promos p on p.id = g.promo_id
        where g.user_id = $1
          and g.claimed_at is not null`,
      [userId],
    );
    return {
      storageBytes: Number(row?.storage_bytes ?? 0),
      workspaces: Number(row?.extra_workspaces ?? 0),
      albumsPerWorkspace: Number(row?.extra_albums ?? 0),
      // No promo grants downloads; see DownloadAllowanceService.usage.
      downloadBytesPerMonth: 0,
    };
  }

  /**
   * The plan, plus anything claimed on top of it.
   *
   * Every quota check in the app goes through here, so a claimed promo takes
   * effect everywhere at once — uploads, workspace creation, album creation —
   * without each call site learning about promos.
   */
  async limits(userId: string): Promise<PlanLimits> {
    const [plan, bonus] = await Promise.all([
      this.planFor(userId).then(limitsFor),
      this.bonusFor(userId),
    ]);
    return {
      storageBytes: plan.storageBytes + bonus.storageBytes,
      workspaces: plan.workspaces + bonus.workspaces,
      albumsPerWorkspace: plan.albumsPerWorkspace + bonus.albumsPerWorkspace,
      downloadBytesPerMonth: plan.downloadBytesPerMonth + bonus.downloadBytesPerMonth,
    };
  }

  /**
   * Bytes stored, summed from the recorded file rows, leaving out what is in
   * Recently deleted (NOT_IN_TRASH): deleting an album or a workspace is how
   * someone at their limit makes room, so the room is there at once.
   */
  async storageUsed(userId: string): Promise<number> {
    // Plus photos and files sent in chats (migration 114), counted from the
    // moment their upload is signed so a burst of tickets cannot spend room
    // the account does not have.
    const row = await this.db.queryOne<{ total: string }>(
      `select (coalesce((select sum(f.size_bytes) from user_files f
                          where f.user_id = $1 and ${NOT_IN_TRASH('f')}), 0)
               + coalesce((select sum(a.size_bytes) from message_attachments a
                            where a.user_id = $1), 0))::text as total`,
      [userId],
    );
    return Number(row?.total ?? 0);
  }

  /**
   * What counts toward the plan. Nothing in Recently deleted does: deleting is
   * how someone at their limit makes room, and the room has to be there
   * straight away, not in 30 days. Restoring asks the same question as
   * creating (assertCanCreateWorkspace).
   */
  private async countRows(table: 'workspaces' | 'albums', userId: string) {
    const row = await this.db.queryOne<{ count: string }>(
      table === 'workspaces'
        ? 'select count(*)::text as count from workspaces where user_id = $1 and deleted_at is null'
        : `select count(*)::text as count from albums a
            where a.user_id = $1 and ${LIVE_ALBUM('a')}`,
      [userId],
    );
    return Number(row?.count ?? 0);
  }

  /**
   * The Home screen's "Get started" card (board 268): the first workspace, the
   * newest album and the album of the first client link, by name, or null for
   * a step not done yet. Live ones only for the first two, so emptying
   * Recently deleted does not tick them; any link ever made for the third,
   * turned off or not: they sent one. The album's id is where "Send the link"
   * goes.
   */
  async firstSteps(userId: string): Promise<FirstSteps> {
    const row = await this.db.queryOne<{
      workspace: string | null;
      album_id: string | null;
      album: string | null;
      client_link: string | null;
    }>(
      `select (select w.name from workspaces w
                where w.user_id = $1 and w.deleted_at is null
                order by w.created_at limit 1) as workspace,
              newest.id as album_id,
              newest.name as album,
              (select la.name from album_share_links l
                 join albums la on la.id = l.album_id
                where l.user_id = $1
                order by l.created_at limit 1) as client_link
         from (select 1) one
         left join lateral (
           select a.id, a.name from albums a
            where a.user_id = $1 and ${LIVE_ALBUM('a')}
            order by a.created_at desc limit 1
         ) newest on true`,
      [userId],
    );
    return {
      workspace: row?.workspace ?? null,
      album: row?.album_id ? { id: row.album_id, name: row.album ?? '' } : null,
      clientLink: row?.client_link ?? null,
    };
  }

  async summary(userId: string): Promise<UsageSummary> {
    const plan = await this.planFor(userId);
    // this.limits, not limitsFor(plan): the storage screen has to show what
    // the account actually gets, or claiming a promo would raise the real
    // ceiling while the number on screen kept quoting the plan.
    const limits = await this.limits(userId);
    const bonus = await this.bonusFor(userId);

    const [usedBytes, fileCount, workspaces, albums] = await Promise.all([
      this.storageUsed(userId),
      this.db
        .queryOne<{ count: string }>(
          `select count(*)::text as count from user_files f
            where f.user_id = $1 and ${NOT_IN_TRASH('f')}`,
          [userId],
        )
        .then((r) => Number(r?.count ?? 0)),
      this.countRows('workspaces', userId),
      this.countRows('albums', userId),
    ]);

    return {
      plan,
      storage: {
        usedBytes,
        limitBytes: toJsonLimit(limits.storageBytes),
        fileCount,
      },
      workspaces: { used: workspaces, limit: toJsonLimit(limits.workspaces) },
      albums: { used: albums, limit: toJsonLimit(limits.albumsPerWorkspace) },
      bonus: {
        storageBytes: bonus.storageBytes,
        workspaces: bonus.workspaces,
        albumsPerWorkspace: bonus.albumsPerWorkspace,
      },
    };
  }

  /** Throws 403 when creating, or restoring, another workspace would exceed the plan. */
  async assertCanCreateWorkspace(
    userId: string,
    purpose: 'create' | 'restore' = 'create',
  ): Promise<void> {
    const limits = await this.limits(userId);
    if (!Number.isFinite(limits.workspaces)) return;
    const used = await this.countRows('workspaces', userId);
    if (used >= limits.workspaces) {
      // No "upgrade": there is nothing to upgrade to while launch is free. And
      // countRows counts archived workspaces, so archiving one frees nothing;
      // deleting is the only way back under the limit.
      const plan = `Your plan includes ${limits.workspaces} workspace${limits.workspaces === 1 ? '' : 's'}.`;
      throw new ForbiddenException(
        purpose === 'restore'
          ? `${plan} Archived ones count too, so delete one you have finished with to restore this one.`
          : `${plan} Archived ones count too, so delete one you have finished with to add another.`,
      );
    }
  }

  /**
   * Throws 403 when bringing something back from Recently deleted would take
   * storage past the plan.
   *
   * Nothing there counts (NOT_IN_TRASH), so restoring adds its files back,
   * which is the same question as uploading them. Left unasked, deleting an
   * album, filling the room it made and restoring it would be a way past any
   * limit.
   */
  async assertCanRestore(
    userId: string,
    bytes: number,
    what: 'album' | 'workspace',
  ): Promise<void> {
    if (bytes <= 0) return;
    const limits = await this.limits(userId);
    if (!Number.isFinite(limits.storageBytes)) return;

    const used = await this.storageUsed(userId);
    if (used + bytes > limits.storageBytes) {
      const gb = (limits.storageBytes / 1024 ** 3).toFixed(0);
      const remaining = Math.max(limits.storageBytes - used, 0);
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        // Not STORAGE_FULL, which a client may answer with upload copy.
        code: 'RESTORE_NEEDS_ROOM',
        message: `Restoring this ${what} needs ${formatBytes(bytes)}, and ${formatBytes(remaining)} of your ${gb} GB is free. Delete something to make room, then restore it.`,
      });
    }
  }

  /**
   * Album limits are per workspace, not global.
   *
   * "2 workspaces with 5 albums each" is how the plan is sold, and a global cap
   * would let one workspace consume the whole allowance and leave the second
   * unusable.
   */
  async assertCanCreateAlbum(userId: string, workspaceId?: string): Promise<void> {
    const limits = await this.limits(userId);
    if (!Number.isFinite(limits.albumsPerWorkspace)) return;

    const row = await this.db.queryOne<{ count: string }>(
      workspaceId
        ? `select count(*)::text as count from albums a
            where a.user_id = $1 and a.workspace_id = $2 and a.deleted_at is null`
        : `select count(*)::text as count from albums a
            where a.user_id = $1 and ${LIVE_ALBUM('a')}`,
      workspaceId ? [userId, workspaceId] : [userId],
    );
    const used = Number(row?.count ?? 0);

    if (used >= limits.albumsPerWorkspace) {
      const n = limits.albumsPerWorkspace;
      throw new ForbiddenException(
        `Your plan includes ${n} album${n === 1 ? '' : 's'} per workspace. Delete one you have finished with, or use another workspace.`,
      );
    }
  }

  /**
   * Checked before a presigned URL is issued — once the client holds a signed
   * URL the server is no longer in the loop, so this is the last chance to
   * refuse. The declared size is already pinned into the signature, so it
   * cannot be understated here and exceeded later.
   */
  async assertCanStore(
    userId: string,
    additionalBytes: number,
    /**
     * Whose storage it is, for the refusal. A collaborator adding to someone
     * else's album spends the album owner's storage, and "your 5 GB" would
     * send them to their own plan to fix something that is not on it.
     */
    whose: 'yours' | 'album-owner' = 'yours',
    /**
     * An upload whose own reservation is already being counted, and which is
     * now being checked by its real size: leaving its reservation in as well
     * would count the file twice.
     */
    exceptKey?: string,
  ): Promise<void> {
    const limits = await this.limits(userId);
    if (!Number.isFinite(limits.storageBytes)) return;

    const used =
      (await this.storageUsed(userId)) + (await this.reservedBytes(userId, exceptKey));
    if (used + additionalBytes > limits.storageBytes) {
      const gb = (limits.storageBytes / 1024 ** 3).toFixed(0);
      const remaining = Math.max(limits.storageBytes - used, 0);
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        // A marker as well as the sentence, so a client can put storage-full
        // copy of its own in front of somebody, and tell this refusal apart
        // from every other 403, without matching on words that give the
        // numbers and may change.
        code: 'STORAGE_FULL',
        message:
          whose === 'yours'
            ? `That upload would exceed your ${gb} GB of storage. ${formatBytes(remaining)} remaining.`
            : `The album's owner does not have room for that upload: ${formatBytes(remaining)} of their ${gb} GB remaining. Uploads here count toward their storage, not yours.`,
      });
    }
  }

  /**
   * Bytes signed for upload but not yet confirmed, still held against this
   * account's storage (see migration 124). Without them every URL in a burst
   * was checked against the same usage, and nothing that was never confirmed
   * counted at all.
   */
  async reservedBytes(userId: string, exceptKey?: string): Promise<number> {
    const row = await this.db.queryOne<{ bytes: string | null }>(
      `select coalesce(sum(size_bytes), 0)::text as bytes
         from upload_reservations
        where user_id = $1 and counts_until > now() and key <> coalesce($2, '')`,
      [userId, exceptKey ?? null],
    );
    return Number(row?.bytes ?? 0);
  }

  /** Records a signed upload; see migration 124. */
  async reserveUpload(reservation: {
    key: string;
    billedTo: string;
    uploaderId: string;
    sizeBytes: number;
    countsForSeconds: number;
    expiresInSeconds: number;
    uploadId?: string;
    partCount?: number;
  }): Promise<void> {
    await this.db.query(
      `insert into upload_reservations
         (key, user_id, uploader_id, size_bytes, upload_id, part_count, counts_until, expires_at)
       values ($1, $2, $3, $4, $5, $6,
               now() + make_interval(secs => $7), now() + make_interval(secs => $8))
       on conflict (key) do nothing`,
      [
        reservation.key,
        reservation.billedTo,
        reservation.uploaderId,
        reservation.sizeBytes,
        reservation.uploadId ?? null,
        reservation.partCount ?? null,
        reservation.countsForSeconds,
        reservation.expiresInSeconds,
      ],
    );
  }

  /**
   * Renews a multipart upload's reservation as its parts are signed, and says
   * what it was started as. Null when there is none: an upload started before
   * reservations existed, or one already swept (whose upload was aborted, so
   * its parts would be refused by B2 anyway).
   */
  async renewMultipartReservation(
    uploaderId: string,
    key: string,
    seconds: number,
  ): Promise<{ uploadId: string | null; partCount: number | null; sizeBytes: number | null } | null> {
    const row = await this.db.queryOne<{
      upload_id: string | null;
      part_count: number | null;
      size_bytes: string | number | null;
    }>(
      `update upload_reservations
          set counts_until = greatest(counts_until, now() + make_interval(secs => $3)),
              expires_at = greatest(expires_at, now() + make_interval(secs => $3))
        where key = $1 and uploader_id = $2
        returning upload_id, part_count, size_bytes`,
      [key, uploaderId, seconds],
    );
    return row
      ? {
          uploadId: row.upload_id,
          partCount: row.part_count,
          sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
        }
      : null;
  }

  /** Drops a reservation: the file was confirmed, cancelled or deleted. */
  async releaseUpload(key: string): Promise<void> {
    await this.db.query('delete from upload_reservations where key = $1', [key]);
  }

  /** Whether a confirmed file is recorded under this key. */
  async isRecorded(key: string): Promise<boolean> {
    const row = await this.db.queryOne<{ found: boolean }>(
      'select true as found from user_files where key = $1',
      [key],
    );
    return !!row;
  }

  /**
   * Records a confirmed upload. Idempotent on `key`.
   *
   * True when the row is new, so a confirmation sent twice for the same file
   * is counted once by anything that counts arrivals.
   *
   * A HEIC already stored as its JPEG (`converted_at`, src/storage/heic/)
   * keeps the type, size, name and ETag the conversion wrote. A phone that
   * confirms the same upload again sends the HEIC's name, and its HEAD may
   * have read the object a moment before it was replaced.
   */
  async recordFile(
    userId: string,
    file: {
      key: string;
      sizeBytes: number;
      contentType?: string;
      scope?: string;
      albumId?: string | null;
      originalName?: string | null;
      /** B2's ETag for the object, unquoted. See migration 098. */
      etag?: string | null;
      /** The file's modified time as the device reported it. See migration 098. */
      sourceModifiedAt?: Date | null;
    },
  ): Promise<boolean> {
    const kind = file.contentType?.split('/')[0];
    // Avatars and covers are re-encoded in place inside confirm, which also
    // records their size, type and dimensions. The worker's probe could only
    // race that rewrite, and write back the dimensions of an original that
    // is no longer there.
    const processingStatus =
      file.scope === 'avatars' || file.scope === 'covers'
        ? 'not_required'
        : ['image', 'video', 'audio'].includes(kind ?? '')
          ? 'pending'
          : 'not_required';
    const rows = await this.db.query<{ inserted: boolean }>(
      `insert into user_files
         (user_id, key, size_bytes, content_type, scope, album_id,
          original_name, processing_status, next_processing_at, etag, source_modified_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8,
               case when $8 = 'pending' then now() else null end, $9, $10)
       on conflict (key) do update
         set size_bytes = case when user_files.converted_at is not null
               then user_files.size_bytes else excluded.size_bytes end,
             content_type = case when user_files.converted_at is not null
               then user_files.content_type else excluded.content_type end,
             -- A confirm files an upload; it never moves one. Only a row that is
             -- still unfiled, and only into an album billed to the same account,
             -- takes the album asked for. Otherwise anybody whose key prefix
             -- matches (a collaborator, or one since removed) could re-confirm a
             -- file out of the owner's album into their own, which makes them its
             -- owner, and delete it. Moving between albums is attachToAlbum.
             album_id = case
               when user_files.album_id is null and user_files.user_id = excluded.user_id
                 then excluded.album_id
               else user_files.album_id
             end,
             original_name = case when user_files.converted_at is not null
               then user_files.original_name
               else coalesce(excluded.original_name, user_files.original_name) end,
             etag = case when user_files.converted_at is not null
               then user_files.etag else coalesce(excluded.etag, user_files.etag) end,
             source_modified_at = coalesce(excluded.source_modified_at, user_files.source_modified_at),
             processing_status = case
               when user_files.converted_at is not null then user_files.processing_status
               when user_files.content_type is distinct from excluded.content_type
                 then excluded.processing_status
               else user_files.processing_status
             end,
             next_processing_at = case
               when user_files.converted_at is not null then user_files.next_processing_at
               when user_files.content_type is distinct from excluded.content_type
                 and excluded.processing_status = 'pending' then now()
               else user_files.next_processing_at
             end
       returning (xmax = 0) as inserted`,
      [
        userId,
        file.key,
        file.sizeBytes,
        file.contentType ?? null,
        file.scope ?? null,
        file.albumId ?? null,
        file.originalName ?? null,
        processingStatus,
        file.etag ?? null,
        file.sourceModifiedAt ?? null,
      ],
    );
    // xmax is 0 on a row this statement inserted and set on one it updated.
    return rows[0]?.inserted ?? false;
  }

  /**
   * Files already in an album with the same name (any case) and size as each
   * of `files`, for the pre-upload check (src/storage/upload-dedup.ts).
   *
   * One statement for the whole batch: the batch is unnested into rows and
   * joined against the album on `user_files_album_dedup_idx` (migration 098),
   * so five hundred files cost one round trip, not five hundred. A file can
   * match several rows when the album already holds it more than once; each
   * comes back, tagged with the batch index it matched.
   *
   * **Callers must resolve access to `albumId` first**, as for `listFiles`.
   * Every row in an album counts, whoever uploaded it: a shared album is one
   * pile, and a second shooter re-sending what the first already delivered is
   * as much a duplicate as the owner doing it. Every row is a confirmed upload
   * — a row is only ever written once the object's HEAD has succeeded, and
   * deleting a file removes it — so there is no pending or failed state to
   * leave out. `processing_status = 'failed'` is about thumbnails, and the
   * file it describes is stored all the same.
   */
  async findUploadMatches(
    albumId: string,
    files: readonly { index: number; name: string; size: number }[],
  ): Promise<{ idx: number; source_modified_ms: string | null }[]> {
    if (files.length === 0) return [];
    return this.db.query<{ idx: number; source_modified_ms: string | null }>(
      // Twice over: as the file is stored, and — for a HEIC now stored as a
      // JPEG — as it was uploaded, which is the name and size a re-sent batch
      // still has. Each half uses its own index (098, 117).
      `select w.idx,
              (extract(epoch from f.source_modified_at) * 1000)::bigint as source_modified_ms
         from unnest($2::int[], $3::text[], $4::bigint[]) as w(idx, name, size)
         join user_files f
           on f.album_id = $1
          and f.size_bytes = w.size
          and lower(f.original_name) = lower(w.name)
       union all
       select w.idx,
              (extract(epoch from f.source_modified_at) * 1000)::bigint as source_modified_ms
         from unnest($2::int[], $3::text[], $4::bigint[]) as w(idx, name, size)
         join user_files f
           on f.album_id = $1
          and f.source_name is not null
          and f.source_size_bytes = w.size
          and lower(f.source_name) = lower(w.name)`,
      [
        albumId,
        files.map((file) => file.index),
        files.map((file) => file.name),
        files.map((file) => file.size),
      ],
    );
  }

  /**
   * Files owned by this user, or — when an album is named — everything in
   * that album.
   *
   * **Callers must resolve access to `filter.albumId` first.** Album ids are
   * guessable strings, so this method is not self-authorising;
   * `StorageService.listFiles` calls `accessForAlbum` before it gets here.
   *
   * Within an album the uploader is deliberately not part of the filter. A
   * shared album is one pile of media: scoping to `user_id` hid a
   * collaborator's upload from the album's own owner, because that row is not
   * theirs.
   */
  async listFiles(
    userId: string,
    filter: {
      albumId?: string;
      limit?: number;
      cursor?: string;
      kind?: StoredMediaKind;
      order?: FileOrder;
      /** A section id, or 'none' for files in no section. Albums only. */
      section?: string;
      /** Only what the client picked. Albums only. */
      picked?: boolean;
    } = {},
  ): Promise<StoredFilePage> {
    const order = filter.order ?? 'newest';
    const { direction, after } = fileOrderSql(order);
    // Built as one or the other, never both: an album query must not also
    // carry `userId`, or $1 goes unreferenced and Postgres refuses the
    // statement outright with "could not determine data type of parameter $1".
    const params: unknown[] = [];
    let where: string;

    if (filter.albumId) {
      params.push(filter.albumId);
      where = `album_id = $${params.length}`;
    } else {
      // The library leaves out what is in Recently deleted, as the meter does.
      params.push(userId);
      where = `user_id = $${params.length} and ${NOT_IN_TRASH('user_files')}`;
    }

    // Section and picks narrow the scope the kind counts are taken over, so
    // the Photos / Films / Audio chips count what is actually on screen.
    if (filter.albumId && filter.section === 'none') {
      where += ' and section_id is null';
    } else if (filter.albumId && filter.section) {
      params.push(filter.section);
      where += ` and section_id = $${params.length}`;
    }
    if (filter.albumId && filter.picked) {
      where += ` and ${PICKED_SQL}`;
    }

    const scopeWhere = where;
    const scopeParams = [...params];
    if (filter.kind) {
      params.push(filter.kind);
      where += ` and ${mediaKindSql('content_type')} = $${params.length}`;
    }

    if (filter.cursor) {
      const cursor = decodeFileCursor(filter.cursor, order);
      params.push(cursor.sortAt, cursor.key);
      where += ` and (${SORT_AT_SQL}, key) ${after} ($${params.length - 1}::timestamp, $${params.length}::text)`;
    }

    const limit = Math.min(Math.max(filter.limit ?? 60, 1), 100);
    params.push(limit + 1);

    const rows = await this.db.query<StoredFile>(
      `select key, size_bytes, content_type, scope, album_id, created_at,
              original_name, thumb_key, poster_key, proxy_key, display_widths, hls_prefix,
              blur_data_url, revision,
              width_px, height_px,
              duration_ms, media_title, media_artist, processing_status,
              ${TAKEN_AT_TEXT_SQL} as taken_at,
              ${SORT_AT_TEXT_SQL} as sort_at,
              section_id,
              ${PICKED_SQL} as picked
         from user_files
        where ${where}
        order by ${SORT_AT_SQL} ${direction}, key ${direction}
        limit $${params.length}`,
      params,
    );

    const summary = await this.db.queryOne<{
      total: string;
      image_count: string;
      video_count: string;
      audio_count: string;
      other_count: string;
    }>(
      `select count(*)::text as total,
              count(*) filter (where ${mediaKindSql('content_type')} = 'image')::text as image_count,
              count(*) filter (where ${mediaKindSql('content_type')} = 'video')::text as video_count,
              count(*) filter (where ${mediaKindSql('content_type')} = 'audio')::text as audio_count,
              count(*) filter (where ${mediaKindSql('content_type')} = 'other')::text as other_count
         from user_files
        where ${scopeWhere}`,
      scopeParams,
    );

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows.at(-1);
    const filteredTotal = filter.kind
      ? {
          image: summary?.image_count,
          video: summary?.video_count,
          audio: summary?.audio_count,
          other: summary?.other_count,
        }[filter.kind]
      : summary?.total;
    return {
      rows: pageRows,
      total: Number(filteredTotal ?? 0),
      counts: {
        image: Number(summary?.image_count ?? 0),
        video: Number(summary?.video_count ?? 0),
        audio: Number(summary?.audio_count ?? 0),
        other: Number(summary?.other_count ?? 0),
      },
      nextCursor:
        hasMore && last ? encodeFileCursor(last.sort_at, last.key, order) : null,
    };
  }

  /** Files with no album yet — uploaded before an album was chosen. */
  async listUnassigned(userId: string, limit = 200): Promise<StoredFile[]> {
    return this.db.query<StoredFile>(
      `select key, size_bytes, content_type, scope, album_id, created_at
         from user_files
        where user_id = $1 and album_id is null and scope = 'albums'
        order by created_at desc
        limit $2`,
      [userId, Math.min(Math.max(limit, 1), 500)],
    );
  }

  /**
   * Points existing files at an album.
   *
   * The album is re-checked against `albums.user_id` rather than trusted from
   * the request: an album id is a guessable string, so accepting it as given
   * would let a caller file their objects into someone else's album.
   *
   * Files in Recently deleted stay there. Their bytes are off the meter
   * until the album comes back, and restoring it checks there is room for
   * them; moving them out one by one here skipped that check.
   *
   * Returns the number of rows actually moved.
   */
  async attachToAlbum(
    userId: string,
    keys: string[],
    albumId: string,
  ): Promise<number> {
    if (keys.length === 0) return 0;

    const album = await this.db.queryOne<{ id: string }>(
      `select id from albums a where a.id = $1 and a.user_id = $2 and ${LIVE_ALBUM('a')}`,
      [albumId, userId],
    );
    if (!album) {
      throw new ForbiddenException('That album does not exist');
    }

    const rows = await this.db.query<{ key: string }>(
      `update user_files
          set album_id = $3
        where user_id = $1 and key = any($2::text[])
          and ${NOT_IN_TRASH('user_files')}
        returning key`,
      [userId, keys, albumId],
    );
    return rows.length;
  }

  /**
   * Storage split by album and by media type, for the storage screen.
   *
   * Computed in SQL rather than by pulling every row to the client — the file
   * list is capped at 500 by listFiles, so summing there would quietly
   * under-report once a user passes that many objects.
   */
  async breakdown(userId: string): Promise<{
    byAlbum: { albumId: string | null; name: string | null; bytes: number; files: number }[];
    byType: { kind: string; bytes: number; files: number }[];
  }> {
    const byAlbum = await this.db.query<{
      album_id: string | null;
      name: string | null;
      bytes: string;
      files: string;
    }>(
      `select f.album_id,
              a.name,
              coalesce(sum(f.size_bytes), 0)::text as bytes,
              count(*)::text as files
         from user_files f
         left join albums a on a.id = f.album_id and a.user_id = f.user_id
        where f.user_id = $1 and ${NOT_IN_TRASH('f')}
        group by f.album_id, a.name
        order by sum(f.size_bytes) desc`,
      [userId],
    );

    // split_part on '/' turns 'image/jpeg' into 'image'; anything without a
    // recorded content type lands in 'other' rather than an empty label.
    const byType = await this.db.query<{
      kind: string;
      bytes: string;
      files: string;
    }>(
      `select case
                when content_type is null then 'other'
                when split_part(content_type, '/', 1) in ('image', 'video', 'audio')
                  then split_part(content_type, '/', 1)
                else 'other'
              end as kind,
              coalesce(sum(f.size_bytes), 0)::text as bytes,
              count(*)::text as files
         from user_files f
        where f.user_id = $1 and ${NOT_IN_TRASH('f')}
        group by 1
        order by sum(size_bytes) desc`,
      [userId],
    );

    return {
      byAlbum: byAlbum.map((r) => ({
        albumId: r.album_id,
        name: r.name,
        bytes: Number(r.bytes),
        files: Number(r.files),
      })),
      byType: byType.map((r) => ({
        kind: r.kind,
        bytes: Number(r.bytes),
        files: Number(r.files),
      })),
    };
  }

  /** Drops the accounting row when an object is deleted. */
  async forgetFile(userId: string, key: string): Promise<void> {
    await this.db.query(
      // Access was already resolved by StorageService. Deleting by key is
      // necessary for a collaborator with manage access because the row is
      // billed to the album owner, not to that collaborator.
      'delete from user_files where key = $1',
      [key],
    );
  }

  /** Who each key's row belongs to and which album it is in. Unknown keys are absent. */
  async fileOwnership(
    keys: readonly string[],
  ): Promise<{ key: string; user_id: string; album_id: string | null }[]> {
    if (keys.length === 0) return [];
    return this.db.query(
      'select key, user_id, album_id from user_files where key = any($1::text[])',
      [keys],
    );
  }

  /**
   * Drops accounting rows by key alone.
   *
   * For deletes whose access was resolved per album: a collaborator with
   * manage access removes rows billed to the album's owner, so scoping this to
   * the caller — as `forgetFiles` does — would leave those rows counting
   * against the owner's quota for objects that no longer exist.
   */
  async forgetKeys(keys: readonly string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const rows = await this.db.query<{ key: string }>(
      'delete from user_files where key = any($1::text[]) returning key',
      [keys],
    );
    return rows.length;
  }

  /** Records a zip ticket and clears out any that have lapsed. */
  async createZipTicket(ticket: {
    token: string;
    userId: string;
    albumId: string;
    keys: readonly string[];
    ttlSeconds: number;
  }): Promise<Date> {
    await this.db.query('delete from media_zip_tickets where expires_at < now()');
    const row = await this.db.queryOne<{ expires_at: Date }>(
      `insert into media_zip_tickets (token, user_id, album_id, keys, expires_at)
       values ($1, $2, $3, $4, now() + ($5 * interval '1 second'))
       returning expires_at`,
      [ticket.token, ticket.userId, ticket.albumId, ticket.keys, ticket.ttlSeconds],
    );
    return row!.expires_at;
  }

  /** A live ticket, with its album's name, or null. */
  async zipTicket(token: string): Promise<{
    user_id: string;
    album_id: string;
    album_name: string;
    keys: string[];
  } | null> {
    return this.db.queryOne(
      `select t.user_id, t.album_id, a.name as album_name, t.keys
         from media_zip_tickets t
         join albums a on a.id = t.album_id
        where t.token = $1 and t.expires_at > now()`,
      [token],
    );
  }

  /**
   * Adds `keys` to a live ticket, leaving out any it already holds. Resolves
   * with how many it holds now, or null — changing nothing — when that would
   * pass `max` or the ticket has expired.
   */
  async addZipTicketKeys(token: string, keys: readonly string[], max: number): Promise<number | null> {
    const row = await this.db.queryOne<{ files: number }>(
      `update media_zip_tickets t
          set keys = t.keys || array(
                select k from unnest($2::text[]) as k
                 where k <> all(t.keys))
        where t.token = $1
          and t.expires_at > now()
          and cardinality(t.keys) + (
                select count(*) from unnest($2::text[]) as k
                 where k <> all(t.keys)) <= $3
        returning cardinality(t.keys) as files`,
      [token, keys, max],
    );
    return row ? Number(row.files) : null;
  }

  /** Which of `keys` are in the album, in story order, with their names. */
  async albumFilesByKey(
    albumId: string,
    keys: readonly string[],
  ): Promise<{ key: string; original_name: string | null }[]> {
    if (keys.length === 0) return [];
    return this.db.query(
      `select key, original_name
         from user_files
        where album_id = $1 and key = any($2::text[])
        order by ${SORT_AT_SQL}, key`,
      [albumId, keys],
    );
  }

  /**
   * A page of the keys of every file in these albums, in key order, after
   * `after`: what emptying Recently deleted works through.
   */
  async albumFileKeys(
    albumIds: readonly string[],
    after: string,
    limit: number,
  ): Promise<string[]> {
    if (albumIds.length === 0) return [];
    const rows = await this.db.query<{ key: string }>(
      `select key from user_files
        where album_id = any($1::text[]) and key > $2
        order by key
        limit $3`,
      [albumIds, after, limit],
    );
    return rows.map((r) => r.key);
  }

  /** Original keys plus any thumbnail/poster objects stored beside them. */
  async objectAndDerivedKeys(keys: readonly string[]): Promise<string[]> {
    if (keys.length === 0) return [];
    const rows = await this.db.query<{
      key: string;
      thumb_key: string | null;
      poster_key: string | null;
    }>(
      `select key, thumb_key, poster_key
         from user_files
        where key = any($1::text[])`,
      [keys],
    );
    const expanded = rows.flatMap((row) => [row.key, row.thumb_key, row.poster_key]);
    return [...new Set(expanded.filter((key): key is string => !!key))];
  }

  /**
   * Every file billed to this user, for a full wipe.
   *
   * Billed, not uploaded: this includes what collaborators put into the
   * user's albums, which keeps the collaborator's key prefix. Rows rather
   * than a flat key list, because the wipe has to know which keys are
   * originals — renditions are named after those, not after thumbnails.
   */
  async allFiles(
    userId: string,
  ): Promise<Pick<StoredFile, 'key' | 'thumb_key' | 'poster_key'>[]> {
    return this.db.query<Pick<StoredFile, 'key' | 'thumb_key' | 'poster_key'>>(
      'select key, thumb_key, poster_key from user_files where user_id = $1',
      [userId],
    );
  }

  /**
   * The profile cover this user has set, as the whole URL it is stored as.
   *
   * Here, beside the file rows, because this service is how storage reaches
   * Postgres, and a cover is an object in the bucket whose only reliable
   * record is this column: its user_files row can be gone while the object
   * and the URL are not. An API image from before covers deletes a cover's
   * row through the file list and misses the object.
   */
  async coverUrl(userId: string): Promise<string | null> {
    const row = await this.db.queryOne<{ cover_url: string | null }>(
      'select cover_url from users where id = $1',
      [userId],
    );
    return row?.cover_url ?? null;
  }

  /**
   * Takes a cover off the profile, once the object it named is gone.
   *
   * Only while the column still holds that same URL, so a cover saved while
   * a wipe was running is not cleared by it.
   */
  async forgetCover(userId: string, url: string): Promise<void> {
    await this.db.query(
      `update users
          set cover_url = null, updated_at = now()
        where id = $1
          and cover_url = $2`,
      [userId, url],
    );
  }

  /**
   * Whether anything under this user's key prefix is billed to someone else.
   *
   * That is an upload of theirs into another person's album. It keeps the
   * uploader's prefix but belongs to the album's owner, so it outlives the
   * uploader's wipe — and its renditions sit in the same tree as theirs.
   *
   * Not index-assisted, and does not need to be: the only caller is the wipe.
   */
  async hasUploadsBilledToOthers(userId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ found: boolean }>(
      `select exists (
         select 1 from user_files
          where user_id <> $1 and starts_with(key, $2)
       ) as found`,
      [userId, `users/${userId}/`],
    );
    return row?.found ?? false;
  }

  /**
   * Clears the accounting rows for the given keys.
   *
   * Takes the keys that were actually deleted from the bucket rather than
   * wiping the whole table: if some objects fail to delete, their rows must
   * stay so the space is still counted against the quota.
   */
  async forgetFiles(userId: string, keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const rows = await this.db.query<{ key: string }>(
      `delete from user_files
        where user_id = $1 and key = any($2::text[])
        returning key`,
      [userId, keys],
    );
    return rows.length;
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

/** Whether the client picked this row through the album's delivery link. */
const PICKED_SQL = `exists (
  select 1 from album_picks p
   where p.album_id = user_files.album_id and p.file_key = user_files.key
)`;

function mediaKindSql(column: string): string {
  return `case
    when coalesce(${column}, '') like 'image/%' then 'image'
    when coalesce(${column}, '') like 'video/%' then 'video'
    when coalesce(${column}, '') like 'audio/%' then 'audio'
    else 'other'
  end`;
}

/** `2026-03-14T16:42:05.123456`, as SORT_AT_TEXT_SQL prints it. */
const SORT_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/;

/**
 * Where the next page starts: the last row's sort key and object key.
 *
 * Carries its direction so a cursor from one order cannot be replayed against
 * the other, which would silently return the wrong half of the album.
 */
export function encodeFileCursor(
  sortAt: string,
  key: string,
  order: FileOrder = 'newest',
): string {
  return Buffer.from(JSON.stringify({ sortAt, key, order }), 'utf8').toString(
    'base64url',
  );
}

export function decodeFileCursor(
  value: string,
  order: FileOrder = 'newest',
): { sortAt: string; key: string } {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as {
      sortAt?: unknown;
      key?: unknown;
      order?: unknown;
    };
    if (
      typeof parsed.sortAt !== 'string' ||
      !SORT_AT_PATTERN.test(parsed.sortAt) ||
      typeof parsed.key !== 'string' ||
      parsed.key.length === 0 ||
      parsed.key.length > 1024 ||
      parsed.order !== order
    ) {
      throw new Error('Invalid cursor fields');
    }
    return { sortAt: parsed.sortAt, key: parsed.key };
  } catch {
    throw new BadRequestException('Invalid file cursor');
  }
}
