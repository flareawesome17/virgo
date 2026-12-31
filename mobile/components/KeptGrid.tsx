import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View, useWindowDimensions } from 'react-native';
import { RemoteImage } from '@/components/RemoteImage';
import { ShowcasePostSheet } from '@/components/ShowcasePostSheet';
import { Skeleton } from '@/components/Skeleton';
import { useTheme } from '@/src/hooks';
import { makerOf, type ShelfEntry } from '@/src/api';
import { usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/** Between tiles: enough to tell one from the next, no more. */
const GAP = 1.5;
/** A tile is upright, 4:5: most of what is kept is a portrait photograph. */
const TILE_ASPECT = 5 / 4;
/** Between the screen's header and the first row. */
const TOP = 7;

/** A tile's size: three across, edge to edge. */
function useTile() {
  const { width } = useWindowDimensions();
  const tile = (width - GAP * 2) / 3;
  return { tile, tileHeight: Math.round(tile * TILE_ASPECT) };
}

/** The grid in outline, while it loads. */
export function KeptGridSkeleton() {
  const { tile, tileHeight } = useTile();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ gap: GAP, paddingTop: TOP }}
    >
      {[0, 1, 2].map((row) => (
        <View key={row} className="flex-row" style={{ gap: GAP }}>
          {[0, 1, 2].map((column) => (
            <Skeleton key={column} className="rounded-none" style={{ width: tile, height: tileHeight }} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * What is on a shelf, three across in upright tiles, the way a saved
 * collection is laid out everywhere else: many at a glance, each one a tap
 * from the whole post.
 *
 * A tile is a thumbnail and is cropped like one; the post it opens, in a
 * sheet over the grid, is the work whole, with whoever made it credited at
 * the top and the keeper's note above that. It was one full-width picture
 * after another, two to a screen, cropped to a band 200 points tall.
 *
 * A tile carries no film or set mark: an entry says neither whether it is a
 * film nor how many pieces it has.
 *
 * `onRemove` takes a post off the shelf from the sheet — for your own shelves
 * only, and the way to clear a tile whose post has gone.
 */
export function KeptGrid({
  entries,
  onRemove,
  removeLabel,
  onRefresh,
  postTitle,
  noteLabel,
}: {
  entries: ShelfEntry[];
  onRemove?: (showcaseId: string) => Promise<unknown>;
  removeLabel?: string;
  onRefresh?: () => Promise<unknown>;
  /** What the opened post is titled ("From your shelf"); its own title without one. */
  postTitle?: string;
  /** What the keeper's note is called on the opened post. */
  noteLabel?: string;
}) {
  const { tile, tileHeight } = useTile();
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [open, setOpen] = useState<ShelfEntry | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    await onRefresh().catch(() => undefined);
    setRefreshing(false);
  }, [onRefresh]);

  const renderItem = useCallback(
    ({ item: entry }: { item: ShelfEntry }) => (
      <Pressable
        onPress={() => setOpen(entry)}
        accessibilityRole="button"
        accessibilityLabel={`${entry.title ?? 'A post'} by ${makerOf(entry).displayName}. Open the post.`}
        className="bg-muted active:opacity-60"
        style={{ width: tile, height: tileHeight }}
      >
        <RemoteImage
          source={{ uri: entry.url }}
          style={{ width: tile, height: tileHeight }}
          contentFit="cover"
          recyclingKey={entry.showcaseId}
        />
      </Pressable>
    ),
    [tile, tileHeight],
  );

  return (
    <>
      <FlatList
        data={entries}
        keyExtractor={(entry) => entry.showcaseId}
        numColumns={3}
        renderItem={renderItem}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={{ gap: GAP, paddingTop: TOP, paddingBottom: pageBottom }}
        initialNumToRender={18}
        windowSize={7}
        showsVerticalScrollIndicator={false}
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />
          ) : undefined
        }
      />
      <ShowcasePostSheet
        showcaseId={open?.showcaseId ?? null}
        note={open?.note}
        title={postTitle}
        noteLabel={noteLabel}
        onClose={() => setOpen(null)}
        onRemove={onRemove}
        removeLabel={removeLabel}
      />
    </>
  );
}
