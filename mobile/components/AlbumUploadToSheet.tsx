import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { FolderPlusIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { RemoteImage } from '@/components/RemoteImage';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { useUploadPicker } from '@/components/upload/useUploadPicker';
import { useTheme } from '@/src/hooks';
import { albumContents } from '@/src/lib/workspaces';
import type { Album } from '@/src/api';
import { PALETTES } from '@/theme';

/**
 * "Upload to which album?", inside a workspace (Round 5, board 295).
 *
 * Only that workspace's albums, and a new one there. It went to the Upload
 * screen, which listed every album from every workspace, and after one was
 * chosen "Photos and videos" had to be tapped a second time. Choosing an
 * album here opens the phone's photo picker straight away.
 */
export function AlbumUploadToSheet({
  visible,
  workspaceName,
  albums,
  loading,
  failed,
  onRetry,
  onChoose,
  onNewAlbum,
  onClose,
  onClosed,
}: {
  visible: boolean;
  /** The workspace the list is narrowed to; left out on the Upload screen, which lists all yours. */
  workspaceName?: string;
  albums: Album[];
  /** The list is on its way, or could not load: said here while there are none to show. */
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  onChoose: (album: Album) => void;
  /** Leave out where a new album can't be made here. */
  onNewAlbum?: () => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      {/* The title stays; the albums scroll once there are more than fit. */}
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader
          title="Upload to which album?"
          note={workspaceName ? `Only albums in ${workspaceName}` : 'Albums you can add to'}
        />
        <ScrollView style={{ flexShrink: 1 }} alwaysBounceVertical={false}>
          {albums.length > 0 ? null : failed && onRetry ? (
            <LoadFailed what="your albums" onRetry={onRetry} compact />
          ) : loading ? (
            <RowsSkeleton label="Loading your albums" />
          ) : null}
          {albums.map((album) => (
            <ListRow
              key={album.id}
              sheet
              lead={
                <View className="w-11 h-11 rounded-xl overflow-hidden bg-muted">
                  {album.cover_url ? (
                    <RemoteImage source={{ uri: album.cover_url }} style={{ width: 44, height: 44 }} contentFit="cover" />
                  ) : null}
                </View>
              }
              title={album.name}
              note={albumContents(album)}
              onPress={() => onChoose(album)}
              accessibilityHint="Opens your photos to choose from"
            />
          ))}
          {onNewAlbum ? (
            <ListRow
              sheet
              lead={
                <View className="w-11 h-11 rounded-xl bg-muted items-center justify-center">
                  <FolderPlusIcon size={20} color={palette.primary} />
                </View>
              }
              title={workspaceName ? `A new album in ${workspaceName}` : 'A new album'}
              onPress={onNewAlbum}
            />
          ) : null}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}

/**
 * The workspace's Upload button, end to end: one album goes straight to the
 * picker; several ask which first, then open the picker once the sheet has
 * gone (iOS will not present the picker over a sheet still leaving). What is
 * chosen starts uploading, and the album opens to show it going up.
 */
export function useAlbumUploadTo({
  albums,
  userId,
  onNoAlbum,
}: {
  /** The albums files may be added to, already narrowed to this workspace. */
  albums: Album[];
  userId: string | undefined;
  /** Upload tapped with no album to add to. */
  onNoAlbum?: () => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [target, setTarget] = useState<Album | null>(null);
  const [asked, setAsked] = useState(0);
  const chosen = useRef<Album | null>(null);
  // Only against your own storage when the album is yours (useUploadPicker).
  const billedToMe = !target || (target.my_access ? target.my_access === 'owner' : target.user_id === userId);
  const picker = useUploadPicker({ albumId: target?.id, albumName: target?.name, billedToMe });

  // Once the target is set the picker is rebuilt for it; the pick waits a
  // render for that, which is what this effect is.
  useEffect(() => {
    if (!asked || !target) return;
    const albumId = target.id;
    void picker.pick('media').then((sent) => {
      if (sent > 0) router.push(`/albums/${albumId}`);
    });
    // Only on a new ask: `picker` changes with every upload it hands over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  const pickInto = (album: Album) => {
    setTarget(album);
    setAsked((n) => n + 1);
  };

  const start = () => {
    if (albums.length === 0) {
      onNoAlbum?.();
      return;
    }
    if (albums.length === 1) {
      pickInto(albums[0]);
      return;
    }
    setSheetOpen(true);
  };

  return {
    start,
    busy: picker.busy,
    sheet: {
      visible: sheetOpen,
      albums,
      onChoose: (album: Album) => {
        chosen.current = album;
        setSheetOpen(false);
      },
      onClose: () => setSheetOpen(false),
      onClosed: () => {
        const album = chosen.current;
        chosen.current = null;
        if (album) pickInto(album);
      },
    },
  };
}
