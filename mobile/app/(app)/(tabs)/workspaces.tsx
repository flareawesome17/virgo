import { View, ScrollView, RefreshControl } from 'react-native';
import Animated from 'react-native-reanimated';
import {
  CardListSkeleton,
  EmptyState,
  FilterChip,
  ListRow,
  SearchField,
  TabScreen,
  useTabBottomInset,
} from '@/components';
import {
  useAlbums,
  useAuth,
  useCollaboratorInvitations,
  useDeletedWorkspaces,
  useTheme,
  useWorkspaces,
  usePlanLimits,
} from '@/src/hooks';
import { useChromeScroll, useTabTop } from '@/src/providers/ChromeProvider';
import { useCallback, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { ArchiveIcon, FolderPlusIcon, LayersIcon, SearchIcon, Trash2Icon } from 'lucide-react-native';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { WorkspaceInvitations } from '@/components/WorkspaceInvitations';
import { WorkspaceCard } from '@/components/WorkspaceCard';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { PALETTES } from '@/theme';
import type { Workspace } from '@/src/api';

type Scope = 'all' | 'yours' | 'shared';

const SCOPES: { key: Scope; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'yours', label: 'Yours' },
  { key: 'shared', label: 'Shared with you' },
];

export default function WorkspacesScreen() {
  const onScroll = useChromeScroll();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const bottomInset = useTabBottomInset();
  const { guardWorkspaceCreate } = usePlanLimits();
  const { user } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  const [query, setQuery] = useState('');

  // Newest activity first: the workspace something just happened in is the
  // one most likely to be wanted.
  const {
    workspaces,
    archivedCount,
    isLoading,
    loadFailed,
    refetch: refetchWorkspaces,
  } = useWorkspaces(
    { orderBy: 'last_activity_at', direction: 'desc', limit: 100 },
    { enabled: !!user?.id },
  );
  const { refetch: refetchInvitations } = useCollaboratorInvitations();
  // Under the list, like the archive, so a workspace deleted by mistake is
  // found where it was rather than in Settings.
  const { workspaces: deleted } = useDeletedWorkspaces({ enabled: !!user?.id });

  // For how many there are. The list of every album was only ever opened by a
  // notification (board 384).
  const { total: albumCount, refetch: refetchAlbums } = useAlbums({ limit: 1 }, { enabled: !!user?.id });

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetchWorkspaces(), refetchInvitations(), refetchAlbums()]);
    setRefreshing(false);
  };

  const { yours, shared } = useMemo(
    () => ({
      yours: workspaces.filter((w) => w.is_owner),
      shared: workspaces.filter((w) => !w.is_owner),
    }),
    [workspaces],
  );

  const renderItem = useCallback(
    ({ item }: { item: Workspace }) => <WorkspaceCard workspace={item} ring={palette.card} />,
    [palette.card],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inScope = scope === 'yours' ? yours : scope === 'shared' ? shared : workspaces;
    if (!q) return inScope;
    return inScope.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        (w.description ?? '').toLowerCase().includes(q) ||
        w.owner.name.toLowerCase().includes(q),
    );
  }, [workspaces, yours, shared, query, scope]);

  return (
    <TabScreen title="Workspaces" create="workspace">
      <Animated.FlatList
        ref={topRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        data={visible}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: bottomInset }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        ListHeaderComponent={
          <View>
            {/* First, above the list it would join: an invitation is the one
                thing on this screen waiting on somebody else. The screen's
                name is in the top bar, and making one is its +. */}
            <WorkspaceInvitations />

            {workspaces.length > 0 && (
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder="Search workspaces"
                autoCapitalize="none"
                className="mx-5 mt-2 mb-1"
              />
            )}

            {/* Only when there is something to tell apart: a filter with one
                side empty is a control that does nothing. */}
            {yours.length > 0 && shared.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE_MARGIN, paddingVertical: 10 }}
              >
                {SCOPES.map((s) => (
                  <FilterChip
                    key={s.key}
                    // With how many each holds, so the choice is not a guess.
                    label={`${s.label} ${
                      s.key === 'all' ? workspaces.length : s.key === 'yours' ? yours.length : shared.length
                    }`}
                    accessibilityLabel={s.label}
                    on={s.key === scope}
                    onPress={() => setScope(s.key)}
                  />
                ))}
              </ScrollView>
            )}
            <View className="h-2" />
          </View>
        }
        ListFooterComponent={
          !isLoading && (albumCount > 0 || archivedCount > 0 || deleted.length > 0) ? (
            // One quiet group, in the rows Settings uses: these are places
            // to go, not work, so they do not look like workspaces.
            <View className="mx-5 mt-2">
              <FormCard>
                {albumCount > 0 ? (
                  <ListRow
                    first
                    icon={LayersIcon}
                    title="All albums"
                    value={albumCount.toLocaleString()}
                    onPress={() => router.push('/albums')}
                  />
                ) : null}
                {archivedCount > 0 ? (
                  <ListRow
                    first={albumCount === 0}
                    icon={ArchiveIcon}
                    title="Archived"
                    value={String(archivedCount)}
                    onPress={() => router.push('/workspaces/archived')}
                  />
                ) : null}
                {deleted.length > 0 ? (
                  <ListRow
                    first={albumCount === 0 && archivedCount === 0}
                    icon={Trash2Icon}
                    title="Recently deleted"
                    value={String(deleted.length)}
                    onPress={() => router.push('/workspaces/deleted')}
                  />
                ) : null}
              </FormCard>
            </View>
          ) : null
        }
        ListEmptyComponent={
          // "No workspaces yet" on a failed request tells someone their own
          // work is gone. It is not, and saying so is the worst kind of wrong.
          // A placeholder in the list's own shape while it loads. It was null,
          // which left the screen empty under the bar until it all arrived.
          isLoading ? (
            <CardListSkeleton />
          ) : loadFailed ? (
            <View className="grow justify-center">
              <LoadFailed what="your workspaces" onRetry={() => refetchWorkspaces()} compact />
            </View>
          ) : workspaces.length > 0 ? (
            // Filtered down to nothing, which is not the same as having none.
            <EmptyState
              icon={SearchIcon}
              title="Nothing matches"
              body={query.trim() ? `No workspace matches “${query.trim()}”.` : 'Nothing here yet.'}
              secondary={{
                label: 'Show all',
                onPress: () => {
                  setQuery('');
                  setScope('all');
                },
              }}
            />
          ) : (
            <EmptyState
              fill
              icon={FolderPlusIcon}
              title="No workspaces yet"
              body="A workspace holds the albums, schedule and people for one client."
              action={{
                label: 'Create a workspace',
                onPress: guardWorkspaceCreate(() => router.push('/workspaces/create')),
              }}
            />
          )
        }
        renderItem={renderItem}
      />
    </TabScreen>
  );
}
