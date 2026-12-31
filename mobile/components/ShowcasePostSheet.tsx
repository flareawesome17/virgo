import { useCallback, useRef } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { ImageOffIcon, XIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { SheetHeader } from '@/components/SheetHeader';
import { FeedSkeleton } from '@/components/Skeleton';
import { ShowcaseCard } from '@/components/ShowcaseCard';
import { useShowcaseCardHost } from '@/components/ShowcaseCardHost';
import { useAuth, useShowcase } from '@/src/hooks';
import { ApiError } from '@/src/api';

/** The API answers "not yours" and "not there" alike, so ids cannot be probed. */
const isGone = (error: unknown) =>
  error instanceof ApiError && (error.status === 404 || error.status === 403);

/**
 * One post, opened from a grid — a shelf, All kept, a profile's work — in a
 * sheet over it, drawn as the same card the feed draws.
 *
 * A sheet rather than a screen: the grid is where somebody is, and the post is
 * a look at one of its tiles. The card's own sheets (comments, keep, ⋯) open
 * over this one, and anything that leaves — a profile, Edit — closes this
 * first, so the next screen is not pushed underneath it.
 *
 * A post that has gone since the grid was loaded says so, with `onRemove`
 * offered to clear its tile away.
 *
 * Opened from a shelf it says so in its title, and the keeper's reason sits
 * in a quiet card above the post: "Why you kept it" on a shelf of your own,
 * "Why it was kept" on somebody else's.
 */
export function ShowcasePostSheet({
  showcaseId,
  onClose,
  note,
  title,
  noteLabel = 'Why it was kept',
  onRemove,
  removeLabel = 'Remove from this shelf',
}: {
  /** The post to show, or null for none. */
  showcaseId: string | null;
  onClose: () => void;
  /** What the keeper wrote about why they kept it, shown above the post. */
  note?: string | null;
  /** Where it was opened from ("From your shelf"). The post's own title without one. */
  title?: string;
  /** What the note is called: whose reason it is. */
  noteLabel?: string;
  /** Taking it off the shelf it was opened from, when that shelf is yours. */
  onRemove?: (showcaseId: string) => Promise<unknown>;
  removeLabel?: string;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const { user } = useAuth();
  const { showcase, error, loadFailed, refetch } = useShowcase(showcaseId ?? undefined);

  // What to do once the sheet has gone: the push a card asked for.
  const after = useRef<(() => void) | null>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const leave = useCallback((then: () => void) => {
    after.current = then;
    latestClose.current();
  }, []);
  const host = useShowcaseCardHost({ leave, onRemoved: () => latestClose.current() });

  const question = useConfirm();
  const remove = () => {
    if (!showcaseId || !onRemove) return;
    question.ask({
      title: `${removeLabel}?`,
      message: 'It stays in the feed and on their profile.',
      confirmLabel: 'Remove',
      busyLabel: 'Removing…',
      onConfirm: () => onRemove(showcaseId),
      onDone: () => latestClose.current(),
    });
  };

  const gone = !showcase && isGone(error);

  return (
    <BottomSheet
      visible={showcaseId !== null}
      onClose={onClose}
      onClosed={() => {
        const run = after.current;
        after.current = null;
        run?.();
      }}
      surface="background"
      closeLabel="Close the post"
    >
      {/* As tall as the sheet may be, shrinking only for a small screen. */}
      <View style={{ height: windowHeight, flexShrink: 1 }}>
        <SheetHeader
          title={title ?? showcase?.title ?? 'Post'}
          right={
            <>
              {onRemove && showcase ? (
                <TextButton
                  tone="danger"
                  icon={null}
                  label="Take it off"
                  accessibilityLabel={removeLabel}
                  onPress={remove}
                  className="px-2"
                />
              ) : null}
              <IconButton icon={XIcon} label="Close" onPress={onClose} />
            </>
          }
        />

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
        >
          {note && showcase ? (
            <View className="mx-5 mb-2 p-4 rounded-[14px] bg-muted gap-0.5">
              <Text className="text-muted-foreground text-meta font-semibold">
                {noteLabel}
              </Text>
              <Text className="text-secondary-foreground text-body italic">
                {note}
              </Text>
            </View>
          ) : null}

          {showcase ? (
            <ShowcaseCard
              item={showcase}
              mine={Boolean(user && showcase.userId === user.id)}
              actions={host.actions}
              filmActive={showcaseId !== null}
            />
          ) : gone ? (
            // Deleted, made private or taken down since the grid was drawn.
            // Not a connection problem, and a Retry could only fail again.
            <EmptyState
              compact
              icon={ImageOffIcon}
              title="This post is no longer available"
              body="Whoever posted it took it down or deleted it."
              action={onRemove ? { label: removeLabel, onPress: remove } : undefined}
            />
          ) : loadFailed ? (
            <LoadFailed what="this post" onRetry={() => refetch()} compact />
          ) : (
            // The feed's outline, under the name of what is loading here.
            <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading the post">
              <View importantForAccessibility="no-hide-descendants">
                <FeedSkeleton />
              </View>
            </View>
          )}
        </ScrollView>
      </View>
      {host.element}
      {question.element}
    </BottomSheet>
  );
}
