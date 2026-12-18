import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ChevronRightIcon, FolderPlusIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { RemoteImage } from '@/components/RemoteImage';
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
  onChoose,
  onNewAlbum,
  onClose,
  onClosed,
}: {
  visible: boolean;
  /** The workspace the list is narrowed to; left out on the Upload screen, which lists all yours. */
  workspaceName?: string;
  albums: Album[];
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
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}
      >
        <Text className="text-foreground text-heading font-bold" accessibilityRole="header">
          Upload to which album?
        </Text>
        <Text className="text-muted-foreground text-meta mt-1 mb-2" numberOfLines={1}>
          {workspaceName ? `Only albums in ${workspaceName}` : 'Albums you can add to'}
        </Text>
        {albums.map((album, index) => (
          <Pressable
            key={album.id}
            onPress={() => onChoose(album)}
            accessibilityRole="button"
            accessibilityLabel={`${album.name}, ${albumContents(album)}`}
            accessibilityHint="Opens your photos to choose from"
            className={`min-h-[60px] flex-row items-center gap-3 py-2 active:opacity-60 ${
              index > 0 ? 'border-t border-border' : ''
            }`}
          >
            <View className="w-11 h-11 rounded-xl overflow-hidden bg-muted">
              {album.cover_url ? (
                <RemoteImage source={{ uri: album.cover_url }} style={{ width: 44, height: 44 }} contentFit="cover" />
              ) : null}
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {album.name}
              </Text>
              <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                {albumContents(album)}
              </Text>
            </View>
            <ChevronRightIcon size={18} color={palette.mutedForeground} />
          </Pressable>
        ))}
        {onNewAlbum ? (
          <Pressable
            onPress={onNewAlbum}
            accessibilityRole="button"
            className={`min-h-[52px] flex-row items-center gap-2.5 active:opacity-60 ${
              albums.length > 0 ? 'border-t border-border mt-1' : ''
            }`}
          >
            <FolderPlusIcon size={18} color={palette.primary} />
            <Text className="text-primary text-body font-semibold flex-1" numberOfLines={1}>
              {workspaceName ? `A new album in ${workspaceName}` : 'A new album'}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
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
