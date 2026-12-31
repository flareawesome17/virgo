import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { RemoteImage } from '@/components/RemoteImage';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { FilmIcon, UploadIcon } from 'lucide-react-native';
import { useAlbum, useAlbumFiles } from '@/src/hooks';
import { EmptyState } from '@/components/EmptyState';
import { LightStatusBar } from '@/components/LightStatusBar';
import { LoadFailed } from '@/components/LoadFailed';
import { goBackOr } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { ViewerBar } from '@/components/ViewerBar';
import { INK_ROOM } from '@/src/lib/ink-room';
import { usePageBottom } from '@/src/lib/layout';
import { useVideoPlayback } from '@/src/providers/VideoPlayerProvider';
import {
  DEFAULT_DENSITY,
  densitiesFor,
  HAIRLINE,
  clock,
  toSections,
  type MediaRow,
} from '@/src/lib/media-grid';
import { PALETTES } from '@/theme';

/** Narrower than this, a tile has no room for "Getting ready". */
const ROOM_FOR_WORDS = 96;

/**
 * An album's films, on their own, in a room that is dark in both themes: its
 * bar, its headings and its empty and failed states are in light ink.
 */
export default function VideosScreen() {
  const params = useLocalSearchParams<{
    albumId: string;
    /** A film to open straight away — the one tapped in the album grid. */
    key?: string;
    section?: string;
    order?: string;
    picked?: string;
  }>();
  const { albumId } = params;
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pageBottom = usePageBottom();
  // Which film is playing belongs to the app now, not to this screen — that
  // is what lets it keep playing after you go back to the album.
  const { open: openFilm } = useVideoPlayback();
  const [refreshing, setRefreshing] = useState(false);
  const [density, setDensity] = useState(DEFAULT_DENSITY);
  const { data: album, refetch: refetchAlbum } = useAlbum(albumId);
  // Films only, filtered by the server. Taken from the whole mixed album
  // before, the Films room of a wedding stayed empty until enough pages of
  // photographs had loaded to reach the first film.
  const filesQuery = useAlbumFiles(albumId, {
    kind: 'video',
    section: params.section || undefined,
    order: params.order === 'oldest' ? 'oldest' : undefined,
    picked: params.picked === '1' ? true : undefined,
  });
  const files = filesQuery.videos;

  // A link to one film opens it, once. Through the shared player, the same
  // way a tap on a tile does — this screen no longer owns a player of its own,
  // so there is no local "selected" film to set.
  const openedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!params.key || openedKey.current === params.key) return;
    const film = files.find((file) => file.key === params.key);
    if (!film) return;
    openedKey.current = params.key;
    openFilm(film, files);
  }, [files, params.key, openFilm]);

  const densities = densitiesFor(width);
  const columns = densities[density];
  const tile = (width - HAIRLINE * (columns - 1)) / columns;
  const sections = useMemo(() => toSections(files, columns), [files, columns]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchAlbum(), filesQuery.refetch()]);
    setRefreshing(false);
  }, [refetchAlbum, filesQuery]);

  const changeDensity = useCallback((step: number) => {
    setDensity((current) => {
      const next = Math.min(Math.max(current + step, 0), densities.length - 1);
      if (next !== current) void Haptics.selectionAsync();
      return next;
    });
  }, [densities.length]);

  const pinch = useMemo(
    () =>
      Gesture.Pinch().onEnd((event) => {
        const step = event.scale > 1.15 ? -1 : event.scale < 0.87 ? 1 : 0;
        if (step !== 0) runOnJS(changeDensity)(step);
      }),
    [changeDensity],
  );

  const renderRow = useCallback(
    ({ item: row }: { item: MediaRow }) => (
      <View
        className="flex-row"
        style={{ gap: HAIRLINE, marginBottom: HAIRLINE }}
      >
        {row.items.map((file) => {
          const waiting = tile < ROOM_FOR_WORDS ? '…' : 'Getting ready';
          const length = file.durationMs
            ? clock(file.durationMs / 1000)
            : file.processingStatus === 'pending'
              ? waiting
              : null;
          return (
            <Pressable
              key={file.key}
              onPress={() => openFilm(file, files)}
              style={{ width: tile, height: tile }}
              className="bg-white/[0.04] active:opacity-60"
              accessibilityRole="button"
              accessibilityLabel={`Play ${file.originalName}${
                file.durationMs
                  ? `, ${clock(file.durationMs / 1000)}`
                  : file.processingStatus === 'pending'
                    ? ', getting ready'
                    : ''
              }`}
            >
              {file.posterUrl ? (
                <RemoteImage
                  source={{ uri: file.posterUrl }}
                  style={{ width: '100%', height: '100%' }}
                  contentFit="cover"
                  transition={140}
                  recyclingKey={file.key}
                />
              ) : (
                <View className="flex-1 items-center justify-center">
                  <VideoThumbnail size={Math.min(72, Math.round(tile * 0.46))} />
                </View>
              )}
              {/* Its length, bottom right, as on a film in the album's own grid. */}
              {length ? (
                <View className="absolute right-1 bottom-1 max-w-[92%] rounded-md bg-scrim/70 px-1.5 py-0.5">
                  <Text numberOfLines={1} className="text-white text-eyebrow font-semibold">
                    {length}
                    {INK_ROOM}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
        {row.items.length < columns &&
          Array.from({ length: columns - row.items.length }).map((_, index) => (
            <View key={`gap-${index}`} style={{ width: tile, height: tile }} />
          ))}
      </View>
    ),
    [columns, tile, files, openFilm],
  );

  return (
    <View className="flex-1" style={{ backgroundColor: PALETTES.dark.background }}>
      <LightStatusBar />
      <ViewerBar
        solid
        top={insets.top}
        title={album?.name || 'Films'}
        // Not "0 films" while they are on their way.
        detail={
          filesQuery.data
            ? `${filesQuery.counts.video.toLocaleString()} ${filesQuery.counts.video === 1 ? 'film' : 'films'}`
            : undefined
        }
        onClose={() => goBackOr(`/albums/${albumId}`)}
      />
      <GestureDetector gesture={pinch}>
        <View className="flex-1">
          <SectionList
            sections={sections}
            keyExtractor={(row) => `${columns}-${row.firstIndex}`}
            renderItem={renderRow}
            renderSectionHeader={({ section }) => (
              <View className="px-5 pt-4 pb-2.5" style={{ backgroundColor: PALETTES.dark.background }}>
                <Text accessibilityRole="header" className="text-white text-body font-bold">
                  {section.title}
                </Text>
              </View>
            )}
            stickySectionHeadersEnabled
            contentContainerStyle={{ flexGrow: 1, paddingBottom: pageBottom }}
            onEndReachedThreshold={0.6}
            onEndReached={() => {
              if (filesQuery.hasNextPage && !filesQuery.isFetchingNextPage) {
                filesQuery.fetchNextPage();
              }
            }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                // The room is dark whatever the phone's theme, so the dark one's colour.
                tintColor={PALETTES.dark.primary}
              />
            }
            ListEmptyComponent={
              filesQuery.isLoading ? (
                <CardListSkeleton onDark />
              ) : filesQuery.loadFailed ? (
                <LoadFailed onDark what="these films" onRetry={() => void filesQuery.refetch()} />
              ) : (
                <EmptyState
                  fill
                  onDark
                  icon={FilmIcon}
                  title="No films yet"
                  body="Upload a video and Virgo will prepare it for playback."
                  action={{
                    label: 'Upload video',
                    onPress: () => router.push(`/albums/upload?albumId=${albumId}&kind=media`),
                    icon: UploadIcon,
                  }}
                />
              )
            }
          />
        </View>
      </GestureDetector>
    </View>
  );
}
