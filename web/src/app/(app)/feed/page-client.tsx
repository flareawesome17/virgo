'use client';

import Link from 'next/link';
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Check,
  CloudOff,
  ImageIcon,
  MapPin,
  RefreshCw,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader, Screen } from '@/components/app-shell';
import { FeedCircles, OnlyFrom } from '@/components/feed/feed-circles';
import { useShownFeed, type ShownFeed } from '@/components/feed/feed-filter';
import { FeedChips, FeedLeft } from '@/components/feed/feed-left';
import { FeedPost } from '@/components/feed/feed-post';
import { FeedRight } from '@/components/feed/feed-right';
import { Composer, FEED_CARD } from '@/components/feed/parts';
import { ReadLine, useReadPosts } from '@/components/feed/read-line';
import { ShowcaseHost } from '@/components/showcase/showcase-host';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useFeed, useFeedCircles, useFeedKinds, useFeedSeen } from '@/hooks/useShowcases';
import { FEED_KINDS, type FeedCircle } from '@/api';
import { IS_DESKTOP } from '@/lib/desktop';
import { cn } from '@/lib/utils';

/*
 * How much room the page needs for its side columns. The columns go by the
 * page's own width (the container queries below), which the window's is never
 * less than, so a window narrower than this has no use for what is in them
 * and does not ask the server for it.
 */
const LEFT_ROOM = '(min-width: 900px)';
const RIGHT_ROOM = '(min-width: 1180px)';

function useWindow(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * A side column: it stays put while the posts go by, and scrolls when it is
 * taller than the page, which is the window less the shell's bars.
 */
const SIDE = cn(
  'no-scrollbar sticky top-0 -mx-3 -mt-5 self-start overflow-y-auto px-3 pb-8 pt-6',
  IS_DESKTOP ? 'max-h-[calc(100dvh-116px)]' : 'max-h-[calc(100dvh-56px)]',
);

/**
 * The feed, on a larger screen.
 *
 * Posts down the middle with what people said open under each, and your own
 * people on either side: who has posted since you last looked over it, whose
 * work to show on the left, and on the right who is around to message, who is
 * near you, and what jobs there are. On a narrower window the right column
 * goes first, then the left one turns into a line of chips.
 */
export default function PageClient() {
  return (
    <Suspense fallback={null}>
      <Feed />
    </Suspense>
  );
}

/** One person's posts, chosen from the faces: all of them, or since when. */
interface OnlyOne {
  circle: FeedCircle;
  since: string | undefined;
}

function Feed() {
  const [shown, setShown] = useShownFeed();
  const [person, setPerson] = useState<OnlyOne | null>(null);
  const feed = useFeed(
    person
      ? { makerId: person.circle.id, since: person.since }
      : { scope: shown.scope, kind: shown.kind },
  );
  const { items, isLoading, loadFailed, refetch, isRefetching } = feed;
  const faces = useFeedCircles();
  const { refetch: refetchKinds } = useFeedKinds({ enabled: false });
  const { opened } = useFeedSeen();
  const { isNew, onLook } = useReadPosts(faces.circles);
  const hasLeft = useWindow(LEFT_ROOM);
  const hasRight = useWindow(RIGHT_ROOM);
  const top = useRef<HTMLDivElement>(null);

  const unseen = useMemo(
    () => faces.circles.reduce((sum, circle) => sum + circle.newCount, 0),
    [faces.circles],
  );

  /*
   * Asked for, never done behind somebody's back. The feed does not refetch
   * on focus or when it goes stale: that pushed new posts in at the top and
   * moved whatever was being read. So this is how new posts arrive. Back to
   * the top afterwards, which is where they are.
   */
  const refresh = () => {
    void faces.refetch();
    if (hasLeft) void refetchKinds();
    void refetch().then((result) => {
      if (result.isError) {
        toast.error("Couldn't refresh the feed", {
          description: 'Check your connection and try again.',
        });
        return;
      }
      top.current?.scrollIntoView({ block: 'start' });
    });
  };

  const toTop = (smooth: boolean) => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    top.current?.scrollIntoView({ block: 'start', behavior: smooth && !still ? 'smooth' : 'auto' });
  };

  // Another feed starts from its top, wherever the last one had got to.
  const change = (next: Partial<ShownFeed>) => {
    setPerson(null);
    setShown(next);
    toTop(false);
  };
  const choose = (circle: FeedCircle) => {
    if (person?.circle.id === circle.id) {
      setPerson(null);
      return;
    }
    // As it stood when they were chosen: opening it is seeing it, which would
    // otherwise empty the list that was just opened.
    setPerson({ circle, since: circle.newCount > 0 ? circle.newSince : undefined });
    if (circle.newCount > 0) opened(circle);
  };

  const filters = { shown, active: person === null, unseen, onChange: change };
  const reading = person === null && !shown.kind && shown.scope !== 'near';

  return (
    <Screen title="Feed">
      <ShowcaseHost>
        <PageHeader
          title={
            <>
              Feed
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={refresh}
                    disabled={isLoading || isRefetching}
                    aria-label={isRefetching ? 'Refreshing' : 'Refresh the feed'}
                    className="rounded-full text-muted-foreground"
                  >
                    <RefreshCw className={cn('size-[15px]', isRefetching && 'animate-spin')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>See what is new</TooltipContent>
              </Tooltip>
            </>
          }
        />

        <div ref={top} className="@container">
          <div className="mx-auto grid max-w-[672px] grid-cols-[minmax(0,1fr)] gap-x-8 px-4 pb-12 pt-5 @min-[900px]:max-w-[956px] @min-[900px]:grid-cols-[244px_minmax(0,640px)] @min-[1180px]:max-w-[1292px] @min-[1180px]:grid-cols-[244px_minmax(0,640px)_294px] @min-[1180px]:justify-between @min-[1320px]:gap-x-10">
            <div className={cn(SIDE, 'hidden @min-[900px]:block')}>
              {hasLeft && <FeedLeft {...filters} />}
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <div className="@min-[900px]:hidden">
                <FeedChips {...filters} />
              </div>
              <FeedCircles
                circles={faces.circles}
                loading={faces.isLoading}
                chosenId={person?.circle.id}
                onChoose={choose}
              />
              {person ? (
                <OnlyFrom
                  circle={person.circle}
                  newCount={person.since ? person.circle.newCount : 0}
                  onClose={() => setPerson(null)}
                />
              ) : (
                <Composer />
              )}

              {isLoading ? (
                <LoadingPosts />
              ) : loadFailed && items.length === 0 ? (
                <Notice
                  icon={CloudOff}
                  title="Could not load the feed"
                  text="Check your connection and try again."
                  action={<Button onClick={() => void refetch()}>Try again</Button>}
                />
              ) : items.length === 0 ? (
                <NothingHere
                  shown={shown}
                  person={person}
                  near={feed.near}
                  onAll={() => (person ? setPerson(null) : change({ scope: 'everyone', kind: undefined }))}
                />
              ) : (
                <>
                  {items.map((item, i) => (
                    <ReadLine
                      key={item.id}
                      when={reading && isNew(item)}
                      onLook={() => onLook(item)}
                    >
                      <FeedPost item={item} priority={i === 0} />
                    </ReadLine>
                  ))}

                  {feed.isFetchNextPageError ? (
                    // A failed page looked like the end of the feed, with
                    // nothing to try again with.
                    <div className="grid place-items-center gap-2 py-4 text-sm text-muted-foreground">
                      <p>Couldn&rsquo;t load more.</p>
                      <Button variant="secondary" onClick={() => void feed.fetchNextPage()}>
                        Try again
                      </Button>
                    </div>
                  ) : feed.hasNextPage ? (
                    <MoreOnScroll
                      loading={feed.isFetchingNextPage}
                      onReach={() => void feed.fetchNextPage()}
                    />
                  ) : (
                    <FeedEnd
                      shown={shown}
                      person={person}
                      onEverythingOfTheirs={() => {
                        if (person) setPerson({ ...person, since: undefined });
                        toTop(false);
                      }}
                      onWholeFeed={() => {
                        setPerson(null);
                        toTop(false);
                      }}
                      onTop={() => toTop(true)}
                    />
                  )}
                </>
              )}
            </div>

            <div className={cn(SIDE, 'hidden @min-[1180px]:block')}>
              {hasRight && <FeedRight />}
            </div>
          </div>
        </div>
      </ShowcaseHost>
    </Screen>
  );
}

/** Two posts' worth of nothing yet, in the shape of what is coming. */
function LoadingPosts() {
  return (
    <div role="status" aria-label="Loading the feed" className="flex flex-col gap-4">
      {[0, 1].map((i) => (
        <div key={i} className={cn(FEED_CARD, 'overflow-hidden pb-5')}>
          <div className="flex h-[68px] items-center gap-3 px-4">
            <Skeleton className="size-11 rounded-full" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          </div>
          <Skeleton className="aspect-[3/2] rounded-none" />
          <div className="flex flex-col gap-2.5 px-4 pt-5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3.5 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Notice({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  action: ReactNode;
}) {
  return (
    <div className={cn(FEED_CARD, 'flex flex-col items-center px-6 py-12 text-center')}>
      <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-muted">
        <Icon aria-hidden className="size-[22px] text-secondary-foreground" />
      </span>
      <h2 className="text-[17px] font-semibold leading-6">{title}</h2>
      <p className="mt-1 max-w-sm text-[15px] leading-[22px] text-muted-foreground">{text}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>
    </div>
  );
}

const kindLabel = (kind: ShownFeed['kind']) =>
  FEED_KINDS.find(({ value }) => value === kind)?.label.toLowerCase();

/** An empty feed says why it is empty, and what would put something in it. */
function NothingHere({
  shown,
  person,
  near,
  onAll,
}: {
  shown: ShownFeed;
  person: OnlyOne | null;
  near: { place: string | null } | null | undefined;
  onAll: () => void;
}) {
  const all = (
    <Button variant="secondary" onClick={onAll}>
      Show everyone&rsquo;s work
    </Button>
  );
  if (person) {
    return (
      <Notice
        icon={ImageIcon}
        title={`Nothing here from ${person.circle.displayName}`}
        text="What they posted may have been taken down since."
        action={all}
      />
    );
  }
  // Nowhere to measure from, which is not the same as nobody being near.
  if (shown.scope === 'near' && near === null) {
    return (
      <Notice
        icon={MapPin}
        title="Where are you?"
        text="Add your town to see work by people around you. Only the town is ever shown."
        action={
          <Button asChild>
            <Link href="/people?tab=nearby">Add your town</Link>
          </Button>
        }
      />
    );
  }
  const kind = kindLabel(shown.kind);
  if (shown.scope === 'connections') {
    return (
      <Notice
        icon={Users}
        title={kind ? `No ${kind} from your connections yet` : 'Nothing from your connections yet'}
        text="Work by people you are connected with shows here as they post it."
        action={
          <>
            <Button asChild>
              <Link href="/people">Find people</Link>
            </Button>
            {all}
          </>
        }
      />
    );
  }
  if (shown.scope === 'near') {
    const where = near?.place ? `near ${near.place}` : 'near you';
    return (
      <Notice
        icon={MapPin}
        title={kind ? `No ${kind} ${where} yet` : `Nothing ${where} yet`}
        text="Nobody around there has posted any. Yours could be the first."
        action={all}
      />
    );
  }
  if (kind) {
    return (
      <Notice
        icon={ImageIcon}
        title={`No ${kind} yet`}
        text="Choose the kind of work when you post, and it shows here."
        action={all}
      />
    );
  }
  return (
    <Notice
      icon={ImageIcon}
      title="Nothing here yet"
      text="A piece of work, and a note on how you made it. Yours could be the first."
      action={
        <Button asChild>
          <Link href="/showcase/new">Post your work</Link>
        </Button>
      }
    />
  );
}

/** The end of the feed: said plainly, with what is left to do. */
function FeedEnd({
  shown,
  person,
  onEverythingOfTheirs,
  onWholeFeed,
  onTop,
}: {
  shown: ShownFeed;
  person: OnlyOne | null;
  onEverythingOfTheirs: () => void;
  onWholeFeed: () => void;
  onTop: () => void;
}) {
  const wide = 'h-11 flex-1 rounded-xl px-4 text-[15px] font-semibold';
  const name = person?.circle.displayName;
  const narrowed = Boolean(person || shown.kind || shown.scope !== 'everyone');

  return (
    <div className={cn(FEED_CARD, 'flex flex-col items-center px-5 py-6 text-center')}>
      <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-muted">
        <Check aria-hidden strokeWidth={2.4} className="size-[22px] text-secondary-foreground" />
      </span>
      <h2 className="text-[17px] font-semibold leading-6">You have seen it all</h2>
      <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">
        {person?.since
          ? `That is everything new from ${name}.`
          : person
            ? `That is everything ${name} has posted.`
            : narrowed
              ? 'That is every post that fits what you chose.'
              : 'That is every piece of work on the feed. Add yours, and say how you made it.'}
      </p>
      <div className="mt-4 flex w-full flex-wrap gap-2">
        {person ? (
          <>
            {person.since && (
              <Button variant="secondary" className={wide} onClick={onEverythingOfTheirs}>
                See all their posts
              </Button>
            )}
            <Button variant="outline" className={wide} onClick={onWholeFeed}>
              Back to the whole feed
            </Button>
          </>
        ) : (
          <>
            {!narrowed && (
              <Button asChild variant="secondary" className={wide}>
                <Link href="/showcase/new">Post your work</Link>
              </Button>
            )}
            <Button variant="outline" className={wide} onClick={onTop}>
              Back to the top
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The next page, fetched as the end of the feed comes into view, as the phone
 * does. It was a "Show more" button every twelve cards. The button stays, for
 * a browser without IntersectionObserver and for anyone who gets there first.
 */
function MoreOnScroll({ loading, onReach }: { loading: boolean; onReach: () => void }) {
  const marker = useRef<HTMLDivElement>(null);
  const reach = useRef(onReach);
  const busy = useRef(loading);
  useEffect(() => {
    reach.current = onReach;
    busy.current = loading;
  }, [onReach, loading]);

  useEffect(() => {
    const el = marker.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    // A little before the end, so the next cards are there when it arrives.
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Never a second request while one is out.
        if (entry.isIntersecting && !busy.current) reach.current();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={marker} className="grid place-items-center py-4">
      <Button variant="secondary" disabled={loading} onClick={onReach}>
        {loading ? 'Loading…' : 'Show more'}
      </Button>
    </div>
  );
}
