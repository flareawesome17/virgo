import { View, Text, SectionList, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ImagesIcon, Trash2Icon } from 'lucide-react-native';
import {
  useDeletedAlbums,
  useDeletedWorkspaces,
  useRestoreAlbum,
  useRestoreWorkspace,
  useTheme,
} from '@/src/hooks';
import type { DeletedAlbum, DeletedWorkspace } from '@/src/api';
import { TRASH_EXPLAINER, albumTrashLine, trashLine } from '@/src/lib/workspaces';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { RemoteImage } from '@/components/RemoteImage';
import { WorkspaceTile } from '@/components/WorkspaceBits';
import { PALETTES } from '@/theme';
import { usePageBottom } from '@/src/lib/layout';
import { serverWords } from '@/src/lib/say-error';
import { alertError, toastError } from '@/src/lib/toast';

type Row =
  | { kind: 'album'; id: string; item: DeletedAlbum }
  | { kind: 'workspace'; id: string; item: DeletedWorkspace };

/** One half of the list: what is in it, or that it could not be loaded. */
type Half = { title: string; data: Row[]; failed: string | null; retry: () => void };

/**
 * What it holds, and how long it has left, apart. They come as one line with
 * the days at the end ("Kape Uno · 38 files, 1.9 GB · deleted for good in 13
 * days"), and beside a button the days are what was cut off.
 */
function whatAndWhen(row: Row): { what: string; when: string } {
  const line = row.kind === 'album' ? albumTrashLine(row.item) : trashLine(row.item);
  const cut = line.lastIndexOf(' · ');
  const when = line.slice(cut + 3);
  return { what: line.slice(0, cut), when: when.charAt(0).toUpperCase() + when.slice(1) };
}

/** A refusal says what to do about it, at more length than a toast holds; anything else can be tried again. */
function couldntRestore(err: Error, again: () => void) {
  if (serverWords(err)) alertError('Couldn’t restore it', err);
  else toastError('Couldn’t restore it', err, again);
}

/**
 * Recently deleted: the owner's deleted albums and workspaces, for the 30
 * days before they go for good with their files, each with a Restore button.
 * Nothing here counts toward storage, which is why deleting makes room.
 *
 * Rows are not cards that open: a deleted album or workspace has nothing to
 * open until it is back. Restoring puts everything back where it was and
 * opens it.
 */
export default function RecentlyDeletedScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const [refreshing, setRefreshing] = useState(false);
  const deletedWorkspaces = useDeletedWorkspaces();
  const deletedAlbums = useDeletedAlbums();
  const restoreWorkspace = useRestoreWorkspace();
  const restoreAlbum = useRestoreAlbum();
  const { workspaces, loadFailed: workspacesFailed, refetch: refetchWorkspaces } = deletedWorkspaces;
  const { albums, loadFailed: albumsFailed, refetch: refetchAlbums } = deletedAlbums;

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetchWorkspaces(), refetchAlbums()]);
    setRefreshing(false);
  };

  const restoreOne = useCallback(
    (row: Row) => {
      const onError = (err: Error) => couldntRestore(err, () => restoreOne(row));
      if (row.kind === 'album') {
        restoreAlbum.mutate(row.id, { onSuccess: () => router.replace(`/albums/${row.id}`), onError });
      } else {
        restoreWorkspace.mutate(row.id, { onSuccess: () => router.replace(`/workspaces/${row.id}`), onError });
      }
    },
    [restoreAlbum, restoreWorkspace],
  );

  const restoring = restoreWorkspace.isPending
    ? restoreWorkspace.variables
    : restoreAlbum.isPending
      ? restoreAlbum.variables
      : null;

  const isLoading = deletedWorkspaces.isLoading || deletedAlbums.isLoading;
  const noAlbums = albumsFailed && albums.length === 0;
  const noWorkspaces = workspacesFailed && workspaces.length === 0;
  // With neither there, the page says so once.
  const nothingLoaded = noAlbums && noWorkspaces;

  const sections = useMemo(
    () =>
      nothingLoaded
        ? []
        : [
            {
              title: 'Albums',
              data: albums.map((item): Row => ({ kind: 'album', id: item.id, item })),
              failed: noAlbums ? 'your deleted albums' : null,
              retry: () => void refetchAlbums(),
            },
            {
              title: 'Workspaces',
              data: workspaces.map((item): Row => ({ kind: 'workspace', id: item.id, item })),
              failed: noWorkspaces ? 'your deleted workspaces' : null,
              retry: () => void refetchWorkspaces(),
            },
          ].filter((half: Half) => half.data.length > 0 || half.failed),
    [albums, workspaces, nothingLoaded, noAlbums, noWorkspaces, refetchAlbums, refetchWorkspaces],
  );

  const renderItem = useCallback(
    ({ item: row }: { item: Row }) => {
      const { what, when } = whatAndWhen(row);
      return (
        <View className="mx-5 mb-4 flex-row items-center gap-3 rounded-[20px] border border-border/40 bg-card p-4">
          {row.kind === 'workspace' ? (
            <WorkspaceTile name={row.item.name} color={row.item.accent_color} size={40} />
          ) : row.item.cover_url ? (
            <View className="w-10 h-10 rounded-xl overflow-hidden bg-muted">
              <RemoteImage source={{ uri: row.item.cover_url }} style={{ width: 40, height: 40 }} />
            </View>
          ) : (
            <View className="w-10 h-10 rounded-xl items-center justify-center bg-muted">
              <ImagesIcon size={20} color={palette.mutedForeground} />
            </View>
          )}
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
              {row.item.name}
            </Text>
            <Text className="text-muted-foreground text-meta" numberOfLines={2}>
              {what}
            </Text>
            <Text className="text-secondary-foreground text-meta">{when}</Text>
          </View>
          {/* One at a time, since each opens what it brought back: the others
              wait, and look it. */}
          <Button
            size="sm"
            label="Restore"
            accessibilityLabel={`Restore ${row.item.name}`}
            busy={restoring === row.id && 'Restoring…'}
            disabled={restoring !== null && restoring !== row.id}
            onPress={() => {
              if (restoring === null) restoreOne(row);
            }}
          />
        </View>
      );
    },
    [restoreOne, restoring, palette.mutedForeground],
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Recently deleted" onBack={() => goBackOr('/(app)/(tabs)/workspaces')} />
      <SectionList
        sections={sections}
        keyExtractor={(row) => `${row.kind}:${row.id}`}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <View className="px-5 pt-1.5">
            <SectionHeading className="mb-2.5">{section.title}</SectionHeading>
            {section.failed ? (
              <View className="mb-4">
                <FormCard>
                  <LoadFailed what={section.failed} onRetry={section.retry} inline />
                </FormCard>
              </View>
            ) : null}
          </View>
        )}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: 8, paddingBottom: pageBottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        ListHeaderComponent={
          sections.length > 0 ? (
            <Text className="text-muted-foreground text-meta mx-5 mb-4">{TRASH_EXPLAINER}</Text>
          ) : null
        }
        ListEmptyComponent={
          isLoading ? (
            <CardListSkeleton />
          ) : nothingLoaded ? (
            <LoadFailed what="Recently deleted" onRetry={onRefresh} />
          ) : (
            <EmptyState fill icon={Trash2Icon} title="Nothing deleted" body={TRASH_EXPLAINER} />
          )
        }
      />
    </SafeAreaView>
  );
}
