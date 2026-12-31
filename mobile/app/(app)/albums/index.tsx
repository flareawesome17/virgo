import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, SectionList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { LayersIcon, PlusIcon, SearchIcon } from 'lucide-react-native';
import {
  useAuth,
  useInfiniteAlbums,
  usePlanLimits,
  useTheme,
  useWorkspaces,
} from '@/src/hooks';
import type { Album, AlbumStatus } from '@/src/api';
import { AlbumCard } from '@/components/AlbumCard';
import { IconButton } from '@/components/Button';
import { LoadFailed } from '@/components/LoadFailed';
import { FilterChip } from '@/components/FilterChip';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

const STATUSES: { key: AlbumStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Draft' },
  { key: 'review', label: 'In review' },
  { key: 'delivered', label: 'Delivered' },
];

type Row = { key: string; albums: Album[] };
type Group = { key: string; title: string | null; count: number; data: Row[] };

/**
 * Every album, grouped under the workspace it belongs to.
 *
 * Grouped because a photographer thinks "Reyes Studio's albums" long before
 * "the album I touched fourth most recently", and a flat grid of two hundred
 * cards gave them no other way to find one. Searchable for the same reason,
 * and paged, because the old list asked for a hundred and stopped there with
 * nothing on screen to say so.
 */
export default function AlbumsListScreen() {
  const { guardAlbumCreate } = usePlanLimits();
  const { user } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const { workspaceId } = useLocalSearchParams<{ workspaceId?: string }>();

  const [status, setStatus] = useState<AlbumStatus | 'all'>('all');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // A request per settled word, not per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  const albumsQuery = useInfiniteAlbums(
    {
      workspace_id: workspaceId,
      status: status === 'all' ? undefined : status,
      search: search || undefined,
      orderBy: 'updated_at',
      direction: 'desc',
    },
    { enabled: !!user?.id },
  );
  // Archived ones too, for the labels: albums in a workspace you archived
  // were filed under "Shared with you", because its name couldn’t be found.
  const { workspaces, refetch: refetchWorkspaces } = useWorkspaces(
    { limit: 100, archived: 'include' },
    { enabled: !!user?.id },
  );
  const workspaceName = useMemo(
    () => new Map(workspaces.map((w) => [w.id, w.archived_at ? `${w.name} · archived` : w.name])),
    [workspaces],
  );

  const groups = useMemo<Group[]>(() => {
    const pairs = (list: Album[]): Row[] => {
      const rows: Row[] = [];
      for (let i = 0; i < list.length; i += 2) {
        rows.push({ key: list[i].id, albums: list.slice(i, i + 2) });
      }
      return rows;
    };
    // Inside one workspace there is nothing to group by.
    if (workspaceId) {
      return [{ key: 'only', title: null, count: albumsQuery.albums.length, data: pairs(albumsQuery.albums) }];
    }
    // Buckets in order of each workspace's most recent album, which is the
    // order the server sent them in.
    const buckets = new Map<string, Album[]>();
    for (const album of albumsQuery.albums) {
      const list = buckets.get(album.workspace_id) ?? [];
      list.push(album);
      buckets.set(album.workspace_id, list);
    }
    return [...buckets].map(([id, list]) => ({
      key: id,
      title: workspaceName.get(id) ?? 'Shared with you',
      count: list.length,
      data: pairs(list),
    }));
  }, [albumsQuery.albums, workspaceId, workspaceName]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([albumsQuery.refetch(), refetchWorkspaces()]);
    setRefreshing(false);
  }, [albumsQuery, refetchWorkspaces]);

  const create = guardAlbumCreate(() =>
    router.push(`/albums/create${workspaceId ? `?workspaceId=${workspaceId}` : ''}`),
  );

  const renderRow = useCallback(
    ({ item }: { item: Row }) => (
      <View className="flex-row gap-4 px-5 mb-4">
        {item.albums.map((album) => (
          <AlbumCard key={album.id} album={album} />
        ))}
        {item.albums.length === 1 && <View className="flex-1" />}
      </View>
    ),
    [],
  );

  const renderGroup = useCallback(
    ({ section }: { section: Group }) =>
      section.title ? (
        // On the page's own colour: it sticks, and the cards pass under it.
        <SectionHeading
          className="bg-background px-5 pt-3 pb-2"
          right={
            <Text className="shrink-0 text-muted-foreground text-meta" numberOfLines={1}>
              {section.count} album{section.count === 1 ? '' : 's'}
            </Text>
          }
        >
          {section.title}
        </SectionHeading>
      ) : null,
    [],
  );

  const shown = albumsQuery.albums.length;
  // Not "0 albums" while the list is on its way, or after it failed.
  const known = albumsQuery.data !== undefined;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* Always a way back (board 281): opened from a notification there
          is nothing behind it, and goBackOr goes home instead. */}
      <ScreenHeader
        title="Albums"
        subtitle={
          known
            ? `${albumsQuery.total.toLocaleString()} album${albumsQuery.total === 1 ? '' : 's'}${
                !workspaceId && groups.length > 1 ? ` · ${groups.length} workspaces` : ''
              }`
            : undefined
        }
        right={<IconButton icon={PlusIcon} label="New album" onPress={create} />}
      />
      <SectionList
        sections={groups}
        keyExtractor={(row) => row.key}
        renderItem={renderRow}
        renderSectionHeader={renderGroup}
        stickySectionHeadersEnabled
        contentContainerStyle={{ paddingBottom: pageBottom }}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (albumsQuery.hasNextPage && !albumsQuery.isFetchingNextPage) {
            void albumsQuery.fetchNextPage();
          }
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />
        }
        ListHeaderComponent={
          <View className="gap-3 pb-1">
            <SearchField
              value={typed}
              onChangeText={setTyped}
              placeholder="Search albums, clients, workspaces"
              className="mx-5 mt-2"
            />

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE_MARGIN, paddingBottom: 4 }}
            >
              {STATUSES.map((option) => (
                <FilterChip
                  key={option.key}
                  label={option.label}
                  on={status === option.key}
                  onPress={() => setStatus(option.key)}
                />
              ))}
            </ScrollView>
          </View>
        }
        ListFooterComponent={
          albumsQuery.isFetchingNextPage ? (
            <View className="py-6">
              <ActivityIndicator color={palette.primary} />
            </View>
          ) : shown > 0 && !albumsQuery.hasNextPage && albumsQuery.total > 100 ? (
            <Text className="text-muted-foreground text-meta text-center py-4">
              All {albumsQuery.total.toLocaleString()} albums
            </Text>
          ) : null
        }
        ListEmptyComponent={
          albumsQuery.isLoading ? (
            <CardListSkeleton />
          ) : albumsQuery.loadFailed ? (
            // Never claim someone has no albums because the request failed.
            <LoadFailed what="your albums" onRetry={() => void albumsQuery.refetch()} compact />
          ) : search || status !== 'all' ? (
            // The shared empty state, with the way out it lacked (board 339).
            <EmptyState
              icon={SearchIcon}
              title="No albums match"
              body={search ? `Nothing called or described as “${search}”.` : 'Nothing has this status.'}
              action={{
                label: search ? 'Clear search' : 'Show all',
                onPress: () => {
                  setTyped('');
                  setSearch('');
                  setStatus('all');
                },
              }}
            />
          ) : (
            <EmptyState
              icon={LayersIcon}
              title="No albums yet"
              body="Create your first album to organise and deliver your work."
              action={{ label: 'Create album', onPress: create, icon: PlusIcon }}
            />
          )
        }
      />
    </SafeAreaView>
  );
}
