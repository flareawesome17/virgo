import { memo, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type TextLayoutEventData,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import type { Href } from 'expo-router';
import {
  BookmarkIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EllipsisIcon,
  HeartIcon,
  LockIcon,
  MessageCircleIcon,
  SendIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button, IconButton } from '@/components/Button';
import { LikedBy, PostTalk } from '@/components/feed/PostTalk';
import { townOf } from '@/components/feed/parts';
import { PersonFace } from '@/components/PersonFace';
import { ShowcaseFilm } from '@/components/ShowcaseFilm';
import { PieceCarousel, PieceImage, feedFrameAspect, fitIn } from '@/components/ShowcaseMedia';
import { ShowcaseViewer } from '@/components/ShowcaseViewer';
import { useLike, useTheme } from '@/src/hooks';
import {
  makerOf,
  showcaseStatus,
  type Comment,
  type FeedItem,
  type ShowcasePiece,
  type ShowcaseStatus,
} from '@/src/api';
import type { FilmTurn } from '@/src/lib/film-turn';
import { postedAgo } from '@/src/lib/posted-time';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { isShareable, shareShowcase } from '@/src/lib/showcase-share';
import { toastError } from '@/src/lib/toast';
import { PALETTES, SCRIM } from '@/theme';

for (const Icon of [
  BookmarkIcon, ChevronDownIcon, ChevronUpIcon, HeartIcon, LockIcon, MessageCircleIcon, SendIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Two taps on a photograph this close together are a like. One tap waits this
 * long for a second before it opens the photo full screen.
 */
const DOUBLE_TAP_MS = 300;

/** How many lines of its words a card shows before "more". */
const WORDS_LINES = 3;
/**
 * Characters given up at the end of the last line shown, so "… more" fits on
 * it rather than being pushed onto another.
 */
const MORE_ROOM = 10;
/** Where the web preview, which cannot measure lines, cuts them. */
const WEB_WORDS_CUT = 130;

/**
 * What a card asks of the screen it is on. One set per screen rather than per
 * card: the sheets they open are drawn once, by whoever hosts the cards (see
 * useShowcaseCardHost), and a card is only ever told which post to open them
 * for.
 */
export interface ShowcaseCardActions {
  /** The thread, in a sheet: answering one of them, or ready to write a new one. */
  comments: (item: FeedItem, how?: { replyTo?: Comment; write?: boolean }) => void;
  /** The ⋯ sheet. `mine` decides what it offers. */
  options: (item: FeedItem, mine: boolean) => void;
  /** A tap on the bookmark: keep to the last shelf, or open the sheet if kept. */
  keep: (item: FeedItem) => void;
  /** A long press on the bookmark: choose the shelf. */
  chooseShelf: (item: FeedItem) => void;
  share: (item: FeedItem, mine: boolean) => void;
  /**
   * Leaves for another screen. A host inside a sheet closes the sheet first —
   * a screen pushed under a sheet is a screen nobody can see.
   */
  go: (href: Href) => void;
}

/** Films never pass through a store when there is no list to hold one. */
const alwaysSubscribed = () => () => undefined;

/**
 * One showcase, the way a feed draws a post: who made it and when, the work at
 * its own shape, what you can do about it, who liked it, the words, how it was
 * made, and what people said. The work runs edge to edge on a panel of its
 * own, so where one post ends and the next begins is never in doubt.
 *
 * How it was made is what this feed has that a photo app does not, so it is
 * the first chip of the row its gear is in, and the note opens under it.
 *
 * The same card in the feed and in the post sheet a shelf or a profile opens,
 * so a post looks and behaves the same wherever it is met. It never opens a
 * screen for the post itself — everything a post has is on the card or in a
 * sheet over it — and leaves only for a profile or the Hire form.
 */
export const ShowcaseCard = memo(function ShowcaseCard({
  item,
  mine,
  actions,
  filmTurn,
  filmActive = true,
  talk = true,
}: {
  item: FeedItem;
  /**
   * Your own post. Your own work is in the feed, and the card offered to keep
   * it, hire you and report you — the first and second refused by the server,
   * the third absurd.
   */
  mine: boolean;
  actions: ShowcaseCardActions;
  /** Whose turn it is to play, in a list; a film that is not on screen stops. */
  filmTurn?: FilmTurn;
  /** Whether the screen the card is on is the one being looked at. */
  filmActive?: boolean;
  /**
   * Off for the post's own screen, which has the whole thread under the card
   * and the ⋯ in its header.
   */
  talk?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { width } = useWindowDimensions();
  const like = useLike(item.id);
  // Never read straight off the payload: see makerOf.
  const maker = makerOf(item);
  // Only ever not 'live' for the owner: nobody else is sent anything else.
  const status = mine ? showcaseStatus(item) : 'live';
  const shareable = isShareable(item);
  // The way into a thread whose author turned comments off is gone for
  // everyone but the author, who can still read and tidy it.
  // Absent is open, as the server's default is.
  const commentsOpen = mine || item.allowComments !== false;
  const posted = postedAgo(item.publishedAt ?? item.createdAt);
  const openMaker = () => {
    // Your own profile needs no published handle; anybody else's is only
    // reachable once they have published one.
    if (mine) actions.go('/profile');
    else if (maker.handle) actions.go(`/u/${maker.handle}`);
  };

  // mutateAsync: a per-call callback is dropped once the card has scrolled out
  // of the list, and the heart would go back without a word.
  const setLiked = (liked: boolean) => {
    like
      .mutateAsync({ showcaseId: item.id, liked })
      .catch((error: unknown) =>
        toastError(liked ? 'Couldn’t like it' : 'Couldn’t unlike it', error),
      );
  };
  const toggleLike = () => setLiked(!item.likedByMe);
  // A double tap only ever likes. Unliking by accident, with a gesture made
  // while looking at the photograph rather than the heart, is not undoable at
  // a glance.
  const likeFromPhoto = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (!item.likedByMe) setLiked(true);
  };

  const connectionsOnly = item.visibility === 'connections';
  // Who can see it, what they do and where. The time comes after it and is
  // never cut: on a narrow phone the place gives way first.
  const line = [connectionsOnly ? 'Connections only' : null, mine ? null : maker.title, townOf(item.location)]
    .filter(Boolean)
    .join(' · ');

  return (
    <View className="mb-2 pb-3.5 bg-card">
      {/* Beside the ⋯ the margin is less by the room around its dots. */}
      <View className={`flex-row items-center pl-5 min-h-[60px] ${talk ? 'pr-2' : 'pr-5'}`}>
        <Pressable
          onPress={openMaker}
          disabled={!mine && !maker.handle}
          accessibilityRole="button"
          accessibilityLabel={
            (mine ? 'Your profile' : `${maker.displayName}'s profile`) +
            (line ? `. ${line}` : '') +
            (posted.label ? `. ${posted.label}` : '')
          }
          className="flex-1 min-w-0 min-h-[48px] mr-[11px] flex-row items-center gap-[11px] active:opacity-60"
        >
          <PersonFace name={maker.displayName} url={maker.avatarUrl} size={40} />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
              {mine ? 'You' : maker.displayName}
            </Text>
            {line || posted.short ? (
              <View className="flex-row items-center">
                {connectionsOnly ? <LockIcon size={12} className="mr-1 text-muted-foreground" /> : null}
                {line ? (
                  <Text className="shrink text-muted-foreground text-meta" numberOfLines={1}>
                    {line}
                  </Text>
                ) : null}
                {posted.short ? (
                  <Text className="shrink-0 text-muted-foreground text-meta" numberOfLines={1}>
                    {line ? `\u00A0· ${posted.short}` : posted.short}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>
        {item.showHire && maker.handle && !mine ? (
          <Button
            size="sm"
            label="Hire"
            accessibilityLabel={`Hire ${maker.displayName}`}
            onPress={() => actions.go(`/hire/${maker.handle}`)}
          />
        ) : null}
        {talk ? (
          <IconButton
            icon={EllipsisIcon}
            label="More options for this post"
            onPress={() => actions.options(item, mine)}
          />
        ) : null}
      </View>

      <CardMedia
        item={item}
        width={width}
        status={status}
        filmTurn={filmTurn}
        filmActive={filmActive}
        onDoubleTap={likeFromPhoto}
        label={item.title ?? `${maker.displayName}'s post`}
        makerName={maker.displayName}
        onShare={shareable ? () => void shareShowcase(item, maker.displayName) : undefined}
      />

      {/* With the 7 inside each button, 20: the page's margin. */}
      <View className="h-12 flex-row items-center gap-1 px-[13px]">
        <CountButton
          onPress={toggleLike}
          selected={item.likedByMe}
          count={item.likeCount}
          label={
            (item.likedByMe ? 'Liked. Tap to unlike.' : 'Like') +
            (item.likeCount > 0 ? ` ${item.likeCount} ${item.likeCount === 1 ? 'like' : 'likes'}.` : '')
          }
        >
          <HeartIcon
            size={23}
            className={item.likedByMe ? 'text-destructive' : 'text-foreground'}
            // A literal colour, not currentColor, which renders hollow on a
            // device. Unfilled is the whole difference between the states.
            fill={item.likedByMe ? palette.destructive : 'none'}
          />
        </CountButton>
        {commentsOpen ? (
          <CountButton
            onPress={() => actions.comments(item)}
            count={item.commentCount}
            label={item.commentCount > 0 ? `Comments, ${item.commentCount}` : 'Comment'}
          >
            <MessageCircleIcon size={23} className="text-foreground" />
          </CountButton>
        ) : null}
        {/* Somebody else's post that has no public link has nothing to share;
            your own still offers it, to say what would make it shareable. */}
        {shareable || (mine && status !== 'removed') ? (
          <CountButton onPress={() => actions.share(item, mine)} count={0} label="Share this post">
            <SendIcon size={22} className="text-foreground" />
          </CountButton>
        ) : null}
        <View className="flex-1" />
        {mine ? (
          // Keeping your own work is refused, so there is no Keep on it; how
          // many people kept it is what is worth seeing instead.
          item.keptCount > 0 ? (
            <Text className="px-2 text-muted-foreground text-meta">{item.keptCount} kept</Text>
          ) : null
        ) : (
          <Pressable
            onPress={() => actions.keep(item)}
            onLongPress={() => actions.chooseShelf(item)}
            delayLongPress={350}
            accessibilityRole="button"
            accessibilityState={{ selected: item.keptByMe }}
            accessibilityLabel={item.keptByMe ? 'Kept. Change where.' : 'Keep this'}
            accessibilityHint={item.keptByMe ? undefined : 'Long press to choose the shelf'}
            className="h-11 px-2 flex-row items-center gap-[7px] active:opacity-60"
          >
            <BookmarkIcon
              size={23}
              className="text-foreground"
              // Filled once it is yours, and it says so: an outline that means
              // "kept" and an outline that means "keep" are the same picture.
              fill={item.keptByMe ? palette.foreground : 'none'}
            />
            <Text className="text-foreground text-body font-semibold">
              {item.keptByMe ? 'Kept' : 'Keep'}
            </Text>
          </Pressable>
        )}
      </View>

      <LikedBy item={item} />
      <Words title={item.title} caption={item.caption} />
      <Made note={item.craftNote} tags={item.craftTags} />
      {talk ? <PostTalk item={item} mine={mine} actions={actions} /> : null}
    </View>
  );
});

/** A thing to do to a post, with how many times it has been done beside it. */
function CountButton({
  onPress,
  label,
  selected,
  count,
  children,
}: {
  onPress: () => void;
  label: string;
  selected?: boolean;
  count: number;
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      className="h-11 min-w-[44px] px-2 flex-row items-center gap-[7px] active:opacity-60"
    >
      {children}
      {count > 0 ? (
        <Text className="text-foreground text-body font-semibold" style={{ fontVariant: ['tabular-nums'] }}>
          {count > 9999 ? `${Math.floor(count / 1000)}k` : count}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * The work: one frame, the cover's shape (see feedFrameAspect), every piece of
 * a set a swipe away and drawn whole inside it.
 *
 * A photograph answers a double tap with a like and a heart that grows into
 * place over it and fades — flat, no bounce: on a phone a heart that springs
 * reads as the picture shaking. A single tap opens it full screen, where it
 * can be pinched and swiped through (board 296); that tap waits a moment to
 * be sure it is not the first of two. A film is its own control.
 */
function CardMedia({
  item,
  width,
  status,
  filmTurn,
  filmActive,
  onDoubleTap,
  label,
  makerName,
  onShare,
}: {
  item: FeedItem;
  width: number;
  status: ShowcaseStatus;
  filmTurn?: FilmTurn;
  filmActive: boolean;
  onDoubleTap: () => void;
  label: string;
  makerName: string;
  onShare?: () => void;
}) {
  const frame = feedFrameAspect(item.pieces[0]);
  const height = Math.round(width / frame);
  /** The first tap's wait for a second one; cleared by the second. */
  const tapWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The full-screen viewer: mounted once opened, so it can fade out again. */
  const [viewer, setViewer] = useState<{ open: boolean; index: number } | null>(null);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(1);
  const heart = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  useEffect(
    () => () => {
      if (tapWait.current) clearTimeout(tapWait.current);
    },
    [],
  );

  const onPhotoPress = (index: number) => {
    if (!tapWait.current) {
      tapWait.current = setTimeout(() => {
        tapWait.current = null;
        setViewer({ open: true, index });
      }, DOUBLE_TAP_MS);
      return;
    }
    clearTimeout(tapWait.current);
    tapWait.current = null;
    opacity.value = withSequence(
      withTiming(1, { duration: 110 }),
      withDelay(420, withTiming(0, { duration: 220 })),
    );
    scale.value = withSequence(
      withTiming(0.82, { duration: 0 }),
      withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) }),
    );
    onDoubleTap();
  };

  const count = item.pieces.length;
  const privateNote = status === 'removed' ? 'Taken down by Virgo' : status !== 'live' ? 'Private' : null;

  return (
    <>
      <PieceCarousel
        pieces={item.pieces}
        width={width}
        height={height}
        renderPage={(piece, index, current) =>
          piece.kind === 'video' ? (
            <CardFilm
              id={item.id}
              piece={piece}
              width={width}
              height={height}
              contentFit={fitIn(piece, frame)}
              filmTurn={filmTurn}
              active={filmActive && current}
            />
          ) : (
            <Pressable
              onPress={() => onPhotoPress(index)}
              accessibilityRole="imagebutton"
              accessibilityLabel={`${label}${count > 1 ? `, ${index + 1} of ${count}` : ''}${privateNote ? `. ${privateNote}` : ''}`}
              accessibilityHint="Opens it full screen"
              // A screen reader's double tap is its own activation, so liking
              // from the photograph is offered as an action instead.
              accessibilityActions={[{ name: 'like', label: 'Like' }]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === 'like') onDoubleTap();
              }}
              className="bg-muted active:opacity-60"
              style={{ width, height }}
            >
              <PieceImage piece={piece} width={width} height={height} contentFit={fitIn(piece, frame)} />
            </Pressable>
          )
        }
        overlay={
          <>
            {privateNote ? <PrivateBadge removed={status === 'removed'} label={privateNote} /> : null}
            <Animated.View
              pointerEvents="none"
              style={[
                { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
                { alignItems: 'center', justifyContent: 'center' },
                heart,
              ]}
            >
              {/* White on any photograph, in either theme, with a soft shadow
                  so it still reads on a white wall. Named outright: lucide's
                  currentColor fill renders hollow on a device. */}
              <View
                style={{
                  shadowColor: '#000',
                  shadowOpacity: 0.25,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 2 },
                }}
              >
                <HeartIcon size={92} color="#FFFFFF" fill="#FFFFFF" />
              </View>
            </Animated.View>
          </>
        }
      />
      {viewer ? (
        <ShowcaseViewer
          pieces={item.pieces}
          startIndex={viewer.index}
          visible={viewer.open}
          onClose={() => setViewer((v) => (v ? { ...v, open: false } : v))}
          title={item.title}
          makerName={makerName}
          craftTags={item.craftTags}
          onShare={onShare}
        />
      ) : null}
    </>
  );
}

/** Drawn on your own post when only you can see it. */
function PrivateBadge({ removed, label }: { removed: boolean; label: string }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute left-3 top-3 flex-row items-center gap-1 rounded-full px-2.5 py-1"
      style={{ backgroundColor: removed ? palette.destructiveSolid : `${SCRIM}8C` }}
    >
      <LockIcon size={11} color="#FFFFFF" />
      <Text className="text-white text-eyebrow font-bold">{label}</Text>
    </View>
  );
}

/**
 * A card's film, and the one part of the card that listens for whose turn it
 * is — so a change of turn re-renders the film alone.
 *
 * Playing makes it this card's turn. A card that never reached 60% on screen
 * was never anybody's turn, so the first tap started the film and the turn
 * stopped it again at once. Outside a list there is no turn to wait for.
 */
function CardFilm({
  id,
  piece,
  width,
  height,
  contentFit,
  filmTurn,
  active,
}: {
  id: string;
  piece: ShowcasePiece;
  width: number;
  height: number;
  contentFit: 'cover' | 'contain';
  filmTurn?: FilmTurn;
  /** The screen is being looked at and this is the page of the set showing. */
  active: boolean;
}) {
  const turn = useSyncExternalStore(filmTurn?.subscribe ?? alwaysSubscribed, () =>
    filmTurn ? filmTurn.isActive(id) : true,
  );
  return (
    <ShowcaseFilm
      piece={piece}
      width={width}
      height={height}
      contentFit={contentFit}
      active={turn && active}
      onPlay={() => filmTurn?.set({ id })}
    />
  );
}

/**
 * How it was made: the first chip of a row that slides sideways, with the
 * gear after it, and the note in place under them when it is tapped.
 */
function Made({ note, tags }: { note: string | null; tags: string[] }) {
  const [open, setOpen] = useState(false);
  if (!note && tags.length === 0) return null;
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // The chips are 28 high and 44 to touch. A touch outside the scroller is
        // not given to them on Android, so the lower 8 are inside it, and taken
        // back from the space under the row.
        style={{ marginBottom: -8, zIndex: 1 }}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 10, paddingBottom: 8, gap: 7 }}
      >
        {note ? (
          <Pressable
            onPress={() => setOpen((now) => !now)}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            hitSlop={{ top: 8, bottom: 8 }}
            className={`min-h-[28px] pl-[11px] pr-2 rounded-full flex-row items-center gap-1 active:opacity-60 ${open ? 'bg-foreground' : 'bg-muted'}`}
          >
            <Text className={`text-meta font-semibold ${open ? 'text-background' : 'text-foreground'}`}>
              How it was made
            </Text>
            <Chevron size={14} className={open ? 'text-background' : 'text-foreground'} />
          </Pressable>
        ) : null}
        {tags.map((tag) => (
          <View key={tag} className="min-h-[28px] px-[11px] rounded-full bg-muted justify-center">
            <Text className="text-secondary-foreground text-meta font-semibold">{tag}</Text>
          </View>
        ))}
      </ScrollView>
      {note && open ? (
        <Text className="px-5 pt-2.5 text-secondary-foreground text-body">{note}</Text>
      ) : null}
    </>
  );
}

/**
 * The title and the caption, read as one and cut at three lines, with "more"
 * on the end of the third and the rest in place when it is tapped.
 *
 * Where to cut is measured, not guessed by length: the whole of it is laid
 * out once, unseen, at the card's width, and its first three lines are what is
 * shown, less room for "… more". Cutting at a character count left a short
 * caption with four lines of line breaks cut mid-word, and a long one of
 * narrow letters stopping half way along the line. The web preview cannot
 * measure lines, so there it falls back to a count.
 */
function Words({ title, caption }: { title: string | null; caption: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const text = [title, caption].filter(Boolean).join(' ');
  // What the clamped words show, for the words they were measured on: ''
  // when all of them fit. Keyed by the text, so an edited caption is measured
  // again rather than cut where the old one was.
  const [measured, setMeasured] = useState<{ text: string; cut: string } | null>(null);
  if (!text) return null;
  const cut = measured?.text === text ? measured.cut : null;

  const onMeasure = (e: NativeSyntheticEvent<TextLayoutEventData>) => {
    const lines = e.nativeEvent.lines;
    if (lines.length <= WORDS_LINES) {
      setMeasured({ text, cut: '' });
      return;
    }
    const shown = lines
      .slice(0, WORDS_LINES)
      .map((line) => line.text)
      .join('');
    const room = shown.slice(0, Math.max(0, shown.length - MORE_ROOM));
    // At a word, unless the line was one unbroken word.
    const atWord = room.replace(/\s+\S*$/, '');
    setMeasured({ text, cut: (atWord || room).trimEnd() });
  };

  const webCut = Platform.OS === 'web' && cut === null && text.length > WEB_WORDS_CUT;
  const clamped = !expanded && (Boolean(cut) || webCut);
  const shownText = expanded
    ? text
    : cut
      ? `${cut}… `
      : webCut
        ? `${text.slice(0, WEB_WORDS_CUT).trimEnd()}… `
        : text;
  /** The title stands out of the words it begins. */
  const drawn = (all: string) => (
    <>
      {title ? (
        <Text className="text-foreground font-semibold">{all.slice(0, title.length)}</Text>
      ) : null}
      {all.slice(title?.length ?? 0)}
    </>
  );

  return (
    <View className="mx-5 mt-[7px]">
      {!expanded && cut === null && Platform.OS !== 'web' ? (
        <Text
          onTextLayout={onMeasure}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          className="absolute left-0 right-0 top-0 text-body opacity-0"
        >
          {drawn(text)}
        </Text>
      ) : null}
      <Text
        onPress={clamped ? () => setExpanded(true) : undefined}
        accessibilityRole={clamped ? 'button' : undefined}
        accessibilityHint={clamped ? 'Shows the rest of it' : undefined}
        // Still clamped while it is being measured, so the first frame is not
        // the whole caption collapsing into three lines.
        numberOfLines={expanded || cut === '' ? undefined : WORDS_LINES}
        className="text-secondary-foreground text-body"
      >
        {drawn(shownText)}
        {clamped ? <Text className="text-muted-foreground">more</Text> : null}
      </Text>
    </View>
  );
}
