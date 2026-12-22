import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { positionOf } from '../discover/position-sql';
import { CommentsService, type Comment } from './comments.service';
import { LikesService, type Liker } from './likes.service';
import { ShelvesService } from './shelves.service';
import {
  CONNECTED_TO_AUTHOR,
  decodeShowcaseCursor,
  encodeShowcaseCursor,
  liveFor,
  ShowcasesService,
  type Showcase,
  type ShowcaseRow,
} from './showcases.service';

/**
 * The feed.
 *
 * Signed in, and deliberately so for now. An open-web feed needs media that is
 * not behind a signed url — the renditions would have to move to the public
 * bucket with permanent CDN addresses, the way avatars and covers already work,
 * because a cacheable public page cannot have credentials in its image urls.
 * That is a storage migration with a backfill behind it. The feed people scroll
 * inside the app needs none of it, so it is not waiting on it.
 *
 * Three scopes, and none is personalised yet. "Everyone" is everything public,
 * newest first; "Connections" is the same from people you are actually
 * connected to; "Near" is the same from people around you. Each can be
 * narrowed to a kind of work, or to one person's posts. Ranking on what people kept is the obvious next step — the
 * count is maintained and indexed for it — but a feed that claims to be picked
 * for you while ordering by time is a feed that lies, so it orders by time and
 * says so.
 */

export type FeedScope = 'everyone' | 'connections' | 'near';

/**
 * The kinds of work the feed can be narrowed to, and what a post may call
 * itself to be in one.
 *
 * `category` is free text up to forty characters. The apps offer a short list
 * to choose from, so these are the words on those lists (and their plurals),
 * lower-cased. A post called something else is in the feed, but in no kind.
 * Films are told by what the post holds, not by what it was called.
 */
const KIND_WORDS = {
  weddings: ['wedding', 'weddings', 'prenup', 'prenups'],
  portraits: ['portrait', 'portraits'],
  events: ['event', 'events', 'debut', 'debuts'],
  food: ['food'],
  products: ['product', 'products', 'commercial'],
} as const;

export const FEED_KINDS = ['weddings', 'portraits', 'events', 'food', 'products', 'films'] as const;
export type FeedKind = (typeof FEED_KINDS)[number];

const isKind = (kind: string | undefined): kind is FeedKind =>
  FEED_KINDS.includes(kind as FeedKind);

export interface FeedKindCover {
  kind: FeedKind;
  /** The newest post's cover, small. Null when nobody has posted one. */
  coverUrl: string | null;
}

/** How far "near you" reaches, which is where Nearby itself starts. */
const NEAR_KM = 50;

export interface FeedItem extends Showcase {
  maker: {
    id: string;
    displayName: string;
    handle: string | null;
    avatarUrl: string | null;
    title: string | null;
  };
  /** Whether this viewer already has it on a shelf, so the button draws right. */
  keptByMe: boolean;
  likedByMe: boolean;
  /** A few of the people who liked it, connections first. Never the viewer. */
  likedBy: Liker[];
  /** The end of its conversation: the newest comments, and their last answer. */
  commentPreview: Comment[];
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  /**
   * Only on a "near" page: the place it was measured from, or null when there
   * is nowhere to measure from — which is not the same as nobody being near,
   * and the app asks for a town rather than saying so.
   */
  near?: { place: string | null } | null;
}

export interface FeedQuery {
  scope?: FeedScope;
  /** One of FEED_KINDS. Anything else narrows nothing. */
  kind?: string;
  /** One person's posts. */
  makerId?: string;
  /** Only posts newer than this, for what is new from them. */
  since?: string;
  cursor?: string;
  limit?: number;
}

/** Enough to scroll, few enough that one page is one round trip of thumbnails. */
const PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 30;

interface MakerRow extends ShowcaseRow {
  /** published_at as Postgres prints it, microseconds and all, for the cursor. */
  cursor_at: string;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  user_title: string | null;
}

/*
 * Keyset, not offset. A feed people post to while it is being read renumbers
 * every offset under them, which shows the same showcase twice and skips
 * another; a cursor on (published_at, id) cannot. See encodeShowcaseCursor for
 * why the time travels as Postgres's own text.
 */

/** Your own, anything for everyone, and what a connection showed connections. */
const MEANT_FOR_VIEWER = `(s.user_id = $2 or s.visibility = 'public' or ${CONNECTED_TO_AUTHOR})`;

/** That a post `s` is of this kind. */
function kindSql(kind: FeedKind): string {
  if (kind === 'films') {
    // The piece's own copy says what it is once it has been made; its album
    // file says while it still exists. The same two hydrate() reads.
    return `exists (
            select 1 from showcase_items i
              left join user_files f on f.key = i.file_key and f.user_id = i.user_id
             where i.showcase_id = s.id
               and (i.kind = 'video' or (i.kind is null and f.content_type like 'video/%'))
          )`;
  }
  // Words from the list above, never from a request.
  const words = KIND_WORDS[kind].map((word) => `'${word}'`).join(', ');
  return `lower(btrim(s.category)) in (${words})`;
}

/**
 * That a post's maker `u` is within NEAR_KM of a point.
 *
 * By where Nearby has them, and nobody who hides from it: somebody who chose
 * not to be found by place is not found by place here either. Not the viewer:
 * your own posts are in every other feed, and are not near you.
 */
function nearSql(lat: string, lon: string): string {
  return `s.user_id <> $2
          and not u.nearby_hidden
          and exists (
            select 1 from (${positionOf('u')}) pos
             where pos.lat is not null and pos.lon is not null
               and 6371 * acos(
                     least(1, greatest(-1,
                       cos(radians(${lat}::float8)) * cos(radians(pos.lat))
                         * cos(radians(pos.lon) - radians(${lon}::float8))
                       + sin(radians(${lat}::float8)) * sin(radians(pos.lat))
                     ))
                   ) <= ${NEAR_KM}
          )`;
}

@Injectable()
export class FeedService {
  constructor(
    private readonly db: DatabaseService,
    private readonly showcases: ShowcasesService,
    private readonly shelves: ShelvesService,
    private readonly likes: LikesService,
    private readonly comments: CommentsService,
  ) {}

  async page(viewerId: string, opts: FeedQuery = {}): Promise<FeedPage> {
    const scope = opts.scope ?? 'everyone';
    const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const after = decodeShowcaseCursor(opts.cursor);

    // $1 published_at cursor, $2 viewer, $3 id cursor, $4 limit.
    // $2 is named `$2` because CONNECTED_TO_AUTHOR and blockedBetween are written
    // against that position; keep it second. What narrows the page is added
    // after those four, as it is asked for.
    const params: unknown[] = [after?.at ?? null, viewerId, after?.id ?? null, limit + 1];
    const bind = (value: unknown) => `$${params.push(value)}`;
    const narrowed: string[] = [];

    let near: FeedPage['near'];
    if (scope === 'near') {
      const here = await this.positionOf(viewerId);
      if (!here) return { items: [], nextCursor: null, near: null };
      near = { place: here.place };
      narrowed.push(nearSql(bind(here.lat), bind(here.lon)));
    }
    if (isKind(opts.kind)) narrowed.push(kindSql(opts.kind));
    if (opts.makerId) narrowed.push(`s.user_id = ${bind(opts.makerId)}::uuid`);
    // To the millisecond, as CirclesService counts them, so what it calls new
    // is what this returns.
    if (opts.since) {
      narrowed.push(`date_trunc('milliseconds', s.published_at) > ${bind(opts.since)}::timestamptz`);
    }

    const rows = await this.db.query<MakerRow>(
      `select s.*, s.published_at::text as cursor_at,
              u.display_name, u.avatar_url, u.title as user_title,
              -- A handle is only a link once the profile is published: /profiles/:handle
              -- and hire both refuse an unpublished one, so handing it out made the
              -- avatar and Hire lead to "Profile not found".
              case when u.public_profile then u.handle end as handle
         from showcases s
         join users u on u.id = s.user_id
        where ${liveFor('$2')}
          -- Your own work is IN the feed. It was left out at first, on the
          -- reasoning that your own work is not inspiration and is already on
          -- your profile — which reads as a bug the moment you post something
          -- and land on a feed without it, and reads as a broken feature while
          -- few enough people have posted that yours was the only one there.
          -- Every feed anybody has used shows them their own posts.
          and ${
            scope === 'connections'
              ? `(s.user_id = $2 or ${CONNECTED_TO_AUTHOR})`
              : MEANT_FOR_VIEWER
          }
          ${narrowed.map((sql) => `and ${sql}`).join('\n          ')}
          and ($1::timestamptz is null
               or (s.published_at, s.id) < ($1::timestamptz, $3::uuid))
        order by s.published_at desc, s.id desc
        limit $4`,
      params,
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const showcases = await this.showcases.hydrate(page, false);
    const ids = showcases.map((s) => s.id);
    // Each asked once for the page rather than once per card.
    const [keptIds, likedIds, likers, previews] = await Promise.all([
      this.shelves.keptAmong(viewerId, ids),
      this.likes.likedAmong(viewerId, ids),
      this.likes.likersAmong(
        viewerId,
        showcases.filter((s) => s.likeCount > 0).map((s) => s.id),
      ),
      this.comments.previews(viewerId, showcases),
    ]);
    const kept = new Set(keptIds);
    const liked = new Set(likedIds);

    const items: FeedItem[] = [];
    for (let i = 0; i < showcases.length; i++) {
      const showcase = showcases[i];
      // A showcase whose every piece lost its web copy has nothing to draw.
      // Dropped here rather than rendered as a gap, the same rule the public
      // portfolio read uses.
      if (showcase.pieces.length === 0) continue;
      const row = page[i];
      items.push({
        ...showcase,
        maker: {
          id: row.user_id,
          displayName: row.display_name ?? 'Someone',
          handle: row.handle,
          avatarUrl: row.avatar_url,
          title: row.user_title,
        },
        keptByMe: kept.has(showcase.id),
        likedByMe: liked.has(showcase.id),
        likedBy: likers.get(showcase.id) ?? [],
        commentPreview: previews.get(showcase.id) ?? [],
      });
    }

    // The cursor comes from the last row READ, not the last row returned, so a
    // page whose items were all dropped still moves forward instead of handing
    // back the same cursor for ever.
    const last = page[page.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? encodeShowcaseCursor(last.cursor_at, last.id) : null,
      ...(near !== undefined ? { near } : {}),
    };
  }

  /**
   * Each kind of work with a picture of it: the cover of its newest post, so
   * the list of kinds shows the work rather than naming it.
   *
   * Only posts for everyone. This is a sample of what is on Virgo, and a set
   * somebody shared with their connections is not one, even to a connection.
   */
  async kinds(viewerId: string): Promise<FeedKindCover[]> {
    const rows = await this.db.query<ShowcaseRow & { kind: FeedKind }>(
      FEED_KINDS.map(
        (kind) => `(select '${kind}'::text as kind, s.*
           from showcases s
           join users u on u.id = s.user_id
          where ${liveFor('$1')}
            and s.visibility = 'public'
            and ${kindSql(kind)}
          order by s.published_at desc, s.id desc
          limit 1)`,
      ).join('\n         union all\n         '),
      [viewerId],
    );
    // One post can lead two kinds (a wedding film), and is read once.
    const posts = [...new Map(rows.map((row) => [row.id, row])).values()];
    const covers = new Map(
      (await this.showcases.hydrate(posts, false)).map((s) => [s.id, s.pieces[0]?.url ?? null]),
    );
    const newest = new Map(rows.map((row) => [row.kind, row.id]));
    return FEED_KINDS.map((kind) => ({
      kind,
      coverUrl: covers.get(newest.get(kind) ?? '') ?? null,
    }));
  }

  /** Where the viewer is, as Nearby has it. Null when nothing places them. */
  private async positionOf(
    viewerId: string,
  ): Promise<{ lat: number; lon: number; place: string | null } | null> {
    const row = await this.db.queryOne<{
      lat: number | null;
      lon: number | null;
      place: string | null;
    }>(
      `select pos.lat, pos.lon, pos.place
         from users u
        cross join lateral (${positionOf('u')}) pos
        where u.id = $1`,
      [viewerId],
    );
    if (row?.lat == null || row.lon == null) return null;
    return { lat: row.lat, lon: row.lon, place: row.place };
  }
}
