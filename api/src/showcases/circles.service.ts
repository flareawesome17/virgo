import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { connectedTo, liveFor } from './showcases.service';

/**
 * The faces along the top of the feed: your connections who have posted, and
 * which of them have posted since you last looked.
 */

export interface FeedCircle {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  title: string | null;
  /** When their newest post went out. */
  latestAt: string;
  /** Posts newer than `newSince`. None is a grey ring, not a missing face. */
  newCount: number;
  /** What counted as new: hand it back as `since` to read only those. */
  newSince: string;
}

/** How far somebody has read, for one maker. */
export interface FeedLook {
  id: string;
  /** When the newest post of theirs they saw went out. */
  at: string;
}

const MAX_CIRCLES = 30;

/**
 * How far back counts as new for somebody whose posts were never looked at.
 * Without an end to it, every connection you have ever made would be ringed
 * on the first day this exists.
 */
const NEW_FOR_DAYS = 14;

@Injectable()
export class CirclesService {
  constructor(private readonly db: DatabaseService) {}

  /** New posts first, then whoever posted last. */
  async list(viewerId: string): Promise<FeedCircle[]> {
    const rows = await this.db.query<{
      id: string;
      display_name: string | null;
      handle: string | null;
      avatar_url: string | null;
      title: string | null;
      latest_at: Date | string;
      new_since: Date | string;
      new_count: number;
    }>(
      `select u.id, u.display_name, u.avatar_url, u.title,
              case when u.public_profile then u.handle end as handle,
              posts.latest_at, look.new_since, posts.new_count
         from friends f
         join users u on u.id = f.friend_user_id
         left join feed_looks l on l.user_id = $1 and l.maker_id = u.id
        cross join lateral (
          select coalesce(l.seen_at, now() - interval '${NEW_FOR_DAYS} days') as new_since
        ) look
        cross join lateral (
          select max(s.published_at) as latest_at,
                 -- To the millisecond, which is as finely as a client can say
                 -- what it has seen. Compared whole, a post seen a moment ago
                 -- was newer than itself.
                 count(*) filter (
                   where date_trunc('milliseconds', s.published_at) > look.new_since
                 )::int as new_count
            from showcases s
           where s.user_id = u.id
             and ${liveFor('$1')}
        ) posts
        where f.user_id = $1
          and ${connectedTo('$1', 'f.friend_user_id')}
          and posts.latest_at is not null
        order by (posts.new_count > 0) desc, posts.latest_at desc, u.id
        limit ${MAX_CIRCLES}`,
      [viewerId],
    );
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name ?? 'Someone',
      handle: r.handle,
      avatarUrl: r.avatar_url,
      title: r.title,
      latestAt: iso(r.latest_at),
      newSince: iso(r.new_since),
      newCount: Number(r.new_count),
    }));
  }

  /**
   * Notes how far somebody has read.
   *
   * Only ever moves forward, so two windows reading at different places
   * cannot bring a ring back; never past now, so a clock that is ahead cannot
   * hide a post that has not gone out yet; and only for people they are
   * connected to, since nobody else has a circle.
   */
  async seen(viewerId: string, looks: FeedLook[]): Promise<void> {
    if (looks.length === 0) return;
    await this.db.query(
      `insert into feed_looks (user_id, maker_id, seen_at)
       select $1::uuid, m.id, least(max(m.at), now())
         from unnest($2::uuid[], $3::timestamptz[]) as m(id, at)
        where ${connectedTo('$1::uuid', 'm.id')}
        group by m.id
       on conflict (user_id, maker_id)
         do update set seen_at = greatest(feed_looks.seen_at, excluded.seen_at)`,
      [viewerId, looks.map((l) => l.id), looks.map((l) => l.at)],
    );
  }
}

const iso = (v: Date | string): string =>
  v instanceof Date ? v.toISOString() : new Date(v).toISOString();
