import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View, type ListRenderItem } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FileIcon, FolderCheckIcon, FolderInputIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useQueryClient } from '@tanstack/react-query';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { PickMark } from '@/components/PickMark';
import { RemoteImage } from '@/components/RemoteImage';
import { CardListSkeleton } from '@/components/Skeleton';
import { ChoiceSheet } from '@/components/WorkspaceBits';
import { FilePickRow, PickedBar } from '@/components/chat/files/ChatStorageSection';
import {
  fileNameFromKey,
  unassignedFilesKey,
  useAlbums,
  useAttachToAlbum,
  useAuth,
  useDeleteFiles,
  useUnassignedFiles,
} from '@/src/hooks';
import { CARD_GAP, usePageBottom } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import { plural } from '@/src/lib/workspaces';
import { sizeText } from '@/src/lib/size-text';

cssInterop(FileIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

type UnfiledFile = ReturnType<typeof useUnassignedFiles>['files'][number];

/**
 * Files that belong to no album.
 *
 * Deleting an album keeps its files — they are still billed — and an upload
 * cut off before its album was chosen lands here too. The phone had nowhere
 * to see them: the delete dialog said they "can be filed into another album",
 * and nothing on the phone could. This lists them, files them into one of your
 * albums, or deletes them.
 */
export default function UnfiledScreen() {
  const queryClient = useQueryClient();
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const { user } = useAuth();
  const { files, isLoading, loadFailed, refetch } = useUnassignedFiles();
  const { albums, data: albumsData, loadFailed: albumsFailed, refetch: refetchAlbums } = useAlbums({ limit: 100 });
  const attach = useAttachToAlbum();
  const remove = useDeleteFiles(undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const [barHeight, setBarHeight] = useState(0);

  // Only your own: the server files into an album it checks you own.
  const ownAlbums = useMemo(
    () =>
      albums.filter((album) =>
        album.my_access ? album.my_access === 'owner' : album.user_id === user?.id,
      ),
    [albums, user?.id],
  );
  // Said only once the albums are here: while they load, or when they did not,
  // it told people with a hundred of them to make their first.
  const noAlbums = !!albumsData && ownAlbums.length === 0;
  const busy = attach.isPending || remove.isPending;
  const keys = [...picked];
  const allPicked = files.length > 0 && picked.size === files.length;

  const toggle = useCallback(
    (key: string) =>
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );

  const fileInto = (albumId: string) =>
    attach.mutate(
      { keys, albumId },
      {
        onSuccess: () => {
          setPicked(new Set());
          const album = ownAlbums.find((a) => a.id === albumId);
          toast(`Filed into ${album?.name ?? 'the album'}`);
        },
        onError: (err) => toastError('Couldn’t file them', err, () => fileInto(albumId)),
      },
    );

  const confirmDelete = () => {
    let failed = 0;
    confirm.ask({
      title: `Delete ${plural(keys.length, 'file')}?`,
      message:
        keys.length === 1
          ? 'It is removed from storage for good, along with its preview. This cannot be undone.'
          : 'They are removed from storage for good, along with their previews. This cannot be undone.',
      onConfirm: async () => {
        const result = await remove.mutateAsync(keys);
        failed = result.failed;
        // useDeleteFiles refreshes album lists; this one is its own key.
        void queryClient.invalidateQueries({ queryKey: unassignedFilesKey });
      },
      // Not the usual line, which ends "Nothing was changed": they go a
      // hundred at a time, and the first hundred may be gone.
      explain: () => 'Couldn’t delete. Check your connection and try again.',
      onDone: () => {
        setPicked(new Set());
        if (failed > 0) {
          toast({
            text: `Some files were not deleted. ${failed.toLocaleString()} ${failed === 1 ? 'is' : 'are'} still here — try those again.`,
            icon: 'failed',
          });
        } else {
          toast(`Deleted ${plural(keys.length, 'file')}`);
        }
      },
    });
  };

  const renderItem = useCallback<ListRenderItem<UnfiledFile>>(
    ({ item: file, index }) => (
      <FilePickRow
        lead={
          file.contentType?.startsWith('image/') && file.url ? (
            <RemoteImage
              source={{ uri: file.url }}
              style={{ width: 40, height: 40, borderRadius: 10 }}
              contentFit="cover"
            />
          ) : (
            <View className="w-10 h-10 rounded-[10px] bg-muted items-center justify-center">
              <FileIcon size={20} className="text-muted-foreground" />
            </View>
          )
        }
        title={fileNameFromKey(file.key)}
        note={sizeText(file.sizeBytes)}
        on={picked.has(file.key)}
        onPress={() => toggle(file.key)}
        className={index === 0 ? 'px-5' : 'px-5 border-t border-border/40'}
      />
    ),
    [picked, toggle],
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Not in an album" subtitle="Still counted in your storage" />

      {isLoading ? (
        <CardListSkeleton />
      ) : loadFailed && files.length === 0 ? (
        <LoadFailed what="these files" onRetry={() => void refetch()} />
      ) : files.length === 0 ? (
        <View className="flex-1 justify-center">
          <EmptyState
            icon={FolderCheckIcon}
            title="Every file is in an album"
            body="Files left behind by a deleted album, or an upload that stopped before its album was chosen, show up here."
          />
        </View>
      ) : (
        <>
          <Pressable
            onPress={() => setPicked(allPicked ? new Set() : new Set(files.map((f) => f.key)))}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: allPicked }}
            accessibilityLabel={`Select all ${plural(files.length, 'file')}`}
            className="min-h-[44px] flex-row items-center gap-3 px-5 border-b border-border/40 active:opacity-60"
          >
            <Text className="flex-1 text-muted-foreground text-meta font-semibold">
              {picked.size > 0 ? `${picked.size.toLocaleString()} selected` : plural(files.length, 'file')}
            </Text>
            <PickMark on={allPicked} />
          </Pressable>

          <FlatList
            data={files}
            keyExtractor={(file) => file.key}
            // Clear of the bar, which is only there while something is chosen.
            contentContainerStyle={{ paddingBottom: picked.size > 0 ? barHeight + CARD_GAP : pageBottom }}
            renderItem={renderItem}
          />

          {picked.size > 0 && (
            <PickedBar onHeight={setBarHeight}>
              {albumsFailed && !albumsData ? (
                <View className="-mx-4 -mt-2">
                  <LoadFailed what="your albums" onRetry={() => void refetchAlbums()} inline />
                </View>
              ) : null}
              <View className="flex-row items-center gap-3">
                <TextButton
                  tone="danger"
                  label="Delete"
                  busy={remove.isPending && 'Deleting…'}
                  disabled={busy}
                  onPress={confirmDelete}
                  accessibilityLabel="Delete the selected files"
                  className="px-3"
                />
                <Button
                  size="lg"
                  icon={FolderInputIcon}
                  label={noAlbums ? 'Make an album first' : 'File into an album'}
                  busy={attach.isPending && 'Filing…'}
                  disabled={busy || ownAlbums.length === 0}
                  onPress={() => setChoosing(true)}
                  className="flex-1"
                />
              </View>
            </PickedBar>
          )}
        </>
      )}

      <ChoiceSheet
        visible={choosing}
        title="File into an album"
        hint={plural(picked.size, 'file')}
        options={ownAlbums.map((album) => ({ value: album.id, label: album.name }))}
        value={null}
        onChoose={fileInto}
        onClose={() => setChoosing(false)}
      />
      {confirm.element}
    </SafeAreaView>
  );
}
