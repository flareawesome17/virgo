import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { blockedBetween } from '../safety/block-sql';
import {
  decodeShowcaseCursor,
  encodeShowcaseCursor,
  ShowcasesService,
} from './showcases.service';

/**
 * Comments on a showcase.
 *
 * `allow_comments` has been on showcases since 071 with nothing behind it.
 * This is what it was describing.
 */

export interface Comment {
  id: string;
  /**
   * The comment this one answers, or null when it stands on its own. One
   * level only: an answer to an answer hangs off the same comment, so a
   * thread never walks off the right-hand side of a phone.
   */
  parentId: string | null;
  body: string;
  createdAt: string;
  author: {
    id: string;
    displayName: string;
    handle: string | null;
    avatarUrl: string | null;
  };
  /** Whether this viewer may remove it: their own, or on their own showcase. */
  canRemove: boolean;
  likeCount: number;
  likedByMe: boolean;
}

const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

/** Answers sent under one comment: the newest, so a new one always shows. */
const MAX_REPLIES = 100;

/** What a card in the feed carries: the last of the conversation, not all of it. */
const PREVIEW_COMMENTS = 2;
const PREVIEW_REPLIES = 1;

interface CommentRow {
  id: string;
  parent_id: string | null;
  showcase_id: string;
  body: string;
  created_at: Date | string;
  cursor_at: string;
  like_count: number;
  liked_by_me: boolean;
  author_id: string;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
}

/** One comment as `$2` reads it, over showcase_comments `c` and its author `u`. */
const COMMENT_COLUMNS = `c.id, c.parent_id, c.showcase_id, c.body, c.created_at,
              c.created_at::text as cursor_at, c.like_count,
              exists (
                select 1 from showcase_comment_likes cl
                 where cl.comment_id = c.id and cl.user_id = $2
              ) as liked_by_me,
              u.id as author_id, u.display_name, u.avatar_url,
              -- A handle is only a link once the profile is published: /profiles/:handle
              -- and hire both refuse an unpublished one, so handing it out made the
              -- avatar and Hire lead to "Profile not found".
              case when u.public_profile then u.handle end as handle`;

/**
 * Somebody you have blocked, or who blocked you, is not in the thread: being
 * blocked has to look like the other person not being there, and a comment is
 * them being there.
 */
export const COMMENT_SHOWN = `not ${blockedBetween('$2', 'c.user_id')}
          and u.suspended_at is null`;

const presentComment = (r: CommentRow, viewerId: string, mine: boolean): Comment => ({
  id: r.id,
  parentId: r.parent_id,
  body: r.body,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  author: {
    id: r.author_id,
    displayName: r.display_name ?? 'Someone',
    handle: r.handle,
    avatarUrl: r.avatar_url,
  },
  // Your own, or anything on a showcase of yours: your post, your space.
  canRemove: r.author_id === viewerId || mine,
  likeCount: Number(r.like_count ?? 0),
  likedByMe: r.liked_by_me ?? false,
});

/** A page of the thread, oldest first within it. */
export interface CommentPage {
  data: Comment[];
  allowed: boolean;
  /** Where the comments before these start, or null when these are the first. */
  earlier: string | null;
  /**
   * What was just said, on the answer to saying it. An answer to a comment
   * from further back is not on the newest page, and an app that could not
   * find it there would have to take it off the screen again.
   */
  added?: Comment;
  /**
   * How many there are on the post in all. Taking a comment out takes the
   * answers to it as well, and only the server knows how many that was.
   */
  total?: number;
}

export interface CommentLikeState {
  likeCount: number;
  liked: boolean;
}

/** The comment, not the post: each app words the two differently. */
export const commentGone = () =>
  new NotFoundException({
    statusCode: 404,
    error: 'Not Found',
    code: 'COMMENT_GONE',
    message: 'That comment is no longer there.',
  });

@Injectable()
export class CommentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly showcases: ShowcasesService,
  ) {}

  /**
   * One thread, the newest page of it, read oldest first.
   *
   * It was the oldest 30 and nothing more: past the thirtieth, a new comment
   * never appeared, so people posted it again. Now the newest come back, and
   * `before` (the page's `earlier`) reaches back from there.
   *
   * Reads the showcase as the viewer first, so a post they cannot see has no
   * readable thread either — otherwise the comments are a way to learn what a
   * post they were not shown is about.
   *
   * Turning comments off hides the thread rather than deleting it. The author
   * can turn it back on and everything is still there; taking somebody's words
   * away because a switch was flipped would be a worse answer than not showing
   * them for now. The showcase's own author still sees them, so the switch is
   * not a way to lose track of what was said.
   *
   * With `threads`, a page is of comments that stand on their own, and each is
   * followed by its answers. Without it every comment and answer comes back in
   * the order it was written, which is what an app from before replies draws:
   * it sees them all, and simply does not know which answer which.
   */
  async list(
    viewerId: string,
    showcaseId: string,
    opts: { limit?: number; before?: string; threads?: boolean } = {},
  ): Promise<CommentPage> {
    const showcase = await this.showcases.one(viewerId, showcaseId);
    const mine = showcase.userId === viewerId;
    if (!showcase.allowComments && !mine) return { data: [], allowed: false, earlier: null };

    const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const before = decodeShowcaseCursor(opts.before);
    const newestFirst = await this.db.query<CommentRow>(
      `select ${COMMENT_COLUMNS}
         from showcase_comments c
         join users u on u.id = c.user_id
        where c.showcase_id = $1
          and ${COMMENT_SHOWN}
          ${opts.threads ? 'and c.parent_id is null' : ''}
          and ($4::timestamptz is null or (c.created_at, c.id) < ($4::timestamptz, $5::uuid))
        order by c.created_at desc, c.id desc
        limit $3`,
      [showcaseId, viewerId, limit + 1, before?.at ?? null, before?.id ?? null],
    );

    const hasEarlier = newestFirst.length > limit;
    const rows = (hasEarlier ? newestFirst.slice(0, limit) : newestFirst).reverse();
    const first = rows[0];

    const ordered = opts.threads ? await this.withReplies(viewerId, rows, MAX_REPLIES) : rows;

    return {
      allowed: showcase.allowComments,
      earlier: hasEarlier && first ? encodeShowcaseCursor(first.cursor_at, first.id) : null,
      data: ordered.map((r) => presentComment(r, viewerId, mine)),
      total: showcase.commentCount,
    };
  }

  /** Each comment followed by its answers, oldest first within each. */
  private async withReplies(
    viewerId: string,
    comments: CommentRow[],
    perComment: number,
  ): Promise<CommentRow[]> {
    if (comments.length === 0) return comments;
    const replies = await this.db.query<CommentRow>(
      `select r.*
         from unnest($1::uuid[]) as t(id)
        cross join lateral (
          select ${COMMENT_COLUMNS}
            from showcase_comments c
            join users u on u.id = c.user_id
           where c.parent_id = t.id
             and ${COMMENT_SHOWN}
           order by c.created_at desc, c.id desc
           limit $3
        ) r
        order by r.created_at, r.id`,
      [comments.map((c) => c.id), viewerId, perComment],
    );
    const byParent = new Map<string, CommentRow[]>();
    for (const reply of replies) {
      const list = byParent.get(reply.parent_id!);
      if (list) list.push(reply);
      else byParent.set(reply.parent_id!, [reply]);
    }
    return comments.flatMap((c) => [c, ...(byParent.get(c.id) ?? [])]);
  }

  /**
   * The end of each conversation, for a page of the feed: the newest couple of
   * comments on each post and the last answer to each, so a card can show
   * people talking without asking for its thread.
   *
   * Two queries for the page, whatever its size. The caller says which posts
   * the viewer may see; a post with comments off is left out here, except for
   * its own author, as in list().
   */
  async previews(
    viewerId: string,
    showcases: { id: string; userId: string; allowComments: boolean; commentCount: number }[],
  ): Promise<Map<string, Comment[]>> {
    const spoken = showcases.filter(
      (s) => s.commentCount > 0 && (s.allowComments || s.userId === viewerId),
    );
    const previews = new Map<string, Comment[]>();
    if (spoken.length === 0) return previews;

    const newest = await this.db.query<CommentRow>(
      `select r.*
         from unnest($1::uuid[]) as s(id)
        cross join lateral (
          select ${COMMENT_COLUMNS}
            from showcase_comments c
            join users u on u.id = c.user_id
           where c.showcase_id = s.id
             and c.parent_id is null
             and ${COMMENT_SHOWN}
           order by c.created_at desc, c.id desc
           limit $3
        ) r
        order by r.created_at, r.id`,
      [spoken.map((s) => s.id), viewerId, PREVIEW_COMMENTS],
    );
    const mine = new Set(spoken.filter((s) => s.userId === viewerId).map((s) => s.id));
    for (const row of await this.withReplies(viewerId, newest, PREVIEW_REPLIES)) {
      const comment = presentComment(row, viewerId, mine.has(row.showcase_id));
      const list = previews.get(row.showcase_id);
      if (list) list.push(comment);
      else previews.set(row.showcase_id, [comment]);
    }
    return previews;
  }

  /**
   * Say something, or answer something said. Refused when the author has
   * turned comments off.
   *
   * An answer names the comment it is to. That has to be on this post, and
   * from somebody the viewer can see: answering a person who blocked you would
   * put your words under theirs, where they can read them. An answer to an
   * answer is hung off the comment they are both under.
   */
  async add(
    viewerId: string,
    showcaseId: string,
    body: string,
    opts: { parentId?: string; threads?: boolean } = {},
  ): Promise<CommentPage> {
    const showcase = await this.showcases.one(viewerId, showcaseId);
    if (!showcase.allowComments) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'COMMENTS_OFF',
        message: 'Comments are off for this post.',
      });
    }

    const trimmed = body.trim();
    // The column refuses this too; catching it here is what turns a 500 into
    // an answer.
    if (trimmed.length === 0) throw new BadRequestException('Write something first.');

    let said: { id: string }[];
    if (opts.parentId) {
      said = await this.db.query<{ id: string }>(
        `insert into showcase_comments (showcase_id, user_id, body, parent_id)
         select c.showcase_id, $2::uuid, $3::text, coalesce(c.parent_id, c.id)
           from showcase_comments c
           join users u on u.id = c.user_id
          where c.id = $4
            and c.showcase_id = $1
            and ${COMMENT_SHOWN}
         returning id`,
        [showcaseId, viewerId, trimmed, opts.parentId],
      );
      if (said.length === 0) throw commentGone();
    } else {
      said = await this.db.query<{ id: string }>(
        'insert into showcase_comments (showcase_id, user_id, body) values ($1, $2, $3) returning id',
        [showcaseId, viewerId, trimmed],
      );
    }

    const page = await this.list(viewerId, showcaseId, { threads: opts.threads });
    const id = said[0]?.id;
    const added =
      page.data.find((comment) => comment.id === id) ??
      (await this.one(viewerId, id, showcase.userId === viewerId));
    return added ? { ...page, added } : page;
  }

  /**
   * Like one, and answer with how many do.
   *
   * Asked of the thread as the viewer reads it, so a like cannot be used to
   * find out about a comment, or a post, they are not shown.
   */
  async like(viewerId: string, showcaseId: string, commentId: string): Promise<CommentLikeState> {
    const showcase = await this.showcases.one(viewerId, showcaseId);
    if (!showcase.allowComments && showcase.userId !== viewerId) throw commentGone();
    const found = await this.db.query(
      `with shown as (
         select c.id
           from showcase_comments c
           join users u on u.id = c.user_id
          where c.id = $1
            and c.showcase_id = $3
            and ${COMMENT_SHOWN}
       ), liked as (
         insert into showcase_comment_likes (comment_id, user_id)
         select id, $2::uuid from shown
         on conflict (comment_id, user_id) do nothing
       )
       select id from shown`,
      [commentId, viewerId, showcaseId],
    );
    if (found.length === 0) throw commentGone();
    return this.likeState(viewerId, showcaseId, commentId);
  }

  /**
   * Take it back.
   *
   * The delete asks nothing about who may see what: a like must be removable
   * after the post or its author has gone out of view. The count is another
   * matter, and answers 0 for something the viewer may no longer read.
   */
  async unlike(viewerId: string, showcaseId: string, commentId: string): Promise<CommentLikeState> {
    await this.db.query(
      'delete from showcase_comment_likes where comment_id = $1 and user_id = $2',
      [commentId, viewerId],
    );
    const visible = await this.showcases.one(viewerId, showcaseId).then(
      (showcase) => showcase.allowComments || showcase.userId === viewerId,
      (err: unknown) => {
        if (err instanceof NotFoundException) return false;
        throw err;
      },
    );
    if (!visible) return { likeCount: 0, liked: false };
    return this.likeState(viewerId, showcaseId, commentId);
  }

  private async likeState(
    viewerId: string,
    showcaseId: string,
    commentId: string,
  ): Promise<CommentLikeState> {
    const row = await this.db.queryOne<{ like_count: number; liked: boolean }>(
      `select c.like_count,
              exists (
                select 1 from showcase_comment_likes cl
                 where cl.comment_id = c.id and cl.user_id = $2
              ) as liked
         from showcase_comments c
         join users u on u.id = c.user_id
        where c.id = $1
          -- The id in the address has to be this post's: without it, a comment
          -- on a post somebody may not see could be counted through one they may.
          and c.showcase_id = $3
          and ${COMMENT_SHOWN}`,
      [commentId, viewerId, showcaseId],
    );
    return { likeCount: Number(row?.like_count ?? 0), liked: row?.liked ?? false };
  }

  /** One comment, as this viewer reads it. */
  private async one(viewerId: string, id: string | undefined, mine: boolean) {
    if (!id) return undefined;
    const row = await this.db.queryOne<CommentRow>(
      `select ${COMMENT_COLUMNS}
         from showcase_comments c
         join users u on u.id = c.user_id
        where c.id = $1`,
      [id, viewerId],
    );
    return row ? presentComment(row, viewerId, mine) : undefined;
  }

  /**
   * Remove one.
   *
   * Your own, or any on a showcase of yours. Both in the same statement, so a
   * comment that is neither answers the same way as one that does not exist —
   * a 404 either way tells nobody whose it was.
   *
   * Its answers go with it: they were said to something no longer there.
   */
  async remove(
    viewerId: string,
    showcaseId: string,
    commentId: string,
    opts: { threads?: boolean } = {},
  ): Promise<CommentPage> {
    const gone = await this.db.query(
      `delete from showcase_comments c
        using showcases s
        where c.showcase_id = s.id
          and c.id = $1
          and c.showcase_id = $2
          and (c.user_id = $3 or s.user_id = $3)
        returning c.id`,
      [commentId, showcaseId, viewerId],
    );
    if (gone.length === 0) throw new NotFoundException('Comment not found');
    return this.list(viewerId, showcaseId, { threads: opts.threads });
  }
}
