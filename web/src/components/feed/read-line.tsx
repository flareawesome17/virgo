'use client';

import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFeedSeen } from '@/hooks/useShowcases';
import type { FeedCircle, FeedItem } from '@/api';

/** Long enough across the middle of the window to have been looked at. */
const LOOK_MS = 700;
/** Told to the server together, once somebody has stopped for this long. */
const TELL_MS = 2_000;

/**
 * Keeps the faces over the feed honest while their posts are read in the feed
 * itself: once every new post of somebody's has been looked at, their ring
 * need not come back.
 *
 * Every one, because all the server keeps is a time: the feed is newest
 * first, so passing somebody's newest post would mark the older ones under
 * it, which nobody has scrolled to yet, as seen too.
 */
export function useReadPosts(circles: FeedCircle[]) {
  const { passed } = useFeedSeen();
  const unread = useMemo(
    () => new Map(circles.filter((c) => c.newCount > 0).map((c) => [c.id, c])),
    [circles],
  );
  const looked = useRef(new Map<string, Set<string>>());
  const waiting = useRef(new Map<string, string>());
  const timer = useRef<number | undefined>(undefined);

  const tell = useCallback(() => {
    window.clearTimeout(timer.current);
    const looks = [...waiting.current].map(([id, at]) => ({ id, at }));
    waiting.current.clear();
    passed(looks);
  }, [passed]);

  // What was read just before leaving still counts.
  useEffect(() => () => tell(), [tell]);

  const isNew = useCallback(
    (item: FeedItem) => {
      const circle = item.userId ? unread.get(item.userId) : undefined;
      return Boolean(circle && item.publishedAt && item.publishedAt > circle.newSince);
    },
    [unread],
  );

  const onLook = useCallback(
    (item: FeedItem) => {
      const circle = item.userId ? unread.get(item.userId) : undefined;
      if (!circle) return;
      const theirs = looked.current.get(circle.id) ?? new Set<string>();
      looked.current.set(circle.id, theirs.add(item.id));
      if (theirs.size < circle.newCount) return;
      waiting.current.set(circle.id, circle.latestAt);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(tell, TELL_MS);
    },
    [unread, tell],
  );

  return { isNew, onLook };
}

/** Says once that its post was looked at: it stayed across the middle of the window. */
export function ReadLine({
  when,
  onLook,
  children,
}: {
  /** Whether anybody needs to know. The post stays mounted either way. */
  when: boolean;
  onLook: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const look = useRef(onLook);
  useEffect(() => {
    look.current = onLook;
  }, [onLook]);

  useEffect(() => {
    const el = box.current;
    if (!when || !el || typeof IntersectionObserver === 'undefined') return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        window.clearTimeout(timer);
        if (!entry.isIntersecting) return;
        timer = window.setTimeout(() => {
          observer.disconnect();
          look.current();
        }, LOOK_MS);
      },
      // A line across the middle, and nothing else, is what it has to cross.
      { rootMargin: '-50% 0px -50% 0px' },
    );
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [when]);

  return <div ref={box}>{children}</div>;
}
