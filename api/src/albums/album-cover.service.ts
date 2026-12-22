import { ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { accessAllows, QuotaService } from '../quota/quota.service';
import { MediaLinkService } from '../storage/media-link.service';
import { DISPLAY_URL_TTL_SECONDS } from '../storage/storage.config';
import { StorageService } from '../storage/storage.service';

export interface AlbumCover {
  width: number | null;
  height: number | null;
  blurDataUrl: string | null;
  /** Copies for viewing, narrowest first. */
  displaySources: { width: number; url: string }[];
  /**
   * The photograph itself, only when it is small enough to need no copies.
   * Never a camera's original: its copies are on their way, and until they
   * are here the album's thumbnail is the better answer.
   */
  url: string | null;
}

interface CoverRow {
  key: string;
  width_px: number | null;
  height_px: number | null;
  blur_data_url: string | null;
  display_widths: number[] | null;
  revision: number;
  is_chosen: boolean;
  has_own_url: boolean;
}

/** Long edge, in pixels. Above it, a photograph is given display copies. */
const SMALL_ENOUGH = 2048;

/**
 * An album's cover at the size of a screen.
 *
 * Every other cover is a card, drawn from the 640 px thumbnail the album list
 * hands out. Home draws one from edge to edge of a phone, where 640 px is
 * plainly soft, and a list that signed three more links per album would be
 * paying on every card for the one that is drawn large.
 */
@Injectable()
export class AlbumCoverService {
  constructor(
    private readonly db: DatabaseService,
    private readonly quota: QuotaService,
    private readonly storage: StorageService,
    private readonly mediaLink: MediaLinkService,
  ) {}

  /** The same photograph `AlbumsRepository` picks, or null when there is none. */
  async cover(userId: string, albumId: string): Promise<AlbumCover | null> {
    if (!accessAllows(await this.quota.accessForAlbum(userId, albumId), 'view')) {
      throw new ForbiddenException('You do not have access to that album');
    }
    const row = await this.db.queryOne<CoverRow>(
      `select f.key, f.width_px, f.height_px, f.blur_data_url, f.display_widths, f.revision,
              (f.key = a.cover_key) is true as is_chosen,
              a.cover_url is not null as has_own_url
         from albums a
         join user_files f on f.album_id = a.id and f.content_type like 'image/%'
        where a.id = $1
        order by is_chosen desc, f.created_at desc
        limit 1`,
      [albumId],
    );
    // An address set on the album beats a photograph nobody chose, and has
    // no larger copy.
    if (!row || (row.has_own_url && !row.is_chosen)) return null;

    const displaySources = this.mediaLink.displaySources(
      row.key,
      row.display_widths,
      undefined,
      row.revision,
    );
    const longEdge = Math.max(row.width_px ?? Infinity, row.height_px ?? Infinity);
    const url =
      displaySources.length === 0 && longEdge <= SMALL_ENOUGH
        ? await this.storage.mediaUrl(row.key, DISPLAY_URL_TTL_SECONDS, undefined, row.revision)
        : null;
    return {
      width: row.width_px,
      height: row.height_px,
      blurDataUrl: row.blur_data_url,
      displaySources,
      url,
    };
  }
}
