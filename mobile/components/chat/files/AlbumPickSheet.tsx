import { useEffect, useMemo, useRef } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { ImagesIcon, PlusIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { describeAlbumCount, type Album } from '@/src/api';
import { useInfiniteAlbums } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { IconButton, TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { RemoteImage } from '@/components/RemoteImage';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';

cssInterop(ImagesIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** What the server lets add files: the owner, and upload or manage access. */
function canUploadTo(album: Album): boolean {
  const access = album.my_access;
  return access === undefined || access === 'owner' || access === 'upload' || access === 'manage';
}

/**
 * Add to album, from a chat photo or file: your albums you can add to, and
 * one tap files a copy into it. The copy is made on the server and counts in
 * that album, like an upload.
 */
export function AlbumPickSheet({
  visible,
  busyId,
  onClose,
  onPick,
}: {
  visible: boolean;
  /** The album being added to, while it is. */
  busyId: string | null;
  onClose: () => void;
  onPick: (album: Album) => void;
}) {
  // The new album's form opens once the sheet has gone: iOS shows nothing over
  // one still leaving.
  const makeOne = useRef(false);
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onClosed={() => {
        if (!makeOne.current) return;
        makeOne.current = false;
        router.push('/albums/create');
      }}
      dismissible={!busyId}
    >
      {visible ? (
        <AlbumList
          busyId={busyId}
          onClose={onClose}
          onPick={onPick}
          onNew={() => {
            makeOne.current = true;
            onClose();
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

function AlbumList({
  busyId,
  onClose,
  onPick,
  onNew,
}: {
  busyId: string | null;
  onClose: () => void;
  onPick: (album: Album) => void;
  onNew: () => void;
}) {
  const query = useInfiniteAlbums({ orderBy: 'updated_at', direction: 'desc' });
  const { albums: listed, isLoading, loadFailed, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  const albums = useMemo(() => listed.filter(canUploadTo), [listed]);

  // A page with none you can add to is not the end of the list.
  const searching = albums.length === 0 && !!hasNextPage && !loadFailed;
  useEffect(() => {
    if (searching && !isFetchingNextPage) void fetchNextPage();
  }, [searching, isFetchingNextPage, fetchNextPage]);

  let body;
  if (albums.length === 0 && (isLoading || searching)) {
    body = <RowsSkeleton label="Loading your albums" />;
  } else if (albums.length === 0 && loadFailed) {
    body = <LoadFailed what="your albums" onRetry={() => void refetch()} compact />;
  } else if (albums.length === 0) {
    body = (
      <EmptyState
        compact
        icon={ImagesIcon}
        title="No albums you can add to yet"
        body="Make one, then add photos to it from here."
        action={{ label: 'New album', icon: PlusIcon, onPress: onNew }}
      />
    );
  } else {
    body = (
      <ScrollView style={{ flexShrink: 1 }}>
        {albums.map((album) => {
          const counts = album.counts ? describeAlbumCount(album.counts) : `${album.item_count} files`;
          const busy = busyId === album.id;
          return (
            <ListRow
              key={album.id}
              sheet
              lead={
                <View className="w-12 h-12 rounded-[10px] bg-muted overflow-hidden items-center justify-center">
                  {album.cover_url ? (
                    <RemoteImage source={{ uri: album.cover_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                  ) : (
                    <ImagesIcon size={20} className="text-muted-foreground" />
                  )}
                </View>
              }
              title={album.name}
              note={counts}
              busy={busy}
              disabled={!!busyId && !busy}
              onPress={() => onPick(album)}
              accessibilityHint="Adds a copy here"
            />
          );
        })}
        {hasNextPage ? (
          <TextButton
            label="Show more albums"
            busy={isFetchingNextPage && 'Loading…'}
            onPress={() => void fetchNextPage()}
            className="mx-5"
          />
        ) : null}
      </ScrollView>
    );
  }

  return (
    <View style={{ flexShrink: 1 }}>
      <SheetHeader
        title="Add to album"
        note="A copy goes into the album and counts there, like an upload."
        right={<IconButton icon={XIcon} label="Close" onPress={onClose} disabled={!!busyId} />}
      />
      {body}
    </View>
  );
}
