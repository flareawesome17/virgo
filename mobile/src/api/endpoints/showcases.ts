import { api } from '../client';

/**
 * Showcases, the feed, and the shelves people keep other people's work on.
 *
 * A showcase is a post: up to ten photographs, the first of them the cover, and
 * a note on how it was made. Distinct from the portfolio, which is one image or
 * one album per row and points only at your own files — that still exists and
 * still serves every profile.
 */

/**
 * Matches MAX_SHOWCASE_ITEMS on the server: photographs per post. A film is a
 * post of its own — one film and nothing else (SHOWCASE_FILM_ALONE).
 */
export const MAX_SHOWCASE_ITEMS = 20;

/**
 * Whether a set of pieces may be posted together: any number of photographs
 * up to the limit, or exactly one film on its own.
 */
export function canPostTogether(kinds: ('image' | 'video')[]): boolean {
  if (kinds.length === 0 || kinds.length > MAX_SHOWCASE_ITEMS) return false;
  return !kinds.includes('video') || kinds.length === 1;
}

/**
 * The address a post is shared at: a public page with the work and a preview
 * other apps can draw. Public, posted showcases only — anything else answers
 * "not found" there.
 */
export function showcaseShareUrl(id: string, site: string): string {
  return `${site.replace(/\/+$/, '')}/p/${id}`;
}
/** Matches MAX_CRAFT_TAGS. */
export const MAX_CRAFT_TAGS = 6;

export interface ShowcasePiece {
  fileKey: string;
  /** A photograph, or a film. */
  kind: 'image' | 'video';
  /** The still: a photograph's web copy, or a film's poster frame. */
  url: string;
  /**
   * Where a film plays from — an HLS ladder when one has been built, the 720p
   * proxy until then. Absent or null on a photograph, and null on a film that
   * has neither, which is a film with nothing to play.
   */
  playbackUrl?: string | null;
  durationMs?: number | null;
  /** Empty on a film: a still has no rendition ladder. */
  displaySources: { width: number; url: string }[];
  /** Only sent to the owner; false when this piece has no web copy. */
  publiclyShown?: boolean;
  /**
   * The piece's size, upright. Absent from an older API and on a file whose
   * size was never read; draw those at a default shape.
   */
  width?: number | null;
  height?: number | null;
}

/** Width over height, or null when the size is not known. */
export function pieceAspect(piece: Pick<ShowcasePiece, 'width' | 'height'>): number | null {
  return piece.width && piece.height ? piece.width / piece.height : null;
}

/**
 * The still to draw at a given size, in device pixels.
 *
 * The smallest display copy at least that wide, or the widest there is. The
 * feed drew the 640 px thumbnail full width — two or three times upscaled on
 * a modern phone, which photographers notice first. `url` (the thumbnail, or
 * a film's poster) is the fallback, and the placeholder while this loads.
 */
export function pieceSource(piece: ShowcasePiece, pixelWidth: number): string {
  const sources = piece.displaySources ?? [];
  const fit = sources.find((s) => s.width >= pixelWidth) ?? sources[sources.length - 1];
  return fit?.url ?? piece.url;
}

export interface Showcase {
  id: string;
  userId: string;
  title: string | null;
  caption: string | null;
  craftNote: string | null;
  craftTags: string[];
  category: string | null;
  location: string | null;
  visibility: 'public' | 'connections';
  allowDownloads: boolean;
  allowComments: boolean;
  showHire: boolean;
  publishedAt: string | null;
  /**
   * Set while the author has it taken down. publishedAt survives a take-down,
   * so this is what tells a live post from one that is down.
   */
  unpublishedAt: string | null;
  /** Set when Virgo has taken it down. Only its author ever sees this. */
  hiddenAt: string | null;
  keptCount: number;
  likeCount: number;
  commentCount: number;
  pieces: ShowcasePiece[];
  createdAt: string;
}

/**
 * Where a showcase stands, as its author needs to know it.
 *
 * Visitors only ever receive live ones; the owner's own list carries the rest,
 * and each needs saying differently — a draft was never out, a take-down can
 * be undone by its author, and a moderation take-down cannot.
 */
export type ShowcaseStatus = 'live' | 'draft' | 'down' | 'removed';

export function showcaseStatus(
  s: Pick<Showcase, 'publishedAt' | 'unpublishedAt' | 'hiddenAt'>,
): ShowcaseStatus {
  if (s.hiddenAt) return 'removed';
  if (!s.publishedAt) return 'draft';
  // Absent, not null, on a payload cached before the field existed: read as
  // live, which is what every showcase a visitor can see is.
  if (s.unpublishedAt) return 'down';
  return 'live';
}

export interface FeedMaker {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  title: string | null;
}

/** Somebody who liked a post, for the line under it. */
export interface Liker {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
}

export interface FeedItem extends Showcase {
  maker: FeedMaker;
  keptByMe: boolean;
  likedByMe: boolean;
  /**
   * Up to three of the people who liked it, your connections first and never
   * you. Only on the feed; absent there from an older API.
   */
  likedBy?: Liker[];
  /**
   * The end of its conversation: the newest comments, each followed by its
   * latest answer. Only on the feed; absent there from an older API.
   */
  commentPreview?: Comment[];
}

/**
 * One showcase, opened on its own.
 *
 * The same shape a feed card has. The list form carries no maker — a list of
 * your own work needs no byline — but a showcase somebody opened cannot offer
 * to keep it without being able to credit whoever made it.
 */
export type ShowcaseDetail = FeedItem;

/**
 * Somebody to name when the payload has no maker on it.
 *
 * The query cache is persisted, so a showcase saved before the byline existed
 * comes back off disk without one and is rendered before the refetch that
 * would replace it lands. `CACHE_VERSION` is what stops that happening, and
 * this is what stops it being fatal when it does: a byline reading "Someone"
 * for a moment is a blemish, and the alternative was the screen throwing.
 */
export const UNKNOWN_MAKER: FeedMaker = {
  id: '',
  displayName: 'Someone',
  handle: null,
  avatarUrl: null,
  title: null,
};

/**
 * The maker of a showcase, or somebody to name in their place.
 *
 * Generic over the maker, because a shelf entry carries a narrower one than a
 * feed item does and both want the same guard. What comes back always has an
 * id, a name and a handle, which is every field a caller reads without first
 * knowing which of the two it has.
 */
export function makerOf<M extends { id: string; displayName: string; handle: string | null }>(
  item: { maker?: M | null } | null | undefined,
): M | FeedMaker {
  return item?.maker ?? UNKNOWN_MAKER;
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  /**
   * Only on the feed near you: the town it is measured from, or null when
   * nothing places you anywhere, which is not the same as nobody being near.
   */
  near?: { place: string | null } | null;
}

/** Whose work the feed is showing. */
export type FeedScope = 'everyone' | 'connections' | 'near';

/** The kinds of work the feed can be narrowed to, in the order they are offered. */
export const FEED_KINDS = [
  { value: 'weddings', label: 'Weddings' },
  { value: 'portraits', label: 'Portraits' },
  { value: 'events', label: 'Events' },
  { value: 'food', label: 'Food' },
  { value: 'products', label: 'Products' },
  { value: 'films', label: 'Films' },
] as const;

export type FeedKind = (typeof FEED_KINDS)[number]['value'];

/** What the feed is narrowed to. Nothing set is everyone's work, of every kind. */
export interface FeedFilter {
  scope?: FeedScope;
  kind?: FeedKind;
  /** One person's posts. */
  makerId?: string;
  /** Only what was posted after this. */
  since?: string;
}

/** A connection who posts, for the row of faces over the feed. */
export interface FeedCircle {
  id: string;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  title: string | null;
  /** When their newest post went out. */
  latestAt: string;
  /** How many of their posts you have not seen. */
  newCount: number;
  /** Everything after this is what counts as new. */
  newSince: string;
}

/** A kind of work, with a picture of it: the newest post there is. */
export interface FeedKindCover {
  kind: FeedKind;
  /** Null when nobody has posted any. */
  coverUrl: string | null;
}

/** One page of a profile's work. `nextCursor` is absent from an older API. */
export interface ProfileWorkPage {
  data: Showcase[];
  total: number;
  nextCursor?: string | null;
}

export interface ShelfSummary {
  id: string;
  name: string;
  isPublic: boolean;
  count: number;
  coverUrl: string | null;
  /**
   * Up to four stills, newest kept first, for a mosaic cover. Absent from an
   * API that predates it; draw coverUrl alone then.
   */
  coverUrls?: string[];
  /** Only when asked about a showcase (mine(holding)): whether this shelf holds it. */
  holds?: boolean;
}

/**
 * A showcase as anyone may see it, signed in or not: the public page a shared
 * link opens. Only what the post itself shows.
 */
export interface PublicShowcase {
  id: string;
  title: string | null;
  caption: string | null;
  location: string | null;
  publishedAt: string;
  likeCount: number;
  maker: { displayName: string; handle: string | null; avatarUrl: string | null; title: string | null };
  pieces: ShowcasePiece[];
}

export interface ShelfEntry {
  showcaseId: string;
  note: string | null;
  keptAt: string;
  maker: { id: string; displayName: string; handle: string | null };
  title: string | null;
  craftTags: string[];
  url: string;
}

export interface NewShowcase {
  fileKeys: string[];
  title?: string;
  caption?: string;
  craftNote?: string;
  craftTags?: string[];
  category?: string;
  location?: string;
  visibility?: 'public' | 'connections';
  allowDownloads?: boolean;
  allowComments?: boolean;
  showHire?: boolean;
  publish?: boolean;
}

export const feedApi = {
  /**
   * One page. `cursor` is the previous page's `nextCursor`, opaque on purpose —
   * it is a keyset, so a feed posted to mid-scroll does not repeat or skip.
   */
  page(opts: FeedFilter & { cursor?: string } = {}): Promise<FeedPage> {
    const params = new URLSearchParams();
    if (opts.scope) params.set('scope', opts.scope);
    if (opts.kind) params.set('kind', opts.kind);
    if (opts.makerId) params.set('maker', opts.makerId);
    if (opts.since) params.set('since', opts.since);
    if (opts.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString();
    return api.get(`/feed${qs ? `?${qs}` : ''}`);
  },

  /** Your connections who post, whoever has something new first. */
  circles(): Promise<{ data: FeedCircle[] }> {
    return api.get('/feed/circles');
  },

  /** The kinds of work, each with a picture of it. */
  kinds(): Promise<{ data: FeedKindCover[] }> {
    return api.get('/feed/kinds');
  },

  /**
   * How far through each connection's posts you have got: `at` is when the
   * newest one you have seen went out. Only ever moves forward.
   */
  seen(makers: { id: string; at: string }[]): Promise<void> {
    return api.post('/feed/seen', { body: { makers } });
  },
};

/** See showcasesApi.create. */
const POSTING_TIMEOUT_MS = 90_000;

export const showcasesApi = {
  mine(): Promise<{ data: Showcase[]; total: number }> {
    return api.get('/me/showcases');
  },

  one(id: string): Promise<ShowcaseDetail> {
    return api.get(`/showcases/${encodeURIComponent(id)}`);
  },

  /**
   * Posting can encode a web copy of every piece before it answers, which on
   * a slow connection outran the usual timeout — and the retry posted it a
   * second time. Given a minute and a half.
   */
  create(body: NewShowcase): Promise<Showcase> {
    return api.post('/me/showcases', { body, timeoutMs: POSTING_TIMEOUT_MS });
  },

  update(id: string, body: Partial<NewShowcase>): Promise<Showcase> {
    return api.patch(`/me/showcases/${encodeURIComponent(id)}`, { body, timeoutMs: POSTING_TIMEOUT_MS });
  },

  publish(id: string): Promise<Showcase> {
    return api.post(`/me/showcases/${encodeURIComponent(id)}/publish`);
  },

  /** Takes it down without losing when it first went out. */
  unpublish(id: string): Promise<Showcase> {
    return api.delete(`/me/showcases/${encodeURIComponent(id)}/publish`);
  },

  remove(id: string): Promise<void> {
    return api.delete(`/me/showcases/${encodeURIComponent(id)}`);
  },
};

export const shelvesApi = {
  /** With `holding`, each shelf also says whether it holds that showcase. */
  mine(holding?: string): Promise<{ data: ShelfSummary[]; total: number }> {
    return api.get('/me/shelves', holding ? { query: { holding } } : undefined);
  },

  create(name: string, isPublic?: boolean): Promise<{ data: ShelfSummary[] }> {
    return api.post('/me/shelves', { body: { name, isPublic } });
  },

  update(id: string, body: { name?: string; isPublic?: boolean }): Promise<{ data: ShelfSummary[] }> {
    return api.patch(`/me/shelves/${encodeURIComponent(id)}`, { body });
  },

  remove(id: string): Promise<{ data: ShelfSummary[] }> {
    return api.delete(`/me/shelves/${encodeURIComponent(id)}`);
  },

  entries(id: string): Promise<{ data: ShelfEntry[]; total: number }> {
    return api.get(`/me/shelves/${encodeURIComponent(id)}/items`);
  },

  /** Somebody else's shelf, by id. Public ones only. */
  publicEntries(id: string): Promise<{ data: ShelfEntry[]; total: number }> {
    return api.get(`/shelves/${encodeURIComponent(id)}/items`);
  },

  keep(shelfId: string, showcaseId: string, note?: string): Promise<{ data: ShelfEntry[] }> {
    return api.post(`/me/shelves/${encodeURIComponent(shelfId)}/items`, { body: { showcaseId, note } });
  },

  unkeep(shelfId: string, showcaseId: string): Promise<{ data: ShelfEntry[] }> {
    return api.delete(`/me/shelves/${encodeURIComponent(shelfId)}/items/${encodeURIComponent(showcaseId)}`);
  },

  /** Everything you have kept, on any shelf, newest first, once each. */
  allKept(): Promise<{ data: ShelfEntry[]; total: number }> {
    return api.get('/me/kept');
  },
};

/** The public page behind a shared link. Needs no session. */
export const publicShowcaseApi = {
  one(id: string): Promise<PublicShowcase> {
    return api.get(`/public/showcases/${encodeURIComponent(id)}`);
  },
};

/** Somebody's profile, in its two halves. */
export const profileWorkApi = {
  /**
   * What they have posted, newest first, as this viewer may see it, a page at
   * a time. A visitor saw the newest 24 and nothing older.
   */
  showcases(handle: string, cursor?: string): Promise<ProfileWorkPage> {
    return api.get(
      `/profiles/${encodeURIComponent(handle)}/showcases`,
      cursor ? { query: { cursor } } : undefined,
    );
  },

  /** Their public shelves. Private ones are never returned to a visitor. */
  shelves(handle: string): Promise<{ data: ShelfSummary[]; total: number }> {
    return api.get(`/profiles/${encodeURIComponent(handle)}/shelves`);
  },
};

/** Liking. Light, one tap, and distinct from keeping. */
export const likesApi = {
  like(showcaseId: string): Promise<{ likeCount: number; liked: boolean }> {
    return api.post(`/showcases/${encodeURIComponent(showcaseId)}/like`);
  },

  unlike(showcaseId: string): Promise<{ likeCount: number; liked: boolean }> {
    return api.delete(`/showcases/${encodeURIComponent(showcaseId)}/like`);
  },
};

/** Why somebody is reporting a post. Matches the server's list. */
export const SHOWCASE_REPORT_REASONS = [
  { value: 'inappropriate', label: 'Inappropriate or explicit' },
  { value: 'stolen_work', label: 'This is not their work' },
  { value: 'wrong_credit', label: 'Credited to the wrong person' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Scam or fraud' },
  { value: 'other', label: 'Something else' },
] as const;

export type ShowcaseReportReason = (typeof SHOWCASE_REPORT_REASONS)[number]['value'];

/** What a comment can be reported for: a post's, without whose work it is. */
export const COMMENT_REPORT_REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Scam or fraud' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'inappropriate', label: 'Inappropriate or explicit' },
  { value: 'other', label: 'Something else' },
] as const;

export type CommentReportReason = (typeof COMMENT_REPORT_REASONS)[number]['value'];

export const showcaseReportsApi = {
  report(
    showcaseId: string,
    reason: ShowcaseReportReason,
    note?: string,
  ): Promise<{ reported: true }> {
    return api.post(`/showcases/${encodeURIComponent(showcaseId)}/report`, { body: { reason, note } });
  },

  /** One comment, by what it says. The report keeps the words. */
  reportComment(
    showcaseId: string,
    commentId: string,
    reason: CommentReportReason,
    note?: string,
  ): Promise<{ reported: true }> {
    return api.post(
      `/showcases/${encodeURIComponent(showcaseId)}/comments/${encodeURIComponent(commentId)}/report`,
      { body: { reason, note } },
    );
  },
};

export interface Comment {
  id: string;
  /**
   * The comment this one answers. Null when it stands on its own, and absent
   * from an older API, which has no answers. One level only: an answer to an
   * answer names the comment at the head of them both.
   */
  parentId?: string | null;
  body: string;
  createdAt: string;
  author: { id: string; displayName: string; handle: string | null; avatarUrl: string | null };
  /** Your own, or anything on a showcase of yours. */
  canRemove: boolean;
  /** Absent from an older API, where a comment cannot be liked. */
  likeCount?: number;
  likedByMe?: boolean;
}

/**
 * A page of a thread, read oldest first, every comment followed by the
 * answers to it.
 *
 * The first page is the newest; `earlier` is where the one before it starts,
 * or null at the beginning. An older API sends only `data` (the oldest 30),
 * which reads here as a thread with nothing earlier.
 */
export interface CommentPage {
  data: Comment[];
  /** False when the author has turned commenting off. Absent after an add. */
  allowed?: boolean;
  earlier?: string | null;
  /** What was just said, on the answer to saying it. Absent from an older API. */
  added?: Comment;
  /** How many there are on the post in all. Absent from an older API. */
  total?: number;
}

/** A comment and the answers to it. */
export interface CommentWithAnswers {
  comment: Comment;
  answers: Comment[];
}

/**
 * A list of comments as conversations. An answer whose comment is not in the
 * list stands on its own, rather than going missing.
 */
export function commentsWithAnswers(comments: Comment[]): CommentWithAnswers[] {
  const threads: CommentWithAnswers[] = [];
  const byId = new Map<string, CommentWithAnswers>();
  for (const comment of comments) {
    const above = comment.parentId ? byId.get(comment.parentId) : undefined;
    if (above) {
      above.answers.push(comment);
      continue;
    }
    const thread = { comment, answers: [] };
    threads.push(thread);
    byId.set(comment.id, thread);
  }
  return threads;
}

/** The list with a comment put where it belongs: an answer after the ones before it. */
export function withComment(comments: Comment[], added: Comment): Comment[] {
  if (added.parentId) {
    const last = comments.reduce(
      (at, c, i) => (c.id === added.parentId || c.parentId === added.parentId ? i : at),
      -1,
    );
    if (last >= 0) return [...comments.slice(0, last + 1), added, ...comments.slice(last + 1)];
  }
  return [...comments, added];
}

/** The list without a comment, or the answers to it. */
export function withoutComment(comments: Comment[], id: string): Comment[] {
  return comments.filter((c) => c.id !== id && c.parentId !== id);
}

/**
 * Answers under what they answer. An older API ignores it and sends the
 * comments in the order they were said, which reads as it always did.
 */
const THREADS = { view: 'threads' } as const;

export const commentsApi = {
  /**
   * The thread: the newest page, or with `before` (a page's `earlier`) the
   * page before that.
   *
   * `allowed` is false when the author has turned commenting off — the thread
   * is hidden rather than deleted, and they still see it themselves.
   */
  list(showcaseId: string, before?: string): Promise<CommentPage> {
    return api.get(
      `/showcases/${encodeURIComponent(showcaseId)}/comments`,
      { query: before ? { ...THREADS, before } : THREADS },
    );
  },

  /**
   * Says something, or with `parentId` answers what somebody else said.
   * Answers with the newest page, and with the comment itself.
   */
  add(showcaseId: string, body: string, parentId?: string | null): Promise<CommentPage> {
    return api.post(`/showcases/${encodeURIComponent(showcaseId)}/comments`, {
      query: THREADS,
      body: parentId ? { body, parentId } : { body },
    });
  },

  /** Takes a comment out, and any answers to it with it. */
  remove(showcaseId: string, commentId: string): Promise<CommentPage> {
    return api.delete(
      `/showcases/${encodeURIComponent(showcaseId)}/comments/${encodeURIComponent(commentId)}`,
      { query: THREADS },
    );
  },

  like(showcaseId: string, commentId: string): Promise<{ likeCount: number; liked: boolean }> {
    return api.post(
      `/showcases/${encodeURIComponent(showcaseId)}/comments/${encodeURIComponent(commentId)}/like`,
    );
  },

  unlike(showcaseId: string, commentId: string): Promise<{ likeCount: number; liked: boolean }> {
    return api.delete(
      `/showcases/${encodeURIComponent(showcaseId)}/comments/${encodeURIComponent(commentId)}/like`,
    );
  },
};
