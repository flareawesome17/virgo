import { useState } from 'react';
import {
  PixelRatio,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router } from 'expo-router';
import {
  BookmarkIcon,
  ChevronRightIcon,
  ImageIcon,
  LockIcon,
  PlusIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { SectionHeading } from '@/components/SectionHeading';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { RemoteImage, stableCacheKey } from '@/components/RemoteImage';
import { ShowcasePostSheet } from '@/components/ShowcasePostSheet';
import { Skeleton } from '@/components/Skeleton';
import { NewShelfSheet } from '@/components/shelves/NewShelfSheet';
import { ShelfMosaic, shelfCoverUrls } from '@/components/shelves/ShelfMosaic';
import {
  useAllKept,
  useMyShowcases,
  useProfileTaste,
  useProfileWork,
  useShelves,
} from '@/src/hooks';
import {
  longEdgeToCover,
  pieceSource,
  showcaseStatus,
  THUMBNAIL_EDGE,
  type ShowcasePiece,
  type ShowcaseStatus,
} from '@/src/api';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { openHref } from '@/src/lib/navigation';

for (const Icon of [BookmarkIcon, ChevronRightIcon, ImageIcon, LockIcon, PlusIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A work card is 4:5, upright. It was 132pt tall whatever its width, which
 * cut a portrait photograph down to a strip across its middle.
 */
const CARD_ASPECT = 5 / 4;
/** Between the photographs of a flush grid: a hairline, not a margin. */
const FLUSH_GAP = 3;

/** Two across. What rounding a card's width down leaves over goes between them, so the right one ends at the margin. */
const GRID = 'flex-row flex-wrap justify-between';
const PAGE_GRID = { paddingHorizontal: PAGE_MARGIN, gap: CARD_GAP };
const FLUSH_GRID = { gap: FLUSH_GAP };

/**
 * The still for a work card: the piece's 640 px thumbnail, or a display copy
 * once the card needs more pixels than that.
 *
 * A card is half the screen across and cropped to its height, so a portrait
 * photograph has to cover the card's width with its short edge. On a phone at
 * 3x that is already more than the thumbnail has, and it was drawn stretched.
 */
function cardStill(piece: ShowcasePiece | undefined, cardWidth: number): string | undefined {
  if (!piece) return undefined;
  const ratio = PixelRatio.get();
  const need = longEdgeToCover(piece, cardWidth * ratio, cardWidth * CARD_ASPECT * ratio);
  return need > THUMBNAIL_EDGE ? pieceSource(piece, need) : piece.url;
}

/**
 * The two halves of a creative: what they made, and what they respond to.
 *
 * One component for both profiles, so the page somebody visits and the page you
 * see of yourself are drawn from the same shape — the old profile had three
 * screens claiming to show the same thing and disagreeing about it.
 *
 * Neither half is the portfolio. `portfolio_items` still exists and still
 * renders below this; showcases are a different object and both are shown until
 * the old one is migrated across.
 *
 * Your own profile reads your own lists rather than the by-handle ones. Those
 * need a handle, and posting does not — so anybody without one saw "You have
 * not posted anything yet" over posts they had made. Your own list also keeps
 * what you made private, marked, which is the only place left to find it again.
 *
 * A piece of work opens in a sheet as the feed's own card, over the profile,
 * rather than on a screen of its own. Your own Kept tab leads with All kept —
 * everything you kept, whatever shelf it is on — as a row of its own, then the
 * shelves two across, and last a dashed tile that makes another.
 */
export function ProfileWorkTaste({
  handle,
  isSelf,
  firstName,
  only,
  flush = false,
  className = 'mt-5',
}: {
  handle: string | undefined;
  isSelf: boolean;
  firstName: string;
  /**
   * One half alone, without the switch: on your own page each is a tab of its
   * own.
   */
  only?: 'work' | 'taste';
  /**
   * The posts edge to edge, photograph against photograph, with no words
   * under them: your own page, where you know what each one is.
   */
  flush?: boolean;
  className?: string;
}) {
  const [chosen, setTab] = useState<'work' | 'taste'>('work');
  const tab = only ?? chosen;
  const [openWork, setOpenWork] = useState<string | null>(null);
  const [addingShelf, setAddingShelf] = useState(false);
  const { width: screenWidth } = useWindowDimensions();
  // Two across, inside the page's margins and the gap between them.
  const shelfSize = Math.floor((screenWidth - 2 * PAGE_MARGIN - CARD_GAP) / 2);
  const cardWidth = flush ? (screenWidth - FLUSH_GAP) / 2 : shelfSize;
  const cardHeight = Math.round(cardWidth * CARD_ASPECT);

  // Both pairs are called, one of them disabled: hooks cannot be chosen by
  // a condition, only switched off by one.
  const visitorWork = useProfileWork(isSelf ? undefined : handle);
  const visitorTaste = useProfileTaste(isSelf ? undefined : handle);
  const ownWork = useMyShowcases({ enabled: isSelf });
  const ownTaste = useShelves({ enabled: isSelf });
  const work = isSelf ? ownWork : visitorWork;
  const taste = isSelf ? ownTaste : visitorTaste;
  // Left out, rather than shown as a failure, by an API that predates it: the
  // shelves under it are still everything there is to see.
  const allKept = useAllKept({ enabled: isSelf });
  const showAllKept = isSelf && allKept.total > 0;

  return (
    <View className={className}>
      {only ? null : (
        <View className="mx-5">
          <SegmentedTabs<typeof tab>
            segments={[
              { key: 'work', label: 'Work' },
              { key: 'taste', label: 'Kept' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>
      )}

      {tab === 'work' ? (
        work.isLoading ? (
          <GridSkeleton width={cardWidth} height={cardHeight} flush={flush} />
        ) : work.loadFailed && work.showcases.length === 0 ? (
          <LoadFailed what="this work" onRetry={() => work.refetch()} compact />
        ) : work.showcases.length === 0 ? (
          <Empty
            icon="work"
            title={isSelf ? 'You have not posted anything yet' : `${firstName} has not posted yet`}
            body={
              isSelf
                ? 'A post is a piece of work and a note on how you made it. It goes on your profile and into the feed.'
                : 'When they post work, it will show up here.'
            }
            action={isSelf ? { label: 'New post', to: '/showcase/new' } : undefined}
          />
        ) : (
          <View className={`${GRID} ${flush ? 'pt-[3px]' : 'pt-5'}`} style={flush ? FLUSH_GRID : PAGE_GRID}>
            {work.showcases.map((showcase) => (
              <Pressable
                key={showcase.id}
                onPress={() => setOpenWork(showcase.id)}
                accessibilityRole="button"
                accessibilityLabel={
                  showcase.title ?? (showcase.category ? `Post, ${showcase.category}` : 'Open this post')
                }
                className="active:opacity-60"
                style={{ width: cardWidth }}
              >
                <View
                  className={`overflow-hidden bg-muted ${flush ? '' : 'rounded-[20px]'}`}
                  style={{ height: cardHeight }}
                >
                  <WorkCardStill piece={showcase.pieces[0]} width={cardWidth} />
                  {isSelf && <StatusBadge status={showcaseStatus(showcase)} />}
                  {showcase.pieces.length > 1 && (
                    <View className="absolute right-2 top-2 rounded-full px-2 py-0.5 bg-scrim/55">
                      <Text className="text-white text-eyebrow font-bold">{showcase.pieces.length}</Text>
                    </View>
                  )}
                </View>
                {showcase.title && !flush ? (
                  <Text className="text-foreground text-body font-semibold mt-2" numberOfLines={1}>
                    {showcase.title}
                  </Text>
                ) : null}
                {flush ? null : (
                  <Text
                    className={`text-muted-foreground text-meta ${showcase.title ? '' : 'mt-2'}`}
                    numberOfLines={1}
                  >
                    {[showcase.category, showcase.keptCount > 0 ? `${showcase.keptCount} kept` : null]
                      .filter(Boolean)
                      .join(' · ') || 'Post'}
                  </Text>
                )}
              </Pressable>
            ))}
            {/* A visitor saw the newest 24 and no way to the rest. */}
            {!isSelf && visitorWork.hasNextPage ? (
              <Button
                tone="quiet"
                label="Show more"
                busy={visitorWork.isFetchingNextPage && 'Loading…'}
                onPress={() => void visitorWork.fetchNextPage()}
                className="w-full"
              />
            ) : null}
          </View>
        )
      ) : taste.isLoading ? (
        <GridSkeleton width={shelfSize} height={shelfSize} />
      ) : taste.loadFailed && taste.shelves.length === 0 ? (
        <LoadFailed what="these shelves" onRetry={() => taste.refetch()} compact />
      ) : taste.shelves.length === 0 && !showAllKept ? (
        <Empty
          icon="taste"
          title={isSelf ? 'Nothing kept yet' : `${firstName} has not kept anything yet`}
          body={
            isSelf
              ? 'Keep work you respond to from the feed. What you keep says as much about you as what you make.'
              : 'What somebody keeps says as much about them as what they make.'
          }
          action={isSelf ? { label: 'Open the feed', to: '/feed' } : undefined}
        />
      ) : (
        <View className="pt-5">
          {showAllKept ? (
            <View className="pb-5" style={{ paddingHorizontal: PAGE_MARGIN }}>
              <FormCard>
                <Pressable
                  onPress={() => router.push('/shelf/all')}
                  accessibilityRole="button"
                  accessibilityLabel={`All kept, ${allKept.total} ${allKept.total === 1 ? 'piece' : 'pieces'}, only you see this list`}
                  className="flex-row items-center gap-4 p-4 active:opacity-60"
                >
                  <ShelfMosaic
                    urls={allKept.entries.slice(0, 4).map((entry) => entry.url)}
                    size={72}
                    radius={14}
                  />
                  <View className="flex-1 min-w-0">
                    <Text className="text-foreground text-body font-semibold">All kept</Text>
                    <View className="flex-row items-center gap-1.5">
                      <LockIcon size={13} className="text-muted-foreground" />
                      <Text className="flex-1 text-muted-foreground text-meta">
                        {allKept.total} {allKept.total === 1 ? 'piece' : 'pieces'} · only you see this
                        list
                      </Text>
                    </View>
                  </View>
                  <ChevronRightIcon size={16} className="text-muted-foreground" />
                </Pressable>
              </FormCard>
            </View>
          ) : null}

          <View style={{ paddingHorizontal: PAGE_MARGIN }}>
            <SectionHeading
              right={
                <Text className="text-muted-foreground text-meta">
                  {taste.shelves.length} {taste.shelves.length === 1 ? 'shelf' : 'shelves'}
                </Text>
              }
            >
              Shelves
            </SectionHeading>
          </View>

          <View className={`${GRID} pt-3`} style={PAGE_GRID}>
            {taste.shelves.map((shelf) => (
              <CollectionCard
                key={shelf.id}
                name={shelf.name}
                count={shelf.count}
                isPrivate={!shelf.isPublic}
                urls={shelfCoverUrls(shelf)}
                size={shelfSize}
                onPress={() =>
                  // Somebody else's shelf has to be read through the public
                  // route: the default is your own, and asking /me/shelves for a
                  // shelf that is not yours answers 404 — every shelf on every
                  // other profile opened as "no longer available". It is told
                  // whose it is, too: the shelf itself does not say.
                  router.push({
                    pathname: '/shelf/[id]',
                    params: isSelf
                      ? { id: shelf.id, name: shelf.name }
                      : { id: shelf.id, name: shelf.name, own: '0', by: firstName },
                  })
                }
              />
            ))}
            {isSelf ? (
              <Pressable
                onPress={() => setAddingShelf(true)}
                accessibilityRole="button"
                accessibilityLabel="New shelf"
                className="rounded-[20px] border border-dashed border-border items-center justify-center gap-2 active:opacity-60"
                style={{ width: shelfSize, height: shelfSize }}
              >
                <PlusIcon size={20} className="text-primary" />
                <Text className="text-primary text-body font-semibold">New shelf</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}

      <ShowcasePostSheet showcaseId={openWork} onClose={() => setOpenWork(null)} />
      {isSelf ? (
        <NewShelfSheet visible={addingShelf} onClose={() => setAddingShelf(false)} />
      ) : null}
    </View>
  );
}

/** A shelf: its mosaic, its name, how much is on it. */
function CollectionCard({
  name,
  count,
  isPrivate,
  urls,
  size,
  onPress,
}: {
  name: string;
  count: number;
  isPrivate: boolean;
  urls: string[];
  size: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${count} kept${isPrivate ? ', private' : ''}`}
      className="active:opacity-60"
      style={{ width: size }}
    >
      <ShelfMosaic urls={urls} size={size} />
      <Text className="text-foreground text-body font-semibold mt-2" numberOfLines={1}>
        {name}
      </Text>
      <Text className="text-muted-foreground text-meta">
        {count} kept{isPrivate ? ' · Private' : ''}
      </Text>
    </Pressable>
  );
}

/** The first four cards of a grid, while it loads, where they will be. */
function GridSkeleton({ width, height, flush = false }: { width: number; height: number; flush?: boolean }) {
  return (
    <View
      className={`${GRID} ${flush ? 'pt-[3px]' : 'pt-5'}`}
      style={flush ? FLUSH_GRID : PAGE_GRID}
      accessible
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
    >
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className={flush ? 'rounded-none' : 'rounded-[20px]'} style={{ width, height }} />
      ))}
    </View>
  );
}

function Empty({
  icon,
  title,
  body,
  action,
}: {
  icon: 'work' | 'taste';
  title: string;
  body: string;
  action?: { label: string; to: string };
}) {
  return (
    <EmptyState
      icon={icon === 'work' ? ImageIcon : BookmarkIcon}
      title={title}
      body={body}
      action={action ? { label: action.label, onPress: () => openHref(action.to) } : undefined}
    />
  );
}

/** Only drawn on your own work, and only when it is not out for everyone. */
function StatusBadge({ status }: { status: ShowcaseStatus }) {
  if (status === 'live') return null;
  // Never posted and taken down are the same thing to the person looking:
  // only they can see it, until they make it public.
  const label = status === 'removed' ? 'Removed by Virgo' : 'Private';
  return (
    <View
      className={`absolute left-2 top-2 rounded-full px-2 py-0.5 ${status === 'removed' ? 'bg-destructive-solid' : 'bg-scrim/55'}`}
    >
      <Text
        className={`text-eyebrow font-bold ${status === 'removed' ? 'text-destructive-foreground' : 'text-white'}`}
      >
        {label}
      </Text>
    </View>
  );
}

/** A work card's picture, with its thumbnail under a display copy while that loads. */
function WorkCardStill({ piece, width }: { piece: ShowcasePiece | undefined; width: number }) {
  const uri = cardStill(piece, width);
  const thumbnail = piece?.url;
  return (
    <RemoteImage
      source={{ uri }}
      placeholder={
        thumbnail && uri !== thumbnail
          ? { uri: thumbnail, cacheKey: stableCacheKey(thumbnail) }
          : undefined
      }
      placeholderContentFit="cover"
      style={{ width, height: Math.round(width * CARD_ASPECT) }}
      contentFit="cover"
    />
  );
}
