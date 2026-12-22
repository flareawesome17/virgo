import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFeedSeen } from '@/src/hooks';
import type { FeedCircle, FeedItem } from '@/src/api';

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
 *
 * Returns what to call with each post that has been looked at. It never
 * changes, since a list refuses a viewability callback that does.
 */
export function useReadPosts(circles: FeedCircle[], reading: boolean): (item: FeedItem) => void {
  const { passed } = useFeedSeen();
  const unread = useMemo(
    () => new Map(circles.filter((c) => c.newCount > 0).map((c) => [c.id, c])),
    [circles],
  );
  /** By person and by what counts as new from them, so an old look never counts towards newer posts. */
  const looked = useRef(new Map<string, Set<string>>());
  const waiting = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const live = useRef({ unread, reading, passed });
  live.current = { unread, reading, passed };

  const tell = useCallback(() => {
    clearTimeout(timer.current);
    const looks = [...waiting.current].map(([id, at]) => ({ id, at }));
    waiting.current.clear();
    live.current.passed(looks);
  }, []);

  // What was read just before leaving still counts.
  useEffect(() => tell, [tell]);

  return useCallback(
    (item: FeedItem) => {
      const { unread: now, reading: counts } = live.current;
      const circle = item.userId ? now.get(item.userId) : undefined;
      if (!counts || !circle || !item.publishedAt) return;
      // Newer than the faces know about: it is not in the count yet.
      if (item.publishedAt <= circle.newSince || item.publishedAt > circle.latestAt) return;
      const key = `${circle.id} ${circle.newSince}`;
      const theirs = looked.current.get(key) ?? new Set<string>();
      if (theirs.has(item.id)) return;
      looked.current.set(key, theirs.add(item.id));
      if (theirs.size < circle.newCount) return;
      waiting.current.set(circle.id, circle.latestAt);
      clearTimeout(timer.current);
      timer.current = setTimeout(tell, TELL_MS);
    },
    [tell],
  );
}
