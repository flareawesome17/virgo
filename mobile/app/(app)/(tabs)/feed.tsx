import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  Text,
  View,
  type FlatList,
  type ViewToken,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useNavigation } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { FeedSkeleton, TabScreen, useTabBottomInset } from '@/components';
import { LoadFailed } from '@/components/LoadFailed';
import { ShowcaseCard, type ShowcaseCardActions } from '@/components/ShowcaseCard';
import { useShowcaseCardHost } from '@/components/ShowcaseCardHost';
import { FeedComposer } from '@/components/feed/FeedComposer';
import { FeedEnd, NothingHere, type ChosenPerson } from '@/components/feed/FeedEnds';
import { FacesLoading, FeedFaces, OnlyFrom } from '@/components/feed/FeedFaces';
import { FeedFilters, WHOLE_FEED, type ShownFeed } from '@/components/feed/FeedFilters';
import { PeopleNearYou, useAsking } from '@/components/feed/PeopleNearYou';
import { useReadPosts } from '@/components/feed/useReadPosts';
import { useAuth, useFeed, useFeedCircles, useFeedSeen, useTheme } from '@/src/hooks';
import { useChrome, useChromeScroll } from '@/src/providers/ChromeProvider';
import type { FeedCircle, FeedItem } from '@/src/api';
import { queryKeys } from '@/src/api/queryKeys';
import { onFeedTop } from '@/src/lib/feed-top';
import { createFilmTurn, nextFilmTurn } from '@/src/lib/film-turn';
import { PALETTES } from '@/theme';

/** People to meet come once in the whole feed, after this many posts. */
const PEOPLE_AFTER = 3;
const PEOPLE = 'people';
type Row = FeedItem | typeof PEOPLE;

const postsOf = (tokens: ViewToken<Row>[]): FeedItem[] =>
  // `item` is typed non-null but arrives null for a row that has just been
  // removed, and this runs during that frame.
  tokens.flatMap(({ item }) => (item && item !== PEOPLE ? [item] : []));

/**
 * The feed: the people first, then what they made.
 *
 * Your connections' faces lead it, ringed when they have posted something you
 * have not seen; a tap shows only that. Under the bar, one line of chips
 * narrows it to connections, to around you, or to a kind of work. Each post is
 * a panel with everything on it — the work at its own shape, who liked it, how
 * it was made, what was said — and the thread and the shelf a tap away in
 * sheets, so reading the feed never means opening and closing a screen per
 * post.
 */
export default function FeedScreen() {
  const list = useRef<FlatList<Row> | null>(null);
  const host = useShowcaseCardHost();
  const { reveal } = useChrome();
  const { circles, isLoading: circlesLoading } = useFeedCircles();
  const { opened } = useFeedSeen();
  const [shown, setShown] = useState<ShownFeed>(WHOLE_FEED);
  /** One connection's posts, in place of the feed. */
  const [person, setPerson] = useState<ChosenPerson | null>(null);

  const toTop = useCallback(
    (animated = true) => {
      list.current?.scrollToOffset({ offset: 0, animated });
      reveal();
    },
    [reveal],
  );

  /** Another set of posts, read from its start. */
  const show = useCallback(
    (next: ShownFeed) => {
      setPerson(null);
      setShown(next);
      toTop(false);
    },
    [toTop],
  );

  const showPerson = (circle: FeedCircle) => {
    toTop(false);
    if (person?.circle.id === circle.id) {
      setPerson(null);
      return;
    }
    setPerson({ circle, since: circle.newCount > 0 ? circle.newSince : undefined });
    if (circle.newCount > 0) opened(circle);
  };

  // Tapping the Feed tab while on it goes back to the top, as every feed does.
  const navigation = useNavigation();
  const focused = useIsFocused();
  useEffect(() => {
    // 'tabPress' is a tab navigator event, which this screen's navigation is.
    const off = (navigation as unknown as {
      addListener: (event: 'tabPress', cb: () => void) => () => void;
    }).addListener('tabPress', () => {
      if (focused) toTop();
    });
    return off;
  }, [navigation, focused, toTop]);

  // After Post, to the top of the whole feed, where the new post now is
  // (board 298). Narrowed, it might not be in what is showing.
  useEffect(() => onFeedTop(() => show(WHOLE_FEED)), [show]);

  return (
    <TabScreen
      title="Feed"
      create="showcase"
      under={
        <FeedFilters
          shown={shown}
          active={person === null}
          unseen={circles.reduce((all, circle) => all + circle.newCount, 0)}
          onChange={show}
        />
      }
    >
      <FeedList
        listRef={list}
        actions={host.actions}
        circles={circles}
        circlesLoading={circlesLoading}
        shown={shown}
        person={person}
        focused={focused}
        onPerson={showPerson}
        onAllOfTheirs={() => {
          setPerson((now) => (now ? { circle: now.circle } : now));
          toTop(false);
        }}
        onLeavePerson={() => {
          setPerson(null);
          toTop(false);
        }}
        onEverything={() => show(WHOLE_FEED)}
        onTop={() => toTop()}
      />
      {host.element}
    </TabScreen>
  );
}

/** The list, with what stands over it, its pages and its film turn. */
function FeedList({
  listRef,
  actions,
  circles,
  circlesLoading,
  shown,
  person,
  focused,
  onPerson,
  onAllOfTheirs,
  onLeavePerson,
  onEverything,
  onTop,
}: {
  listRef: RefObject<FlatList<Row> | null>;
  actions: ShowcaseCardActions;
  circles: FeedCircle[];
  circlesLoading: boolean;
  shown: ShownFeed;
  person: ChosenPerson | null;
  /**
   * Whether the feed is the screen being looked at. Tabs stay mounted, and so
   * does a screen with another pushed over it.
   */
  focused: boolean;
  onPerson: (circle: FeedCircle) => void;
  onAllOfTheirs: () => void;
  onLeavePerson: () => void;
  onEverything: () => void;
  onTop: () => void;
}) {
  const onScroll = useChromeScroll();
  const bottomInset = useTabBottomInset();
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id;
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);
  const filmTurn = useRef(createFilmTurn()).current;
  const asking = useAsking();

  const {
    items,
    near,
    loadFailed,
    isLoading,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useFeed(person ? { makerId: person.circle.id, since: person.since } : shown);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refetch(),
      queryClient.refetchQueries({ queryKey: queryKeys.feed.circles, type: 'active' }),
      queryClient.refetchQueries({ queryKey: [...queryKeys.discover.all, 'nearby'], type: 'active' }),
    ]);
    setRefreshing(false);
  }, [refetch, queryClient]);

  // Back from giving a town: near can be answered now.
  const placeless = !person && shown.scope === 'near' && near === null;
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current && placeless) void refetch();
    wasFocused.current = focused;
  }, [focused, placeless, refetch]);

  const onEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  // Only a feed with everybody's posts in it, newest first, is read down past
  // everything that is new from somebody.
  const read = useReadPosts(circles, !person && !shown.kind && shown.scope !== 'near');

  /**
   * Which posts are on screen: so a film that scrolls away stops, and so what
   * has been looked at stops being new.
   *
   * Measured by how much of the screen a post fills, not how much of the post
   * shows: a tall film with a conversation under it is longer than the screen,
   * and never had most of itself on it. Held in a ref because FlatList refuses
   * viewability callbacks whose identity changes between renders.
   */
  const viewability = useRef([
    {
      viewabilityConfig: { viewAreaCoveragePercentThreshold: 50 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<Row>[] }) =>
        filmTurn.set({
          id: nextFilmTurn(
            filmTurn.current(),
            postsOf(viewableItems).map((item) => item.id),
          ),
        }),
    },
    {
      viewabilityConfig: { viewAreaCoveragePercentThreshold: 50, minimumViewTime: 700 },
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken<Row>[] }) =>
        postsOf(viewableItems).forEach(read),
    },
  ]).current;

  // "The card on screen" alone kept a film playing behind another screen.
  useEffect(() => filmTurn.set({ focused }), [filmTurn, focused]);

  const renderItem = useCallback(
    ({ item }: { item: Row }) =>
      item === PEOPLE ? (
        <PeopleNearYou asking={asking} />
      ) : (
        <ShowcaseCard item={item} mine={item.userId === userId} actions={actions} filmTurn={filmTurn} />
      ),
    [userId, actions, filmTurn, asking],
  );

  const narrowed = shown.scope !== 'everyone' || Boolean(shown.kind);
  const noFaces = !circlesLoading && circles.length === 0;
  // People to meet lead Near you, and a feed with no faces over it; anywhere
  // else they come once, a few posts into the whole feed.
  const peopleFirst = !person && (shown.scope === 'near' ? !placeless : noFaces);
  const peopleAt =
    !person && !narrowed && !circlesLoading && !noFaces && (items.length >= PEOPLE_AFTER || !hasNextPage)
      ? Math.min(PEOPLE_AFTER, items.length)
      : 0;
  const rows: Row[] =
    peopleAt > 0 ? [...items.slice(0, peopleAt), PEOPLE, ...items.slice(peopleAt)] : items;

  return (
    <Animated.FlatList
      ref={listRef as never}
      onScroll={onScroll}
      scrollEventThrottle={16}
      data={rows}
      keyExtractor={(row) => (row === PEOPLE ? PEOPLE : row.id)}
      renderItem={renderItem}
      viewabilityConfigCallbackPairs={viewability}
      // Each card is most of a screen tall, with a photograph or a film in
      // it. The defaults keep ten screens' worth mounted and add ten at a
      // time, which is a lot of decoding for a list read one card at once.
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      windowSize={5}
      contentContainerStyle={{ paddingBottom: bottomInset }}
      showsVerticalScrollIndicator={false}
      onEndReached={onEnd}
      onEndReachedThreshold={0.6}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
      }
      ListHeaderComponent={
        <>
          {circlesLoading ? (
            <FacesLoading />
          ) : noFaces ? (
            <FeedComposer />
          ) : (
            <FeedFaces circles={circles} chosenId={person?.circle.id} onChoose={onPerson} />
          )}
          {person ? (
            <OnlyFrom
              // Each their own: a chat still opening for one is not the next one's.
              key={person.circle.id}
              circle={person.circle}
              newCount={person.since ? person.circle.newCount : 0}
              onClose={onLeavePerson}
            />
          ) : null}
          {peopleFirst ? <PeopleNearYou asking={asking} /> : null}
        </>
      }
      ListEmptyComponent={
        isLoading ? (
          <FeedSkeleton />
        ) : loadFailed ? (
          <View className="pt-14">
            <LoadFailed what="the feed" onRetry={() => refetch()} />
          </View>
        ) : (
          <NothingHere person={person} shown={shown} near={near} onEverything={onEverything} />
        )
      }
      ListFooterComponent={
        isFetchingNextPage ? (
          <View className="py-6">
            <ActivityIndicator color={palette.primary} />
          </View>
        ) : isFetchNextPageError ? (
          // A failed page looked like the end of the feed, with nothing to
          // try again with.
          <View className="py-5 items-center">
            <Text className="text-muted-foreground text-meta">{"Couldn't load more."}</Text>
            <Pressable
              onPress={() => void fetchNextPage()}
              accessibilityRole="button"
              className="mt-2 h-11 px-5 rounded-full bg-muted items-center justify-center active:opacity-60"
            >
              <Text className="text-foreground text-body font-semibold">Try again</Text>
            </Pressable>
          </View>
        ) : items.length > 0 && !hasNextPage ? (
          <FeedEnd
            person={person}
            narrowed={narrowed}
            onAllOfTheirs={onAllOfTheirs}
            onEverything={person ? onLeavePerson : onEverything}
            onTop={onTop}
          />
        ) : null
      }
    />
  );
}
