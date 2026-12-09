import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { QuotaService, accessAllows } from '../quota/quota.service';
import { DownloadCacheService } from './download-cache.service';
import { jpegName } from './heic/jpeg-metadata';
import { MediaLinkService } from './media-link.service';
import { StorageConfig } from './storage.config';
import { StorageService } from './storage.service';
import { MAX_SOURCE_BYTES, ThumbnailsService } from './thumbnails.service';

/** The album photo as it stands before it is saved over. */
interface TargetRow {
  user_id: string;
  album_id: string | null;
  size_bytes: string;
  content_type: string | null;
  original_name: string | null;
  display_widths: number[] | null;
}

/**
 * "Save" in the photo editor: the edited JPEG takes an album photo's place.
 *
 * The client sends the JPEG up as any upload goes (a ticket, then a PUT), and
 * asks for this instead of a confirm. The photo keeps its key, so its
 * comments, picks, links, section and place in the album stay with it, and
 * the bytes under that key become the edited ones. The original is deleted at
 * once, every version of it: the owner chose no way back. Saving a copy
 * instead is the normal upload path, and the desktop Library never comes here
 * (its originals stay apart on the photographer's own disk).
 *
 * Only someone who may delete the photo may replace it: the album's owner and
 * its Manage members, as for a delete (QuotaService.accessForKey).
 */
@Injectable()
export class PhotoReplaceService {
  private readonly logger = new Logger(PhotoReplaceService.name);

  constructor(
    private readonly storage: StorageService,
    private readonly config: StorageConfig,
    private readonly db: DatabaseService,
    private readonly quota: QuotaService,
    private readonly thumbs: ThumbnailsService,
    private readonly mediaLink: MediaLinkService,
    private readonly cache: DownloadCacheService,
  ) {}

  async replace(
    userId: string,
    key: string,
    upload: string,
  ): Promise<{ exists: true; size: number; contentType: string }> {
    // ---- the upload: the caller's own, unconfirmed, a JPEG for an album ----
    if (upload === key) throw new BadRequestException('A photo cannot replace itself');
    if (upload.split('/')[2] !== 'albums' || this.config.isPublicKey(upload)) {
      throw new BadRequestException('That upload was not made for an album');
    }
    // A key that already has a row is a photo in someone's album, not an
    // upload waiting to be filed: taking it would move a photo, not save one.
    if (await this.quota.isRecorded(upload)) {
      throw new BadRequestException('That upload is already in an album');
    }
    const reservation = await this.db.queryOne<{ user_id: string; size_bytes: string }>(
      'select user_id, size_bytes from upload_reservations where key = $1 and uploader_id = $2',
      [upload, userId],
    );
    if (!reservation) throw new BadRequestException('That upload has expired. Save again.');
    const uploaded = await this.storage.headUpload(userId, upload);
    if (!uploaded) throw new BadRequestException('The edited photo has not arrived yet. Save again.');
    if (uploaded.contentType !== 'image/jpeg') {
      throw new BadRequestException('Only a JPEG can be saved over a photo');
    }
    if (uploaded.size !== Number(reservation.size_bytes)) {
      throw new BadRequestException('The edited photo arrived incomplete. Save again.');
    }
    if (uploaded.size > MAX_SOURCE_BYTES) {
      throw new BadRequestException('The edited photo is too large to save over the original. Save it smaller.');
    }

    // ---- the photo: an album image the caller may delete ----
    const access = await this.quota.accessForKey(userId, key);
    if (!accessAllows(access, 'manage')) {
      throw new ForbiddenException('Only the album owner or a manager can save over a photo');
    }
    const row = await this.db.queryOne<TargetRow>(
      `select user_id, album_id, size_bytes, content_type, original_name, display_widths
         from user_files where key = $1`,
      [key],
    );
    if (!row || !row.album_id) throw new NotFoundException('That photo is no longer in the album');
    if (!row.content_type?.startsWith('image/')) {
      throw new BadRequestException('Only a photo can be saved over');
    }
    // The ticket was asked of this album's owner, whose storage it spends.
    if (reservation.user_id !== row.user_id) {
      throw new BadRequestException('That upload was made for a different album');
    }
    const before = Number(row.size_bytes);
    if (uploaded.size > before) {
      await this.quota.assertCanStore(
        row.user_id,
        uploaded.size - before,
        row.user_id === userId ? 'yours' : 'album-owner',
        upload,
      );
    }

    // ---- the swap ----
    const jpeg = await this.storage.readHead(upload, uploaded.size);
    if (jpeg.length !== uploaded.size) {
      throw new BadRequestException('The edited photo could not be read back. Save again.');
    }
    // Refused if the photo changed since it was read (another save, or the
    // HEIC conversion): the size checked here is the one the row gave.
    let replaced: { previousVersionId: string | null; etag: string | null };
    try {
      replaced = await this.storage.replaceOriginal(key, jpeg, 'image/jpeg', before);
    } catch (err) {
      this.logger.warn(`Did not save over ${key}: ${String(err).slice(0, 200)}`);
      throw new ConflictException('The photo changed while you were editing it. Open it again and save.');
    }

    // IMG_0001.CR3 becomes IMG_0001.jpg: what it is now, under the name it had.
    const name = jpegName((row.original_name ?? key.split('/').pop() ?? key).replace(/\.(?!jpe?g$)[^./]+$/i, ''));
    const updated = await this.db.transaction(async (client) => {
      const result = await client.query(
        `update user_files
            set content_type = 'image/jpeg',
                size_bytes = $2,
                etag = coalesce($3, etag),
                -- What it was uploaded as stays, so sending the camera file
                -- again is still recognised as already here (upload-dedup.ts).
                source_name = coalesce(source_name, original_name, $4),
                source_size_bytes = coalesce(source_size_bytes, size_bytes),
                source_content_type = coalesce(source_content_type, content_type),
                original_name = $5,
                -- Also what keeps a late confirm from writing the old size
                -- back, and what the download cache's recheck looks for.
                converted_at = now(),
                heic_next_at = null,
                heic_error = null,
                display_attempts = 0,
                display_next_at = null,
                revision = revision + 1
          where key = $1 and size_bytes = $6`,
        [key, uploaded.size, replaced.etag, key.split('/').pop() ?? key, name, before],
      );
      if (result.rowCount === 0) return false;
      // The edits are in the pixels now. Kept, they would be applied again
      // on top of them; the mattes were found in the old pixels.
      await client.query('delete from photo_edits where key = $1', [key]);
      await client.query('delete from photo_edit_mattes where key = $1', [key]);
      await client.query('delete from photo_edit_versions where key = $1', [key]);
      return true;
    });

    if (!updated) {
      // Deleted, or changed, while the bytes went over: put the original
      // back if it is there to put back, and say so.
      if (replaced.previousVersionId) {
        await this.storage
          .restoreVersion(key, replaced.previousVersionId)
          .catch((err) => this.logger.error(`Could not put ${key} back: ${String(err).slice(0, 200)}`));
      }
      throw new ConflictException('The photo changed while you were editing it. Open it again and save.');
    }

    // No way back, by the owner's choice: the original and the upload go.
    if (replaced.previousVersionId) {
      await this.deleteVersionSoon(key, replaced.previousVersionId);
    }
    if (uploaded.versionId) {
      await this.storage.deleteVersion(upload, uploaded.versionId).catch(() => false);
    } else {
      await this.storage.deleteKeys([upload], 'saved over an album photo');
    }
    await this.quota.releaseUpload(upload);
    await this.cache.forget(key);

    // The album shows the new picture as soon as this answers: thumbnail,
    // blur, size and display copies all made again from the JPEG in hand.
    try {
      await this.thumbs.generate(key, 'image/jpeg', uploaded.size, {}, { source: jpeg });
      const after = await this.db.queryOne<{ display_widths: number[] | null }>(
        'select display_widths from user_files where key = $1',
        [key],
      );
      const kept = new Set(after?.display_widths ?? []);
      const stale = (row.display_widths ?? []).filter((width) => !kept.has(width));
      if (stale.length) await this.mediaLink.removeDisplayCopies(key, stale);
    } catch (err) {
      // The bytes are saved; the backfill makes what is missing.
      this.logger.warn(`Saved over ${key}, but its previews were not remade: ${String(err).slice(0, 200)}`);
    }

    this.logger.log(`Saved an edit over ${key}: ${before} -> ${uploaded.size} bytes`);
    return { exists: true, size: uploaded.size, contentType: 'image/jpeg' };
  }

  /**
   * Deletes the original's bytes now, or leaves them to the minute sweep
   * that deletes replaced versions (HeicSweepService.purgeReplaced) if the
   * bucket refuses: deleted either way, never kept.
   */
  private async deleteVersionSoon(key: string, versionId: string): Promise<void> {
    const gone = await this.storage.deleteVersion(key, versionId).catch(() => false);
    if (gone) return;
    await this.db.query(
      `insert into replaced_versions (key, version_id, purge_at)
       values ($1, $2, now())
       on conflict (key, version_id) do nothing`,
      [key, versionId],
    );
  }
}
