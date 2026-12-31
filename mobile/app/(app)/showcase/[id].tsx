import { useCallback, useRef, useState } from 'react';
import {
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type ErrorBoundaryProps } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { CircleAlertIcon, CopyIcon, EllipsisIcon, Maximize2Icon } from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { CommentThread } from '@/components/CommentThread';
import { Button, IconButton, TextButton } from '@/components/Button';
import { FormNotice } from '@/components/Form';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { ShowcaseCard } from '@/components/ShowcaseCard';
import { useShowcaseCardHost } from '@/components/ShowcaseCardHost';
import { feedFrameAspect } from '@/components/ShowcaseMedia';
import { ShowcaseViewer } from '@/components/ShowcaseViewer';
import { isShareable, shareShowcase } from '@/src/lib/showcase-share';
import { DetailFallback } from '@/components/DetailFallback';
import { useAuth, useShowcase } from '@/src/hooks';
import { makerOf, showcaseStatus } from '@/src/api';
import { measureScreenTop } from '@/src/lib/keyboard';
import { usePageBottom } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';
import { KeyboardLift } from '@/components/KeyboardForm';

/**
 * What this screen does instead of taking the app down with it.
 *
 * expo-router renders this in place of the route when its tree throws. Without
 * it a render error here is fatal to the whole app, which is what opening a
 * showcase was doing — and a release build says nothing on the way out, so the
 * one fact that would have identified it never reached anybody.
 *
 * The technical line is not on the page: it says nothing to whoever is reading
 * it. It is one tap from the clipboard instead, for sending to support, which
 * is the only use it has.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const copyDetails = () =>
    Clipboard.setStringAsync(error.message || 'No message').then(
      () => toast('Details copied'),
      () => toast({ text: 'Couldn’t copy the details', icon: 'failed' }),
    );
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Post" />
      <View className="flex-1 px-5 pb-12 justify-center">
        <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
          This post couldn’t be shown
        </Text>
        <Text className="text-muted-foreground text-meta mt-1.5">
          Something went wrong drawing it. Nothing is lost: the post is still there, and
          everything else in the app still works. If it keeps happening, copy the details and
          send them to support.
        </Text>
        <TextButton
          label="Copy the details"
          icon={CopyIcon}
          onPress={() => void copyDetails()}
          className="self-start mt-1"
        />
        <View className="flex-row gap-3 mt-4">
          <Button tone="quiet" label="Go back" onPress={() => goBackOr()} className="flex-1" />
          <Button label="Try again" onPress={() => void retry()} className="flex-1" />
        </View>
      </View>
    </SafeAreaView>
  );
}

/** How much of a film must be on screen for it to keep playing. */
const FILM_VISIBLE = 0.3;

/** The card's own row above its photograph: who made it, Hire and the ⋯. */
const CARD_HEAD = 60;

/**
 * One showcase, whole, on a screen of its own.
 *
 * Nothing in the app opens this any more — the feed, shelves and profiles show
 * a post as a card and in a sheet — but links still do: a notification, a
 * deep link, the composer once something is posted. So it stays, and it draws
 * the post as the same card the feed does, with the same sheets behind its
 * heart, thread, bookmark and ⋯, so a post looks and offers the same things
 * wherever it is. What this screen adds is the thread written out under the
 * card, and a way to look at the pieces full screen.
 */
export default function ShowcaseScreen() {
  // Another screen pushed over this one (a profile, the report sheet's
  // destination) must not leave a film talking behind it.
  const focused = useIsFocused();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { showcase, error, loadFailed, refetch } = useShowcase(id);
  const { user } = useAuth();
  // Share, edit, private or public, delete, report, keep: the cards' own.
  const host = useShowcaseCardHost({ onRemoved: () => goBackOr() });
  const [viewing, setViewing] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const { width } = useWindowDimensions();
  const pageBottom = usePageBottom();
  // Where this screen starts, so the comment box clears the keyboard when a
  // banner pushes the screen down. As the chat does.
  const rootRef = useRef<View>(null);
  const [screenTop, setScreenTop] = useState(0);

  /*
   * Whether the card's film is on screen, so one scrolled past stops. A film
   * on a post played on — sound and all — with its controls far above,
   * because only focus was ever asked.
   */
  const cardTop = useRef(0);
  const viewport = useRef({ y: 0, h: 0 });
  const mediaHeight = showcase ? Math.round(width / feedFrameAspect(showcase.pieces[0])) : 0;
  const [mediaOnScreen, setMediaOnScreen] = useState(true);
  const measureMedia = useCallback(() => {
    const { y, h } = viewport.current;
    if (h === 0 || mediaHeight === 0) return;
    const top = cardTop.current + CARD_HEAD;
    const visible = Math.min(y + h, top + mediaHeight) - Math.max(y, top);
    setMediaOnScreen(visible / mediaHeight >= FILM_VISIBLE);
  }, [mediaHeight]);
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      viewport.current = {
        y: e.nativeEvent.contentOffset.y,
        h: e.nativeEvent.layoutMeasurement.height,
      };
      measureMedia();
    },
    [measureMedia],
  );
  const mine = Boolean(showcase && user && showcase.userId === user.id);
  // Never read straight off the payload: see makerOf.
  const maker = makerOf(showcase);
  // Only ever not 'live' for the owner: nobody else is sent anything else.
  const status = showcase ? showcaseStatus(showcase) : 'live';

  // Gone is not offline. A post taken down or deleted used to say "check your
  // connection", with a Retry that could only ever fail again.
  if (!showcase) {
    return (
      <DetailFallback
        title="Post"
        what="this post"
        gone="The person who posted it took it down or deleted it."
        error={error}
        failed={loadFailed}
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <SafeAreaView
      ref={rootRef}
      edges={['top']}
      className="flex-1 bg-background"
      onLayout={() => measureScreenTop(rootRef.current, setScreenTop)}
    >
      {/* Its back button goes home when a link opened this on a cold start
          and there is nothing to go back to. */}
      <ScreenHeader
        title={showcase.title ?? 'Post'}
        subtitle={`by ${maker.displayName}`}
        right={
          <IconButton
            icon={EllipsisIcon}
            label="More options for this post"
            onPress={() => host.actions.options(showcase, mine)}
          />
        }
      />

      {/* Moves the comment box out from under the keyboard. Android does
          not resize the window for it: the app draws edge to edge. */}
      <KeyboardLift keyboardVerticalOffset={screenTop}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ paddingBottom: pageBottom }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={100}
          onLayout={(e: LayoutChangeEvent) => {
            viewport.current = { ...viewport.current, h: e.nativeEvent.layout.height };
            measureMedia();
          }}
        >
          {mine && status !== 'live' && (
            <StatusBanner
              status={status}
              pending={host.publishing}
              onRestore={() => void host.makePublic(showcase)}
            />
          )}

          <View
            onLayout={(e: LayoutChangeEvent) => {
              cardTop.current = e.nativeEvent.layout.y;
              measureMedia();
            }}
          >
            <ShowcaseCard
              item={showcase}
              mine={mine}
              actions={host.actions}
              filmActive={focused && viewing === null && mediaOnScreen}
              talk={false}
            />
          </View>

          {/* On the card a tap on a photograph is half of a double tap, which
              likes it, so looking closely is a button of its own here. */}
          <Button
            tone="quiet"
            icon={Maximize2Icon}
            label="View full screen"
            accessibilityHint="Opens the pieces full screen, where you can zoom."
            onPress={() => setViewing(0)}
            className="mx-5"
          />

          {showcase.keptCount > 0 && (
            <Text className="text-muted-foreground text-meta px-5 pt-3.5">
              Kept by {showcase.keptCount} {showcase.keptCount === 1 ? 'person' : 'people'}
            </Text>
          )}

          {/* The thread writes its own "Comments" title, with the count. */}
          <CommentThread
            showcaseId={showcase.id}
            isOwner={mine}
            makerId={showcase.userId}
            total={showcase.commentCount}
            // The box is the last thing on the page: once the keyboard has
            // taken its share of the screen, bring the box up into what is left.
            onComposerFocus={() =>
              setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 250)
            }
          />
        </ScrollView>
      </KeyboardLift>

      <ShowcaseViewer
        pieces={showcase.pieces}
        startIndex={viewing ?? 0}
        visible={viewing !== null}
        onClose={() => setViewing(null)}
        title={showcase.title}
        makerName={maker.displayName}
        craftTags={showcase.craftTags}
        onShare={isShareable(showcase) ? () => void shareShowcase(showcase, maker.displayName) : undefined}
      />
      {host.element}
    </SafeAreaView>
  );
}

/**
 * What the owner is told about a post that is not live. Nobody else ever sees
 * one, so this is the only place its state is said out loud.
 */
function StatusBanner({
  status,
  pending,
  onRestore,
}: {
  status: 'draft' | 'down' | 'removed';
  pending: boolean;
  onRestore: () => void;
}) {
  if (status === 'removed') {
    return (
      <View className="mx-5 mt-2 mb-3">
        <FormNotice
          tone="error"
          icon={CircleAlertIcon}
          title="Virgo took this down"
          body="It was reported and reviewed, and only you can see it now. If you think that was a mistake, tell us."
          action={{ label: 'Contact support', onPress: () => router.push('/support') }}
        />
      </View>
    );
  }
  return (
    <View className="mx-5 mt-2 mb-3 rounded-[20px] border border-border/40 bg-card p-4 flex-row items-center gap-3">
      <View className="flex-1">
        <Text className="text-foreground text-body font-semibold">Private</Text>
        <Text className="text-muted-foreground text-meta">Only you can see it.</Text>
      </View>
      <Button label="Make public" busy={pending && 'Saving…'} onPress={onRestore} />
    </View>
  );
}
