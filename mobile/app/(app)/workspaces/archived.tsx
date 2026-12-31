import { FlatList, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useState } from 'react';
import { ArchiveIcon } from 'lucide-react-native';
import { useTheme, useWorkspaces } from '@/src/hooks';
import type { Workspace } from '@/src/api';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { WorkspaceCard } from '@/components/WorkspaceCard';
import { usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/**
 * Workspaces put away when their job was done. Each still opens as it was —
 * albums, members and sharing untouched — and its owner can bring it back
 * from its settings.
 */
export default function ArchivedWorkspacesScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const [refreshing, setRefreshing] = useState(false);
  const { workspaces, isLoading, loadFailed, refetch } = useWorkspaces({
    archived: 'only',
    orderBy: 'name',
    direction: 'asc',
    limit: 100,
  });

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const renderItem = useCallback(
    ({ item }: { item: Workspace }) => <WorkspaceCard workspace={item} ring={palette.card} />,
    [palette.card],
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Archived" onBack={() => goBackOr('/(app)/(tabs)/workspaces')} />
      <FlatList
        data={workspaces}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={{ flexGrow: 1, paddingTop: 8, paddingBottom: pageBottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        ListEmptyComponent={
          isLoading ? (
            <CardListSkeleton />
          ) : loadFailed ? (
            <LoadFailed what="your archived workspaces" onRetry={() => refetch()} />
          ) : (
            <EmptyState
              fill
              icon={ArchiveIcon}
              title="Nothing archived"
              body="Archive a workspace from its settings when the job is done."
            />
          )
        }
      />
    </SafeAreaView>
  );
}
