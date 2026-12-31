import { canDrawOriginal } from '@/src/lib/draw-original';
import { useEffect, useRef, type ReactNode } from 'react';
import { FilmIcon, ImageIcon, ImagesIcon, SmartphoneIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Button, TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FilterChip } from '@/components/FilterChip';
import { RemoteImage } from '@/components/RemoteImage';
import { Skeleton } from '@/components/Skeleton';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { LoadFailed } from '@/components/LoadFailed';
import { kindOf, useTheme } from '@/src/hooks';
import type { StoredFile } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { PALETTES } from '@/theme';
import { useUploadActions, useUploadQueue } from '@/src/providers/UploadProvider';
import { FilmMark, type PieceKind } from './parts';

cssInterop(SmartphoneIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** A file from the phone on its way into an album, known to the upload queue by its uri. */
export interface PhoneUpload {
  uri: string;
  mimeType: string;
}

type Cell =
  | { kind: 'phone'; key: string }
  | { kind: 'pending'; key: string; upload: PhoneUpload; n: number }
  | { kind: 'file'; key: string; file: StoredFile };

/** Between tiles: a hairline, so the grid reads as one sheet of work. */
const GRID_GAP = 1.5;

/** A tile's still: the thumbnail, never the original. None for a film with no poster. */
export function stillOf(file: StoredFile): string | undefined {
  return (
    (kindOf(file.contentType) === 'video'
      ? file.posterUrl
      : (file.thumbnailUrl ?? (canDrawOriginal(file) ? file.url : null))) ?? undefined
  );
}

/**
 * The library to choose from: the albums as pills, and their work three
 * across, edge to edge, virtualised. It was every file drawn at once, from its
 * full-size original.
 *
 * `header` is what the form says above it (what is chosen, and anything wrong
 * with it), so it scrolls away with the grid rather than pinning a third of
 * the screen.
 */
export function WorkPicker({
  header,
  albums,
  albumId,
  onAlbum,
  only,
  onShowAll,
  files,
  state,
  hasMore,
  loadingMore,
  onMore,
  onRetry,
  onUpload,
  phone,
  pending = [],
  picked,
  hasFilm,
  filmAlone,
  noMixing,
  onToggle,
}: {
  header: ReactNode;
  albums: { id: string; name: string }[];
  /** Undefined is everything. */
  albumId: string | undefined;
  onAlbum: (id: string | undefined) => void;
  /** The grid holds only these; both kinds without it. */
  only?: PieceKind;
  onShowAll: () => void;
  files: StoredFile[];
  state: 'loading' | 'failed' | 'ready';
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onRetry: () => void;
  onUpload: () => void;
  /**
   * "From your phone", the first tile (board 316): opens the phone's picker
   * and uploads into `saveTo`, the album new photos go to. Left out, the
   * tile is not drawn.
   */
  phone?: { onPick: () => void; busy: boolean; saveTo: string | null; onChangeSaveTo?: () => void };
  /** Picked from the phone and still on their way, drawn after the tile, numbered on from `picked`. */
  pending?: PhoneUpload[];
  picked: string[];
  hasFilm: boolean;
  /** Said to a screen reader on a tile the rule has dimmed. */
  filmAlone: string;
  noMixing: string;
  onToggle: (file: StoredFile, still: string | undefined, kind: PieceKind) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { width } = useWindowDimensions();
  const tile = (width - GRID_GAP * 2) / 3;
  const onlyLabel = only === 'video' ? 'Films' : 'Photos';

  const top = (
    <View className="pt-4 pb-3 gap-3">
      {header}

      {phone?.saveTo ? (
        <View className="px-5 flex-row items-center gap-3">
          <Text className="flex-1 text-muted-foreground text-meta">
            New photos from your phone go to{' '}
            <Text className="text-foreground font-semibold">{phone.saveTo}</Text>
          </Text>
          {phone.onChangeSaveTo ? (
            <TextButton
              small
              label="Change"
              accessibilityLabel={`Change where new photos go. Now ${phone.saveTo}`}
              onPress={phone.onChangeSaveTo}
              className="-my-3"
            />
          ) : null}
        </View>
      ) : null}

      {/* Where to look. What is chosen stays chosen across albums. */}
      {(albums.length > 0 || only) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, gap: 8 }}
        >
          {only ? (
            // On, and a tap takes it off: the cross says so.
            <FilterChip
              on
              icon={XIcon}
              label={onlyLabel}
              accessibilityLabel={`Showing only ${onlyLabel.toLowerCase()}. Show everything`}
              onPress={onShowAll}
            />
          ) : null}
          {[{ id: undefined, name: 'All uploads' }, ...albums].map((album) => (
            <FilterChip
              key={album.id ?? 'all'}
              label={album.name}
              on={album.id === albumId}
              onPress={() => onAlbum(album.id)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );

  const bottom = (
    <>
      {state === 'ready' && hasMore ? (
        <Button
          tone="quiet"
          label="Show more"
          busy={loadingMore && 'Loading…'}
          onPress={onMore}
          className="mx-5 mt-4"
        />
      ) : null}
      <View style={{ height: 24 }} />
    </>
  );

  const cells: Cell[] =
    state === 'ready'
      ? [
          ...(phone ? [{ kind: 'phone' as const, key: 'phone' }] : []),
          ...pending.map((upload, i) => ({ kind: 'pending' as const, key: upload.uri, upload, n: picked.length + i + 1 })),
          ...files.map((file) => ({ kind: 'file' as const, key: file.key, file })),
        ]
      : [];
  const nothing =
    state === 'loading' ? (
      <GridSkeleton tile={tile} />
    ) : state === 'failed' ? (
      <LoadFailed what="your work" onRetry={onRetry} compact />
    ) : only === 'video' ? (
      <EmptyState
        compact
        icon={FilmIcon}
        title="No films to post here yet"
        body="One shows once its preview is ready."
      />
    ) : only ? (
      <EmptyState compact icon={ImageIcon} title="No photographs to post here yet" />
    ) : albumId ? (
      <EmptyState
        compact
        icon={ImagesIcon}
        title="Nothing in this album can be posted yet"
        body="Photographs show here once they are uploaded, and films once their preview is ready."
      />
    ) : (
      <EmptyState
        compact
        icon={ImagesIcon}
        title="Nothing to post yet"
        body={
          phone
            ? 'Your photographs and films live in albums, and there are none here yet. Choose some from your phone above.'
            : 'Your photographs and films live in albums, and there are none here yet. Upload some first and they will show up here.'
        }
        action={phone ? undefined : { label: 'Upload', onPress: onUpload }}
      />
    );

  return (
    <FlatList
      className="flex-1"
      data={cells}
      keyExtractor={(cell) => cell.key}
      numColumns={3}
      columnWrapperStyle={{ gap: GRID_GAP }}
      contentContainerStyle={{ gap: GRID_GAP }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      initialNumToRender={18}
      windowSize={7}
      ListHeaderComponent={top}
      ListFooterComponent={
        <>
          {state !== 'ready' || files.length === 0 ? nothing : null}
          {bottom}
        </>
      }
      renderItem={({ item: cell }) => {
        if (cell.kind === 'phone') {
          return (
            <Pressable
              onPress={phone?.onPick}
              disabled={phone?.busy}
              accessibilityRole="button"
              accessibilityLabel="From your phone. Choose photos or a film on this phone to post"
              accessibilityState={{ busy: phone?.busy }}
              style={{ width: tile, height: tile, borderWidth: 1.5, borderStyle: 'dashed', borderColor: palette.primary }}
              className="items-center justify-center gap-1.5 bg-primary/10 active:opacity-60"
            >
              {phone?.busy ? (
                <ActivityIndicator color={palette.primary} />
              ) : (
                <SmartphoneIcon size={22} className="text-primary" />
              )}
              <Text className="text-primary text-meta font-bold text-center">
                {phone?.busy ? 'Preparing…' : 'From your\nphone'}
              </Text>
            </Pressable>
          );
        }
        if (cell.kind === 'pending') return <PendingTile upload={cell.upload} n={cell.n} size={tile} />;
        const file = cell.file;
        const at = picked.indexOf(file.key);
        const on = at >= 0;
        const film = kindOf(file.contentType) === 'video';
        const still = stillOf(file);
        // Dimmed rather than hidden: still tappable, to say why and offer
        // the swap.
        const blocked = !on && (film ? picked.length > 0 : hasFilm);
        return (
          <Pressable
            onPress={() => onToggle(file, still, film ? 'video' : 'image')}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={
              on
                ? `Chosen, number ${at + 1}. Remove.`
                : film
                  ? `Choose this film${blocked ? `. ${filmAlone}` : ''}`
                  : `Choose this photograph${blocked ? `. ${noMixing}` : ''}`
            }
            style={{ width: tile, height: tile, overflow: 'hidden', opacity: blocked ? 0.4 : 1 }}
            className="bg-muted active:opacity-60"
          >
            {still ? (
              <RemoteImage source={{ uri: still }} style={{ flex: 1 }} recyclingKey={file.key} />
            ) : film ? (
              <View className="flex-1 items-center justify-center bg-secondary">
                <VideoThumbnail size={Math.round(tile * 0.5)} />
              </View>
            ) : null}
            {film ? <FilmMark durationMs={file.durationMs} /> : null}
            {on ? (
              <>
                {/* The ring is drawn over the photograph, inside the tile, so
                    choosing one does not move its neighbours. */}
                <View
                  pointerEvents="none"
                  className="absolute inset-0"
                  style={{ borderWidth: 3, borderColor: palette.action }}
                />
                <View
                  pointerEvents="none"
                  className="absolute right-1 top-1 h-7 min-w-7 px-1.5 rounded-full bg-action items-center justify-center border-2 border-white"
                >
                  <Text className="text-meta font-bold text-action-foreground">{at + 1}</Text>
                </View>
              </>
            ) : (
              <View
                pointerEvents="none"
                className="absolute right-1.5 top-1.5 w-6 h-6 rounded-full border-2 border-white bg-scrim/25"
              />
            )}
          </Pressable>
        );
      }}
    />
  );
}

/** The library in outline, while its first page loads. */
function GridSkeleton({ tile }: { tile: number }) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ gap: GRID_GAP }}
    >
      {[0, 1, 2, 3].map((row) => (
        <View key={row} className="flex-row" style={{ gap: GRID_GAP }}>
          {[0, 1, 2].map((column) => (
            <Skeleton key={column} className="rounded-none" style={{ width: tile, height: tile }} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * A photo or film from the phone, going up (board 316): the phone's own copy,
 * dimmed, with the share sent and the number it will take. It reads the queue
 * itself, so only this tile redraws as the bytes go.
 */
function PendingTile({ upload, n, size }: { upload: PhoneUpload; n: number; size: number }) {
  const { tasks } = useUploadQueue();
  const { retry } = useUploadActions();
  const task = tasks.find((t) => t.uri === upload.uri);
  const film = upload.mimeType.startsWith('video/');
  const failed = task?.status === 'failed';
  const sent = task?.status === 'done';
  const line = failed
    ? 'Didn’t upload. Tap to retry'
    : sent
      ? film ? 'Preparing the film…' : 'Adding…'
      : `${Math.round((task?.progress ?? 0) * 100)}%`;
  return (
    <Pressable
      onPress={failed && task ? () => retry(task.id) : undefined}
      disabled={!failed}
      accessibilityRole={failed ? 'button' : undefined}
      accessibilityLabel={`From your phone, number ${n}. ${line}`}
      style={{ width: size, height: size, overflow: 'hidden' }}
      className="bg-muted active:opacity-60"
    >
      {film ? (
        <View className="flex-1 items-center justify-center bg-secondary">
          <VideoThumbnail size={Math.round(size * 0.5)} />
        </View>
      ) : (
        <RemoteImage source={{ uri: upload.uri }} style={{ flex: 1 }} recyclingKey={upload.uri} />
      )}
      <View pointerEvents="none" className="absolute inset-0 items-center justify-center bg-scrim/55 px-2">
        {!failed && !sent ? <ActivityIndicator color="white" /> : null}
        <Text className="text-white text-meta font-semibold text-center mt-1">{line}</Text>
      </View>
      <View
        pointerEvents="none"
        className="absolute right-1 top-1 h-7 min-w-7 px-1.5 rounded-full bg-action items-center justify-center border-2 border-white"
      >
        <Text className="text-meta font-bold text-action-foreground">{n}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Says when a phone file has arrived in its album, with the key the album now
 * lists it under, so the form can choose it. Draws nothing; reading the queue
 * here keeps the form itself from redrawing for every percent.
 */
export function PhoneUploadWatcher({
  pending,
  onArrived,
  onFailed,
}: {
  pending: PhoneUpload[];
  onArrived: (uri: string, key: string) => void;
  onFailed?: (uri: string) => void;
}) {
  const { tasks } = useUploadQueue();
  const told = useRef(new Set<string>());
  useEffect(() => {
    for (const upload of pending) {
      const task = tasks.find((t) => t.uri === upload.uri);
      if (!task || told.current.has(upload.uri)) continue;
      if (task.status === 'done' && task.key) {
        told.current.add(upload.uri);
        onArrived(upload.uri, task.key);
      } else if (task.status === 'failed') {
        onFailed?.(upload.uri);
      }
    }
  }, [tasks, pending, onArrived, onFailed]);
  return null;
}
