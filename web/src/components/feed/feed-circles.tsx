'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PersonAvatar } from '@/components/showcase/comments';
import type { FeedCircle } from '@/api';
import { cn } from '@/lib/utils';
import { FEED_CARD, useMe } from './parts';

const ITEM =
  'group/circle flex w-[74px] shrink-0 flex-col items-center gap-1.5 rounded-2xl text-xs leading-4 outline-none';
const FOCUS =
  'group-focus-visible/circle:ring-2 group-focus-visible/circle:ring-ring group-focus-visible/circle:ring-offset-2 group-focus-visible/circle:ring-offset-background';

/**
 * The faces over the feed: your connections who post, those with something
 * you have not seen first and in a ring. One click shows only what is new
 * from them.
 *
 * Nothing at all without a connection who posts. A lone "Post" would be the
 * composer under it over again.
 */
export function FeedCircles({
  circles,
  loading,
  chosenId,
  onChoose,
}: {
  circles: FeedCircle[];
  loading: boolean;
  chosenId: string | undefined;
  onChoose: (circle: FeedCircle) => void;
}) {
  const me = useMe();

  if (loading) {
    return (
      <div aria-hidden className="flex h-[90px] gap-1.5 overflow-hidden">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex w-[74px] shrink-0 flex-col items-center gap-1.5">
            <Skeleton className="size-[68px] rounded-full" />
            <Skeleton className="h-3 w-10" />
          </div>
        ))}
      </div>
    );
  }
  if (circles.length === 0) return null;

  return (
    <Row>
      <li className="shrink-0">
        <Link href="/showcase/new" className={cn(ITEM, 'text-secondary-foreground')}>
          <span className={cn('relative rounded-full', FOCUS)}>
            <PersonAvatar name={me.name} url={me.avatarUrl} className="size-[68px]" />
            <span className="absolute -bottom-px -right-px grid size-6 place-items-center rounded-full border-2 border-background bg-action text-action-foreground">
              <Plus aria-hidden strokeWidth={2.6} className="size-3.5" />
            </span>
          </span>
          Post
        </Link>
      </li>
      {circles.map((circle) => {
        const fresh = circle.newCount > 0;
        const chosen = circle.id === chosenId;
        return (
          <li key={circle.id} className="shrink-0">
            <button
              type="button"
              onClick={() => onChoose(circle)}
              aria-pressed={chosen}
              aria-label={`${circle.displayName}. ${
                fresh
                  ? `${circle.newCount} new ${circle.newCount === 1 ? 'post' : 'posts'}`
                  : 'Nothing new'
              }.`}
              title={circle.displayName}
              className={cn(ITEM, !fresh && !chosen && 'text-secondary-foreground')}
            >
              <span
                className={cn(
                  'grid size-[68px] place-items-center rounded-full border-[2.5px] transition-colors',
                  chosen
                    ? 'border-foreground'
                    : fresh
                      ? 'border-primary'
                      : 'border-border group-hover/circle:border-ring',
                  FOCUS,
                )}
              >
                <PersonAvatar
                  name={circle.displayName}
                  url={circle.avatarUrl}
                  className="size-[57px] text-lg"
                />
              </span>
              <span className={cn('max-w-full truncate px-0.5', (fresh || chosen) && 'font-semibold')}>
                {circle.displayName.split(' ')[0]}
              </span>
            </button>
          </li>
        );
      })}
    </Row>
  );
}

/**
 * One line of faces that scrolls. A mouse has no way along it, so it gets
 * arrows, each only while there is something that way.
 */
function Row({ children }: { children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((now) => (now.left === left && now.right === right ? now : { left, right }));
  }, []);

  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // The first callback comes as soon as it is observed. The row itself for
    // the window's width, and a face for how many there are.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, children]);

  const go = (way: -1 | 1) => {
    const el = list.current;
    if (!el) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: way * el.clientWidth * 0.8, behavior: still ? 'auto' : 'smooth' });
  };

  const arrow =
    'absolute top-[34px] grid size-9 -translate-y-1/2 place-items-center rounded-full bg-card text-foreground shadow-md outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:hidden';
  return (
    <section aria-label="Connections who post" className="relative">
      {/* Padded for a focus ring, which the scrolling would clip; and out to
          the page's own edge while the posts are the only column. */}
      <ul
        ref={list}
        onScroll={measure}
        className="no-scrollbar -mx-4 -my-1.5 flex gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-1.5 @min-[900px]:-mx-1.5 @min-[900px]:px-1.5"
      >
        {children}
      </ul>
      {more.left && (
        <button type="button" onClick={() => go(-1)} aria-label="Earlier faces" className={cn(arrow, 'left-0')}>
          <ChevronLeft className="size-[18px]" />
        </button>
      )}
      {more.right && (
        <button type="button" onClick={() => go(1)} aria-label="More faces" className={cn(arrow, 'right-0')}>
          <ChevronRight className="size-[18px]" />
        </button>
      )}
    </section>
  );
}

/** Over the posts of the one person chosen: who it is, and the way back. */
export function OnlyFrom({
  circle,
  newCount,
  onClose,
}: {
  circle: FeedCircle;
  /** How many were new when they were chosen; 0 when it is all their work. */
  newCount: number;
  onClose: () => void;
}) {
  const first = circle.displayName.split(' ')[0];
  return (
    <div className={cn(FEED_CARD, 'flex min-h-16 items-center gap-3 py-2.5 pl-3.5 pr-2.5')}>
      <PersonAvatar name={circle.displayName} url={circle.avatarUrl} className="size-[38px]" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[15px] font-semibold leading-5">
          {newCount > 0 ? `New from ${circle.displayName}` : circle.displayName}
        </h2>
        <p className="truncate text-[13px] leading-[18px] text-muted-foreground">
          {newCount > 0
            ? `${newCount} ${newCount === 1 ? 'post' : 'posts'} you have not seen`
            : `Everything ${first} has posted`}
        </p>
      </div>
      {circle.handle && (
        <Button asChild variant="secondary" size="sm" className="rounded-full px-3.5">
          <Link href={`/u/${circle.handle}`}>Profile</Link>
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-lg"
        onClick={onClose}
        aria-label="Back to the whole feed"
        className="rounded-full"
      >
        <X className="size-[18px]" />
      </Button>
    </div>
  );
}
