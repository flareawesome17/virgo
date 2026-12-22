'use client';

import Link from 'next/link';
import { memo, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Bookmark, ChevronDown, Heart, Lock, MessageCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { ShowcaseFilm } from '@/components/media/showcase-film';
import { PersonAvatar } from '@/components/showcase/comments';
import { postedAgo } from '@/components/showcase/posted-time';
import {
  CountButton,
  PhotoPage,
  StatusBadge,
  useCut,
} from '@/components/showcase/showcase-card';
import { useShowcaseHost } from '@/components/showcase/showcase-host';
import {
  PieceCarousel,
  cardFrame,
  pieceFit,
} from '@/components/showcase/showcase-media';
import { ShowcaseMenu } from '@/components/showcase/showcase-menu';
import { useLike } from '@/hooks/useShowcases';
import { makerOf, pieceAspect, showcaseStatus, type FeedItem, type ShowcasePiece } from '@/api';
import { shareShowcase, shareability } from '@/lib/share-showcase';
import { cn } from '@/lib/utils';
import { FEED_CARD } from './parts';
import { PostComments } from './post-comments';

/** How wide a post is drawn: the feed's column, or the screen less its gutters. */
const COLUMN = 640;
const POST_SIZES = `(max-width: ${COLUMN + 32}px) calc(100vw - 32px), ${COLUMN}px`;

/**
 * The tallest a post's work is drawn: a tall photograph is seen whole without
 * scrolling through it. Never so short, on a squat window, that it is a strip.
 */
const TALLEST = 'min(800px, max(85svh, 480px))';

/** Two photographs side by side are shorter than this gives room to look at. */
const PAIR_WIDEST = 2.6;
const PAIR_ROOM = '(min-width: 640px)';

const watchRoom = (onChange: () => void) => {
  const query = window.matchMedia(PAIR_ROOM);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};
const useRoomForPairs = () =>
  useSyncExternalStore(
    watchRoom,
    () => window.matchMedia(PAIR_ROOM).matches,
    () => true,
  );

/** The shapes of a post of exactly two photographs, when both fit in one row. */
function pairShapes(pieces: ShowcasePiece[]): [number, number] | null {
  if (pieces.length !== 2 || pieces.some((piece) => piece.kind !== 'image')) return null;
  const [left, right] = pieces.map(pieceAspect);
  return left && right && left + right <= PAIR_WIDEST ? [left, right] : null;
}

/**
 * A post in the feed: whoever made it first, then the work edge to edge, what
 * you can do about it, who liked it, the words, and what people said.
 *
 * How it was made is what this feed has that a photo app does not, so its
 * tags are on the post, with the note one click from them.
 */
export const FeedPost = memo(function FeedPost({
  item,
  priority = false,
}: {
  item: FeedItem;
  /** The first post on the page, whose picture is what the page is waiting on. */
  priority?: boolean;
}) {
  const host = useShowcaseHost();
  // By id, so a fast double click is queued rather than raced, and the
  // server's count, everyone else's likes included, is written back.
  const like = useLike(item.id);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  // Never read straight off the payload: see makerOf.
  const maker = makerOf(item);
  /*
   * Your own post. Your own work is in the feed, and offering to keep it,
   * hire you or report it is either refused by the server or absurd; how
   * many people kept it is what is worth seeing instead.
   */
  const mine = !!host.userId && item.userId === host.userId;
  const status = showcaseStatus(item);
  const label = item.title ?? `${maker.displayName}'s showcase`;
  // Your own profile needs no published handle; anybody else's is only
  // reachable once they have published one.
  const profileHref = mine ? '/profile' : maker.handle ? `/u/${maker.handle}` : null;
  const name = mine ? 'You' : maker.displayName;
  const share = shareability(item, mine);
  const when = item.publishedAt ?? item.createdAt;
  const posted = postedAgo(when);
  // Who can see it, when that is not everyone. Only ever "Private" for the
  // owner: nobody else is sent a post that is not out.
  const audience =
    mine && (status === 'draft' || status === 'down')
      ? 'Private'
      : item.visibility === 'connections'
        ? 'Connections only'
        : null;
  const byline = [audience, mine ? null : maker.title, item.location].filter(Boolean).join(' · ');

  const setLiked = (liked: boolean) => like.mutate({ showcaseId: item.id, liked });
  // A double tap only ever likes, as everywhere else it is the gesture: a
  // second one on something already liked must not take the like away.
  const likeFromPhoto = () => {
    if (!item.likedByMe) setLiked(true);
  };
  // To the rest of the thread first when there is more of it than shows, and
  // to the box when there is nothing left to read.
  const comment = () => {
    if (!open && item.commentCount > (item.commentPreview?.length ?? 0)) setOpen(true);
    else box.current?.focus();
  };

  const avatar = (
    <PersonAvatar name={maker.displayName} url={maker.avatarUrl} className="size-11 text-base" />
  );

  return (
    <article
      aria-label={`${label}, by ${maker.displayName}`}
      className={cn(FEED_CARD, 'w-full overflow-hidden pb-3.5')}
    >
      <header className="flex h-[68px] items-center gap-3 pl-4 pr-3">
        {profileHref ? (
          <Link
            href={profileHref}
            aria-label={mine ? 'Your profile' : `${maker.displayName}'s profile`}
            className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {avatar}
          </Link>
        ) : (
          avatar
        )}
        <div className="flex min-w-0 flex-1 flex-col items-start">
          {profileHref ? (
            <Link
              href={profileHref}
              className="max-w-full truncate text-[15px] font-semibold leading-5 hover:underline"
            >
              {name}
            </Link>
          ) : (
            <p className="max-w-full truncate text-[15px] font-semibold leading-5">{name}</p>
          )}
          {(byline || posted.short) && (
            // When is never what gives way: a long title is cut before it.
            <p className="flex max-w-full items-center text-[13px] leading-[18px] text-muted-foreground">
              {audience && <Lock aria-hidden className="mr-[5px] size-3 shrink-0" />}
              <span className="min-w-0 truncate">{byline}</span>
              {posted.short && (
                <time dateTime={when} suppressHydrationWarning className="shrink-0 whitespace-pre">
                  {byline && <span aria-hidden> · </span>}
                  <span aria-hidden>{posted.short}</span>
                  <span className="sr-only">{posted.label}</span>
                </time>
              )}
            </p>
          )}
        </div>
        {item.showHire && maker.handle && !mine && (
          <Link
            href={`/hire/${maker.handle}`}
            aria-label={`Hire ${maker.displayName}`}
            className="flex h-[34px] shrink-0 items-center rounded-full bg-primary/12 px-3.5 text-sm font-semibold text-primary outline-none transition-colors hover:bg-primary/20 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Hire
          </Link>
        )}
        <ShowcaseMenu item={item} mine={mine} onReport={() => host.report(item.id)} />
      </header>

      <PostMedia
        item={item}
        label={label}
        priority={priority}
        badge={mine && status !== 'live' ? <StatusBadge removed={status === 'removed'} /> : null}
        onLike={likeFromPhoto}
      />

      <div className="flex h-[50px] items-center gap-1 px-2">
        <CountButton
          label={
            item.likeCount > 0
              ? `Like. ${item.likeCount} ${item.likeCount === 1 ? 'like' : 'likes'}.`
              : 'Like'
          }
          pressed={item.likedByMe}
          count={item.likeCount}
          onClick={() => setLiked(!item.likedByMe)}
        >
          <Heart
            className={cn(
              'size-[22px] transition-transform motion-safe:active:scale-90',
              item.likedByMe && 'fill-current text-destructive',
            )}
          />
        </CountButton>
        {(item.allowComments || mine) && (
          <CountButton
            label={item.commentCount > 0 ? `Comments, ${item.commentCount}` : 'Comment'}
            count={item.commentCount}
            onClick={comment}
          >
            <MessageCircle className="size-[22px]" />
          </CountButton>
        )}
        {share.ok ? (
          <CountButton
            label="Share"
            onClick={() =>
              void shareShowcase({ id: item.id, title: item.title, makerName: maker.displayName })
            }
          >
            <Send className="size-[21px]" />
          </CountButton>
        ) : (
          share.offer && (
            <CountButton label="Share" blocked={share.reason} onClick={() => toast(share.reason)}>
              <Send className="size-[21px] opacity-40" />
            </CountButton>
          )
        )}
        <span className="flex-1" />
        {!mine ? (
          <button
            type="button"
            onClick={() => host.keep(item)}
            aria-pressed={item.keptByMe}
            aria-label={item.keptByMe ? 'Kept. Change where.' : 'Keep'}
            className="flex h-10 items-center gap-2 rounded-xl px-2 text-sm font-semibold outline-none transition-opacity hover:opacity-60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bookmark className={cn('size-[21px]', item.keptByMe && 'fill-current')} />
            {item.keptByMe ? 'Kept' : 'Keep'}
          </button>
        ) : (
          item.keptCount > 0 && (
            <span className="px-2 text-[13px] font-semibold text-muted-foreground">
              {item.keptCount.toLocaleString()} kept
            </span>
          )
        )}
      </div>

      <LikedBy item={item} />
      <Words title={item.title} caption={item.caption} />
      <Made note={item.craftNote} tags={item.craftTags} />
      <PostComments
        item={item}
        mine={mine}
        userId={host.userId}
        open={open}
        onOpen={() => setOpen(true)}
        boxRef={box}
      />
    </article>
  );
});

/**
 * The work, edge to edge and never cut. Two photographs that make a pair sit
 * side by side; anything else is one at a time, with arrows between them.
 */
function PostMedia({
  item,
  label,
  priority,
  badge,
  onLike,
}: {
  item: FeedItem;
  label: string;
  priority: boolean;
  badge: ReactNode;
  onLike: () => void;
}) {
  const room = useRoomForPairs();
  const { pieces } = item;
  if (pieces.length === 0) return null;
  const altOf = (i: number) => (pieces.length > 1 ? `${label}, ${i + 1} of ${pieces.length}` : label);

  const pair = room ? pairShapes(pieces) : null;
  if (pair) {
    const across = pair[0] + pair[1];
    return (
      <div className="relative flex gap-1">
        {pieces.map((piece, i) => (
          // As wide as its shape asks for, which makes both the same height.
          <div
            key={piece.fileKey}
            className="relative min-w-0 overflow-hidden bg-muted"
            style={{ flex: `${pair[i]} 1 0`, aspectRatio: pair[i] }}
          >
            <div className="absolute inset-0 touch-manipulation">
              <PhotoPage
                piece={piece}
                alt={altOf(i)}
                sizes={`${Math.ceil((COLUMN * pair[i]) / across)}px`}
                fit="cover"
                priority={priority}
                onDoubleTap={onLike}
              />
            </div>
          </div>
        ))}
        {badge}
      </div>
    );
  }

  const frame = cardFrame(pieces[0]);
  return (
    <PieceCarousel
      flush
      pieces={pieces}
      aspect={frame.aspect}
      label={label}
      maxHeight={TALLEST}
      overlay={badge}
      renderPage={(piece, i) =>
        piece.kind === 'video' ? (
          // The film draws its own frame from its width. Where this one stops
          // growing, the film is held to the width that gives it that height,
          // so nothing of it is cut.
          <div
            className="mx-auto w-full"
            style={{ maxWidth: `calc(${TALLEST} * ${frame.aspect})` }}
          >
            <ShowcaseFilm
              piece={piece}
              alt={altOf(i)}
              aspect={frame.aspect}
              fit={pieceFit(frame, i)}
            />
          </div>
        ) : (
          <PhotoPage
            piece={piece}
            alt={altOf(i)}
            sizes={POST_SIZES}
            // Whole inside the frame, which may have stopped growing before
            // it reached the photograph's shape.
            fit="contain"
            priority={priority && i === 0}
            onDoubleTap={onLike}
          />
        )
      }
    />
  );
}

/**
 * "Liked by Ana Reyes and 128 others": people you know first, and you before
 * them once you have liked it. The number alone is beside the heart already.
 */
function LikedBy({ item }: { item: FeedItem }) {
  const likers = item.likedBy ?? [];
  const first = likers[0];
  const others = item.likeCount - (item.likedByMe ? 1 : 0) - (first ? 1 : 0);
  // Nobody to name: an API that does not say who, or nobody at all.
  if (!first && !item.likedByMe) return null;

  const named = first && (
    <b className="font-semibold">
      {first.handle ? (
        <Link href={`/u/${first.handle}`} className="hover:underline">
          {first.displayName}
        </Link>
      ) : (
        first.displayName
      )}
    </b>
  );
  const rest =
    others > 0 ? `${others.toLocaleString()} ${others === 1 ? 'other' : 'others'}` : null;

  return (
    <div className="flex items-center gap-[9px] px-4 pb-0.5 text-sm leading-5">
      {likers.length > 0 && (
        <span aria-hidden className="flex shrink-0 -space-x-[7px]">
          {likers.map((liker) => (
            <PersonAvatar
              key={liker.id}
              name={liker.displayName}
              url={liker.avatarUrl}
              className="size-[26px] border-2 border-card"
            />
          ))}
        </span>
      )}
      <p className="min-w-0 break-words">
        Liked by {item.likedByMe && 'you'}
        {item.likedByMe && named && (rest ? ', ' : ' and ')}
        {named}
        {rest && ` and ${rest}`}
      </p>
    </div>
  );
}

/** The title and the caption, read as one: three lines, and "more" for the rest. */
function Words({ title, caption }: { title: string | null; caption: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const cut = useCut(ref, `${title ?? ''}${caption ?? ''}`, open);
  if (!title && !caption) return null;

  return (
    <div className="relative mx-4 pt-1.5 text-[15px] leading-[22px]">
      <div
        ref={ref}
        className={cn('whitespace-pre-line break-words', !open && 'line-clamp-3')}
      >
        {title && <h2 className="inline font-semibold">{title}</h2>}
        {title && caption && ' '}
        {caption && <span className="text-secondary-foreground">{caption}</span>}
      </div>
      {cut && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Show all of it"
          className="absolute bottom-0 right-0 bg-gradient-to-r from-card/0 via-card to-card pl-8 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden className="text-secondary-foreground">
            …{' '}
          </span>
          more
        </button>
      )}
    </div>
  );
}

/** What it was made with, and the note on how, which opens under its tags. */
function Made({ note, tags }: { note: string | null; tags: string[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!note && tags.length === 0) return null;

  const chip =
    'flex h-[26px] items-center rounded-full bg-muted px-2.5 text-[13px] font-medium text-secondary-foreground';
  return (
    <section aria-label="How it was made" className="px-4 pt-2.5">
      <div className="flex flex-wrap gap-1.5">
        {tags.length > 0 && (
          <ul aria-label="Tags" className="contents">
            {tags.map((tag) => (
              <li key={tag} className={chip}>
                {tag}
              </li>
            ))}
          </ul>
        )}
        {note && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((now) => !now)}
            className={cn(
              chip,
              'gap-1 pr-2 font-semibold text-foreground outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            How it was made
            <ChevronDown
              aria-hidden
              className={cn(
                'size-3.5 transition-transform motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
        )}
      </div>
      {note && (
        <p
          id={id}
          hidden={!open}
          className="mt-2 whitespace-pre-line break-words text-sm leading-5 text-secondary-foreground"
        >
          {note}
        </p>
      )}
    </section>
  );
}
