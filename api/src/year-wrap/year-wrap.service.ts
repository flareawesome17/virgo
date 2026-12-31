import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { QuotaService } from '../quota/quota.service';
import { blockedBetween, suspendedAccount } from '../safety/block-sql';
import { ShowcasesService } from '../showcases/showcases.service';
import { MEDIA_LOCAL_ZONE } from '../storage/capture-time';
import { MediaLinkService, displayKeyFor } from '../storage/media-link.service';
import { DISPLAY_URL_TTL_SECONDS } from '../storage/storage.config';
import { StorageService } from '../storage/storage.service';
import { LIVE_ALBUM, NOT_IN_TRASH } from '../workspaces/live-workspace';
import { drawYearPicture } from './year-picture';

export interface YearPhoto {
  fileKey: string;
  url: string;
  thumbUrl: string;
  blurDataUrl: string | null;
  width: number | null;
  height: number | null;
}

/** GET /me/year-wrap/2026. Mirrored in the apps' endpoints/yearWrap.ts. */
export interface YearWrap {
  year: number;
  /** Set only for somebody who joined in December: the clip welcomes them instead of looking back. */
  joinedMonth: number | null;
  photos: number;
  films: number;
  albumsSent: number;
  people: { total: number; faces: { id: string; name: string; avatarUrl: string | null }[] };
  topMonth: { month: number; photos: number; pictures: YearPhoto[] } | null;
  biggestAlbum: { name: string; items: number; picture: YearPhoto | null } | null;
  choices: YearPhoto[];
}

const YEAR = 2026;
/** Hidden from 16 January, Manila time: a look back is for the start of the year. */
export const WRAP_ENDS_AT = Date.parse('2027-01-16T00:00:00+08:00');
/** The numbers of one person are kept this long: everybody opens Home at midnight. */
const KEEP_MS = 10 * 60_000;
const KEEP_AT_MOST = 500;
/** Enough for a full-screen print; the thumbnail stands in until it is made. */
const SCREEN_WIDTH = 1024;

const FROM = `timestamptz '${YEAR}-01-01 00:00+08'`;
const UNTIL = `timestamptz '${YEAR + 1}-01-01 00:00+08'`;

/**
 * SQL: every photograph and film this account ($1) added to its albums in the
 * year and still has. `at` is when it was taken, as the galleries read it: a
 * wall clock with no zone, which is why it must not be converted.
 */
const MINE = `mine as materialized (
  select f.key, f.album_id, f.thumb_key, f.display_widths, f.blur_data_url,
         f.width_px, f.height_px, f.revision,
         f.content_type like 'image/%' as is_photo,
         coalesce(f.taken_at, f.created_at at time zone '${MEDIA_LOCAL_ZONE}') as at
    from user_files f
   where f.user_id = $1
     and f.scope = 'albums'
     and (f.content_type like 'image/%' or f.content_type like 'video/%')
     and f.created_at >= ${FROM} and f.created_at < ${UNTIL}
     and ${NOT_IN_TRASH('f')}
)`;

interface PhotoRow {
  key: string;
  thumb_key: string;
  display_widths: number[] | null;
  blur_data_url: string | null;
  width_px: number | null;
  height_px: number | null;
  revision: number;
}
const PHOTO = 'key, thumb_key, display_widths, blur_data_url, width_px, height_px, revision';

/** The first word of somebody's name, as the apps greet them (lib/year-wrap.ts). */
const firstName = (name: string | null | undefined): string =>
  Array.from(name?.trim().split(/\s+/)[0] ?? '').slice(0, 18).join('');

/**
 * "Your 2026": what somebody did on Virgo this year, for the clip on their
 * own Home, and the picture they may choose to share.
 *
 * Only ever about the person asking. Money and clients are left out entirely:
 * the clip gets shown around, and neither is anybody else's to see.
 */
@Injectable()
export class YearWrapService {
  private readonly logger = new Logger(YearWrapService.name);
  private readonly kept = new Map<string, { until: number; wrap: Promise<YearWrap> }>();

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly mediaLink: MediaLinkService,
    private readonly quota: QuotaService,
    private readonly showcases: ShowcasesService,
  ) {}

  async get(userId: string, now: number = Date.now()): Promise<YearWrap> {
    // The apps draw nothing for a 404, so this is how the season ends in apps
    // nobody has updated.
    if (now >= WRAP_ENDS_AT) throw new NotFoundException('That year is over');

    const held = this.kept.get(userId);
    if (held && held.until > now) return held.wrap;

    const wrap = this.read(userId);
    this.kept.delete(userId);
    this.kept.set(userId, { until: now + KEEP_MS, wrap });
    // Oldest out first: a Map keeps the order things were put in.
    while (this.kept.size > KEEP_AT_MOST) {
      this.kept.delete(this.kept.keys().next().value as string);
    }
    try {
      return await wrap;
    } catch (error) {
      // A failed read is not an answer to keep giving.
      if (this.kept.get(userId)?.wrap === wrap) this.kept.delete(userId);
      throw error;
    }
  }

  /** The picture with these photographs, in this order. */
  async picture(userId: string, fileKeys: string[]): Promise<Buffer> {
    const wrap = await this.get(userId);
    const rows = await this.db.query<PhotoRow>(
      `select ${PHOTO} from user_files f
        where f.user_id = $1 and f.key = any($2::text[]) and f.scope = 'albums'
          and f.content_type like 'image/%' and f.thumb_key is not null
          and ${NOT_IN_TRASH('f')}`,
      [userId, fileKeys],
    );
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const chosen = fileKeys.map((key) => byKey.get(key));
    // The same answer for a photo that is gone and one that is somebody else's.
    if (chosen.some((row) => !row)) throw new NotFoundException('Photo not found');

    const [person] = await this.db.query<{ display_name: string | null }>(
      'select display_name from users where id = $1',
      [userId],
    );
    const photos = await Promise.all((chosen as PhotoRow[]).map((row) => this.bytes(row)));
    return drawYearPicture(
      {
        name: firstName(person?.display_name),
        photos: wrap.photos,
        films: wrap.films,
        albums: wrap.albumsSent,
        people: wrap.people.total,
      },
      photos,
    );
  }

  /**
   * Posts the picture to the feed. It becomes a file of the person's own
   * first, like any photograph they post, so it can be edited, deleted and
   * counted the same way.
   */
  async share(userId: string, fileKeys: string[], caption?: string): Promise<{ showcaseId: string }> {
    const picture = await this.picture(userId, fileKeys);
    await this.quota.assertCanStore(userId, picture.length);

    const key = `users/${userId}/misc/${YEAR}/12/${randomUUID()}.jpg`;
    await this.storage.putDerived(key, picture, 'image/jpeg');
    try {
      await this.quota.recordFile(userId, {
        key,
        sizeBytes: picture.length,
        contentType: 'image/jpeg',
        scope: 'misc',
        originalName: `My ${YEAR} on Virgo.jpg`,
      });
      const showcase = await this.showcases.create(userId, {
        fileKeys: [key],
        caption,
        publish: true,
      });
      return { showcaseId: showcase.id };
    } catch (error) {
      // Not posted, so nothing should be left counting toward their storage.
      await this.storage.deleteObject(userId, key).catch((err: unknown) => {
        this.logger.warn(`Could not remove an unposted year picture ${key}: ${String(err)}`);
      });
      throw error;
    }
  }

  private async read(userId: string): Promise<YearWrap> {
    // One after another, not at once: at midnight every open app asks, and
    // each of these holds one of the pool's connections while it runs.
    const months = await this.db.query<{ year: number; month: number; photos: number; films: number }>(
      `with ${MINE}
       select extract(year from at)::int as year, extract(month from at)::int as month,
              count(*) filter (where is_photo)::int as photos,
              count(*) filter (where not is_photo)::int as films
         from mine group by 1, 2`,
      [userId],
    );
    const photos = months.reduce((sum, m) => sum + m.photos, 0);
    const films = months.reduce((sum, m) => sum + m.films, 0);

    // Old photographs added this year count as added, but were not this
    // year's months.
    const thisYear = months
      .filter((m) => m.year === YEAR && m.photos > 0)
      .sort((a, b) => b.photos - a.photos || b.month - a.month);
    // One month alone is not the biggest of anything.
    const top = thisYear.length > 1 ? thisYear[0] : null;

    const choices = photos > 0 ? await this.choices(userId) : [];
    const pictures = top ? await this.monthPictures(userId, top.month) : [];
    const albums = await this.albums(userId);
    const people = await this.people(userId);
    const [newcomer] = await this.db.query<{ joined: boolean }>(
      `select created_at >= timestamptz '${YEAR}-12-01 00:00+08' and created_at < ${UNTIL} as joined
         from users where id = $1`,
      [userId],
    );

    return {
      year: YEAR,
      joinedMonth: newcomer?.joined ? 12 : null,
      photos,
      films,
      albumsSent: albums.sent,
      people,
      topMonth: top ? { month: top.month, photos: top.photos, pictures } : null,
      biggestAlbum: albums.biggest,
      choices,
    };
  }

  /**
   * What to make the clip from: photographs already on the profile first,
   * since those the person has chosen to show, then album covers, then one
   * from each album in turn so a single shoot does not fill it.
   */
  private async choices(userId: string): Promise<YearPhoto[]> {
    const rows = await this.db.query<PhotoRow>(
      `with ${MINE},
       tiered as (
         select m.*,
                case
                  when m.key in (select si.file_key from showcase_items si
                                  where si.user_id = $1 and si.file_key is not null)
                    or m.key in (select pi.file_key from portfolio_items pi
                                  where pi.user_id = $1 and pi.file_key is not null) then 0
                  when m.key in (select a.cover_key from albums a where a.id = m.album_id) then 1
                  else 2
                end as tier
           from mine m
          where m.is_photo and m.thumb_key is not null
       ),
       turns as (
         select t.*, row_number() over (partition by tier, album_id order by at desc, key) as turn
           from tiered t
       )
       select ${PHOTO} from turns order by tier, turn, at desc, key limit 24`,
      [userId],
    );
    return this.present(rows);
  }

  private async monthPictures(userId: string, month: number): Promise<YearPhoto[]> {
    const rows = await this.db.query<PhotoRow>(
      `with ${MINE},
       turns as (
         select m.*, row_number() over (partition by album_id order by at desc, key) as turn
           from mine m
          where m.is_photo and m.thumb_key is not null
            and extract(year from m.at) = ${YEAR} and extract(month from m.at) = $2
       )
       select ${PHOTO} from turns order by turn, at desc, key limit 3`,
      [userId, month],
    );
    return this.present(rows);
  }

  /**
   * Their own albums that went to a client this year, and the largest of
   * them. An album in somebody else's workspace is left out even when this
   * person made its link: they may since have lost access to it.
   */
  private async albums(
    userId: string,
  ): Promise<{ sent: number; biggest: YearWrap['biggestAlbum'] }> {
    const rows = await this.db.query<
      Omit<PhotoRow, 'key' | 'thumb_key' | 'revision'> & {
        name: string;
        items: number;
        sent: number;
        key: string | null;
        thumb_key: string | null;
        revision: number | null;
      }
    >(
      `with ${MINE},
       sent as (
         select a.id, a.name, a.cover_key
           from albums a
           join workspaces w on w.id = a.workspace_id and w.user_id = $1
          where ${LIVE_ALBUM('a')}
            and exists (select 1 from album_share_links l
                         where l.album_id = a.id and l.purpose = 'client'
                           and l.created_at >= ${FROM} and l.created_at < ${UNTIL})
       ),
       sized as (
         select s.id, s.name, s.cover_key, (select count(*) from mine m where m.album_id = s.id)::int as items
           from sent s
       )
       select z.name, z.items, (select count(*) from sent)::int as sent, p.*
         from sized z
         left join lateral (
           select ${PHOTO} from mine m
            where m.album_id = z.id and m.is_photo and m.thumb_key is not null
            order by (m.key = z.cover_key) is true desc, m.at desc, m.key
            limit 1
         ) p on true
        order by z.items desc, z.id
        limit 1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return { sent: 0, biggest: null };
    const picture =
      row.key && row.thumb_key ? await this.present([row as unknown as PhotoRow]) : [];
    return {
      sent: row.sent,
      biggest: row.items > 0 ? { name: row.name, items: row.items, picture: picture[0] ?? null } : null,
    };
  }

  /**
   * The people they worked with on Virgo: shared workspaces and agreed jobs,
   * from either side. Never a client, never anybody either has blocked, and
   * nobody whose account is closed off.
   */
  private async people(userId: string): Promise<YearWrap['people']> {
    const rows = await this.db.query<{
      id: string;
      name: string | null;
      avatar_url: string | null;
      total: number;
    }>(
      `with met as (
         select c.collaborator_user_id as id, c.created_at as at from collaborators c
          where c.user_id = $1 and c.status = 'accepted' and c.role <> 'client'
         union all
         select c.user_id, c.created_at from collaborators c
          where c.collaborator_user_id = $1 and c.status = 'accepted' and c.role <> 'client'
         union all
         select case when b.poster_id = $1 then b.creative_id else b.poster_id end, b.locked_at
           from job_bookings b
          where (b.poster_id = $1 or b.creative_id = $1)
            and b.locked_at is not null and b.cancelled_at is null
       ),
       once as (
         select id, max(at) as at from met
          where id is not null and id <> $1 and at >= ${FROM} and at < ${UNTIL}
          group by id
       )
       select u.id, u.display_name as name, u.avatar_url, count(*) over ()::int as total
         from once o join users u on u.id = o.id
        where not ${blockedBetween('$1', 'u.id')}
          and not ${suspendedAccount('u.id')}
          and (u.disabled_until is null or u.disabled_until <= now())
        order by (u.avatar_url is not null) desc, o.at desc, u.id
        limit 6`,
      [userId],
    );
    return {
      total: rows[0]?.total ?? 0,
      faces: rows.map((row) => ({
        id: row.id,
        name: row.name?.trim() || 'Someone',
        avatarUrl: row.avatar_url,
      })),
    };
  }

  private async present(rows: PhotoRow[]): Promise<YearPhoto[]> {
    const thumbs = await this.storage.mediaUrls(
      rows.map((row) => row.thumb_key),
      DISPLAY_URL_TTL_SECONDS,
      undefined,
      rows.map((row) => row.revision),
    );
    return rows.flatMap((row, i) => {
      const thumbUrl = thumbs[i];
      if (!thumbUrl) return [];
      const copies = this.mediaLink.displaySources(
        row.key,
        row.display_widths,
        DISPLAY_URL_TTL_SECONDS,
        row.revision,
      );
      const copy = copies.find((source) => source.width >= SCREEN_WIDTH) ?? copies.at(-1);
      return [
        {
          fileKey: row.key,
          url: copy?.url ?? thumbUrl,
          thumbUrl,
          blurDataUrl: row.blur_data_url,
          width: row.width_px,
          height: row.height_px,
        },
      ];
    });
  }

  /** A copy big enough to print at 600px: never the original, which can be a 60 MB RAW. */
  private async bytes(row: PhotoRow): Promise<Buffer> {
    const width = [...(row.display_widths ?? [])].sort((a, b) => a - b).find((w) => w >= SCREEN_WIDTH);
    const copy = width ? await this.mediaLink.readRendition(displayKeyFor(row.key, width)) : null;
    if (copy) return copy;
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of await this.storage.readStream(row.thumb_key)) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      this.logger.warn(`Year picture could not read ${row.thumb_key}: ${String(error)}`);
      throw new ServiceUnavailableException(
        'One of those photos could not be read just now. Try again, or choose another.',
      );
    }
  }
}
