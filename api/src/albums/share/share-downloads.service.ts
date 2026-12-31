import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { SORT_AT_SQL } from '../../storage/capture-time';
import { DOWNLOAD_URL_TTL_SECONDS } from '../../storage/storage.config';
import { StorageService } from '../../storage/storage.service';
import type { ZipFile } from '../../storage/zip-store';
import { deliveryName, findLink, partSql, titleOf } from './share-link';

/**
 * What a client link lets somebody download, and under which names.
 *
 * Apart from AlbumShareService so that a download worker can have it without
 * the rest: it needs the database and storage, and nothing that notifies,
 * records or changes anything.
 */
@Injectable()
export class ShareDownloadsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /** The picked files, named as they are everywhere else in the delivery. */
  async picksForDownload(token: string): Promise<{
    albumName: string;
    files: ZipFile[];
    /** Whose download allowance this spends. Never sent to the client. */
    ownerId: string;
  }> {
    const link = await findLink(this.db, token);
    if (link.purpose !== 'client') {
      throw new ForbiddenException('Picking is only available on a client link');
    }
    const params: unknown[] = [link.user_id, link.album_id, link.media_kinds];
    const files = await this.db.query<{
      key: string;
      position: string;
      size_bytes: string | null;
      content_type: string | null;
    }>(
      `with scoped as (
         select key, album_id, size_bytes, content_type, section_id,
                row_number() over (order by ${SORT_AT_SQL}, key) as position,
                ${SORT_AT_SQL} as sort_ts
           from user_files
          where user_id = $1 and album_id = $2
            and split_part(coalesce(content_type, ''), '/', 1) = any($3::text[])
       )
       select s.key, s.position, s.size_bytes::text as size_bytes, s.content_type
         from scoped s
         join album_picks p on p.album_id = s.album_id and p.file_key = s.key
        where true${partSql(link, 's', params)}
        order by s.sort_ts, s.key`,
      params,
    );
    return {
      albumName: `${titleOf(link)} - picks`,
      ownerId: link.user_id,
      files: files.map((f) => ({
        key: f.key,
        name: deliveryName(link.name, Number(f.position) - 1, f.key, f.content_type),
        size: Number(f.size_bytes ?? 0) || 0,
      })),
    };
  }

  /**
   * A fresh, correctly named storage link for one file of a client delivery.
   *
   * The gallery page used to carry a pre-signed storage URL per file. Those
   * expire (a tab left open overnight showed an XML "Request has expired"),
   * and any defect in the signed header surfaces as a raw storage error page
   * on the client's phone. Pointing the button at this permanent route instead
   * means the signature is made at the moment of the click, from the same
   * scope checks as the page, and a failure becomes a page we can word.
   */
  async downloadLocation(token: string, fileId: string): Promise<string> {
    const { key, name } = await this.downloadTarget(token, fileId);
    const url = await this.storage.mediaUrl(key, DOWNLOAD_URL_TTL_SECONDS, name);
    if (!url) throw new NotFoundException('That file is not available');
    return url;
  }

  /**
   * Which object a download button means, and what it saves as. Same scope
   * checks as the page.
   *
   * `ownerId` and `sizeBytes` are for metering the owner's download allowance
   * and are never sent to the client.
   */
  async downloadTarget(
    token: string,
    fileId: string,
  ): Promise<{ key: string; name: string; ownerId: string; sizeBytes: number }> {
    const link = await findLink(this.db, token);
    if (link.purpose !== 'client') {
      throw new ForbiddenException('Downloads are only available on a client link');
    }
    // Numbered exactly as the page and the zip number them, so the file saves
    // under the same name everywhere.
    const params: unknown[] = [link.user_id, link.album_id, link.media_kinds, fileId];
    const row = await this.db.queryOne<{
      key: string;
      position: string;
      size_bytes: string | null;
      content_type: string | null;
    }>(
      `with scoped as (
         select id, key, size_bytes, content_type, section_id,
                row_number() over (order by ${SORT_AT_SQL}, key) as position
           from user_files
          where user_id = $1 and album_id = $2
            and split_part(coalesce(content_type, ''), '/', 1) = any($3::text[])
       )
       select key, position, size_bytes::text as size_bytes, content_type from scoped
        where id::text = $4${partSql(link, 'scoped', params)}`,
      params,
    );
    if (!row) throw new NotFoundException('That file is not in this delivery');
    return {
      key: row.key,
      name: deliveryName(link.name, Number(row.position) - 1, row.key, row.content_type),
      ownerId: link.user_id,
      sizeBytes: Number(row.size_bytes ?? 0) || 0,
    };
  }

  /**
   * The same files a share page shows, as keys — for the zip.
   *
   * Separate from `resolve` because the zip needs object keys to stream and
   * has no use for three signed URLs per file; signing a few hundred of those
   * to then throw them away is wasted work on the request that is already the
   * expensive one.
   */
  async filesForDownload(token: string): Promise<{
    albumName: string;
    files: ZipFile[];
    /** Whose download allowance this spends. Never sent to the client. */
    ownerId: string;
  }> {
    const link = await findLink(this.db, token);
    // A portfolio link offers no download. Nothing to zip is the existing
    // "Nothing to download" 404, the same answer as an empty album.
    if (link.purpose === 'portfolio') {
      return { albumName: link.name, files: [], ownerId: link.user_id };
    }
    // Numbered across the album, then cut to what the link shows, so each file
    // is named in the zip as it is on the page and in every other link.
    const params: unknown[] = [link.user_id, link.album_id, link.media_kinds];
    const files = await this.db.query<{
      key: string;
      position: string;
      size_bytes: string | null;
      content_type: string | null;
    }>(
      `with scoped as (
         select key, size_bytes, content_type, section_id,
                row_number() over (order by ${SORT_AT_SQL}, key) as position,
                ${SORT_AT_SQL} as sort_ts
           from user_files
          where user_id = $1
            and album_id = $2
            and split_part(coalesce(content_type, ''), '/', 1) = any($3::text[])
       )
       select key, position, size_bytes::text as size_bytes, content_type
         from scoped
        where true${partSql(link, 'scoped', params)}
        order by sort_ts, key`,
      params,
    );

    return {
      albumName: titleOf(link),
      ownerId: link.user_id,
      files: files.map((f) => ({
        key: f.key,
        name: deliveryName(link.name, Number(f.position) - 1, f.key, f.content_type),
        size: Number(f.size_bytes ?? 0) || 0,
      })),
    };
  }
}
