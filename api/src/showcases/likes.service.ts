import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { blockedBetween } from '../safety/block-sql';
import { connectedTo, ShowcasesService } from './showcases.service';

/**
 * Likes.
 *
 * The light half of the pair. Keeping asks somebody to choose a shelf and say
 * why; a like costs one tap. Both exist because they say different things, and
 * a feed with only one of them either collects no signal or collects no taste.
 *
 * Liking your own work is allowed, unlike keeping it. Keeping is refused
 * because kept_count orders the feed and self-keeping would be a promotion
 * lever; likes rank nothing, and refusing somebody their own post is a
 * surprise with nothing behind it.
 */
/** How many of the people who liked a post a card names or shows. */
const NAMED_LIKERS = 3;

/** Somebody who liked a post, as its card names them. */
export interface Liker {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
}

@Injectable()
export class LikesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly showcases: ShowcasesService,
  ) {}

  /**
   * Like it, and answer with the count as it now stands.
   *
   * Read as the viewer first, so everything that hides a showcase — unpublished,
   * taken down, connections-only, a block either way — also stops it being
   * liked. Without that, a like is a way to confirm something exists that you
   * were not allowed to see.
   */
  async like(userId: string, showcaseId: string): Promise<{ likeCount: number; liked: boolean }> {
    await this.showcases.one(userId, showcaseId);
    await this.db.query(
      `insert into showcase_likes (showcase_id, user_id) values ($1, $2)
       on conflict (showcase_id, user_id) do nothing`,
      [showcaseId, userId],
    );
    return this.state(userId, showcaseId);
  }

  /**
   * Take it back.
   *
   * The delete asks no visibility: unliking something you can no longer see
   * must still work, or a showcase that went connections-only would leave a
   * like you had no way to remove. The count is another matter. It is read
   * as the viewer, as like() reads it, and something they may not see
   * answers 0: any id used to come back with its like count, which told a
   * blocked or unconnected account the post existed and how it was doing.
   */
  async unlike(userId: string, showcaseId: string): Promise<{ likeCount: number; liked: boolean }> {
    await this.db.query(
      'delete from showcase_likes where showcase_id = $1 and user_id = $2',
      [showcaseId, userId],
    );
    const visible = await this.showcases.one(userId, showcaseId).then(
      () => true,
      (err: unknown) => {
        if (err instanceof NotFoundException) return false;
        throw err;
      },
    );
    if (!visible) return { likeCount: 0, liked: false };
    return this.state(userId, showcaseId);
  }

  /**
   * Which of these the viewer has liked.
   *
   * One lookup for a whole feed page, so a card draws its heart in the right
   * state without a query each.
   */
  async likedAmong(userId: string, showcaseIds: string[]): Promise<string[]> {
    if (showcaseIds.length === 0) return [];
    const rows = await this.db.query<{ showcase_id: string }>(
      `select showcase_id from showcase_likes
        where user_id = $1 and showcase_id = any($2::uuid[])`,
      [userId, showcaseIds],
    );
    return rows.map((r) => r.showcase_id);
  }

  /**
   * A few of the people who liked each of these, people the viewer is
   * connected to first: "Liked by Ana Reyes and 128 others".
   *
   * Never the viewer, whose own like the card already knows about, and never
   * anybody across a block, suspended or paused. Those stay in the count, as
   * they always have; they are only not named.
   */
  async likersAmong(viewerId: string, showcaseIds: string[]): Promise<Map<string, Liker[]>> {
    const likers = new Map<string, Liker[]>();
    if (showcaseIds.length === 0) return likers;
    const rows = await this.db.query<{
      showcase_id: string;
      id: string;
      display_name: string | null;
      handle: string | null;
      avatar_url: string | null;
    }>(
      `select s.id as showcase_id, l.id, l.display_name, l.handle, l.avatar_url
         from unnest($1::uuid[]) as s(id)
        cross join lateral (
          select u.id, u.display_name, u.avatar_url,
                 -- Only once the profile is published, as everywhere else.
                 case when u.public_profile then u.handle end as handle,
                 ${connectedTo('$2', 'sl.user_id')} as connected,
                 sl.created_at
            from showcase_likes sl
            join users u on u.id = sl.user_id
           where sl.showcase_id = s.id
             and sl.user_id <> $2
             and u.suspended_at is null
             and (u.disabled_until is null or u.disabled_until <= now())
             and not ${blockedBetween('$2', 'sl.user_id')}
           order by connected desc, sl.created_at desc, u.id
           limit $3
        ) l
        order by s.id, l.connected desc, l.created_at desc, l.id`,
      [showcaseIds, viewerId, NAMED_LIKERS],
    );
    for (const row of rows) {
      const liker: Liker = {
        id: row.id,
        displayName: row.display_name ?? 'Someone',
        handle: row.handle,
        avatarUrl: row.avatar_url,
      };
      const list = likers.get(row.showcase_id);
      if (list) list.push(liker);
      else likers.set(row.showcase_id, [liker]);
    }
    return likers;
  }

  /** The count the trigger has just recomputed, and whether this viewer is in it. */
  private async state(
    userId: string,
    showcaseId: string,
  ): Promise<{ likeCount: number; liked: boolean }> {
    const row = await this.db.queryOne<{ like_count: number; liked: boolean }>(
      `select s.like_count,
              exists (
                select 1 from showcase_likes l
                 where l.showcase_id = s.id and l.user_id = $2
              ) as liked
         from showcases s where s.id = $1`,
      [showcaseId, userId],
    );
    return { likeCount: Number(row?.like_count ?? 0), liked: row?.liked ?? false };
  }
}
