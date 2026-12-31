import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { BookmarkIcon } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { KeptGrid, KeptGridSkeleton } from '@/components/KeptGrid';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAllKept, useShelfActions } from '@/src/hooks';
import { queryKeys, shelvesApi } from '@/src/api';

/**
 * Everything you have kept, whichever shelf it is on, newest first and once
 * each: the collection the Taste tab leads with on your own profile.
 *
 * Only ever yours, so there is nothing to rename or make public. Taking a post
 * off here takes it off every shelf it is on — "all kept" without it is what
 * somebody asking for that means.
 *
 * A route of its own beside shelf/[id], which a static name outranks.
 */
export default function AllKeptScreen() {
  const { entries, total, isLoading, loadFailed, refetch } = useAllKept();
  const { unkeep } = useShelfActions();
  const queryClient = useQueryClient();

  /*
   * Which shelves hold it is asked fresh rather than read off a cached list:
   * the entry does not say, and one shelf missed is a post still kept.
   */
  const removeEverywhere = async (showcaseId: string) => {
    const holding = await queryClient.fetchQuery({
      queryKey: queryKeys.shelves.holding(showcaseId),
      queryFn: () => shelvesApi.mine(showcaseId),
      staleTime: 0,
    });
    const on = holding.data.filter((shelf) => shelf.holds);
    for (const [i, shelf] of on.entries()) {
      await unkeep.mutateAsync({ shelfId: shelf.id, showcaseId, stillKept: i < on.length - 1 });
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title="All kept"
        subtitle={
          total > 0
            ? `${total} ${total === 1 ? 'piece' : 'pieces'} · only you see this list`
            : 'Only you see this list'
        }
      />

      {isLoading ? (
        <KeptGridSkeleton />
      ) : loadFailed && entries.length === 0 ? (
        <LoadFailed what="what you have kept" onRetry={() => refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          fill
          icon={BookmarkIcon}
          title="Nothing kept yet"
          body="Tap the bookmark on a post in the feed to keep it. Whatever shelf it goes on, it shows up here too."
        />
      ) : (
        <KeptGrid
          entries={entries}
          onRemove={removeEverywhere}
          postTitle="From your shelves"
          noteLabel="Why you kept it"
          removeLabel="Remove from your shelves"
          onRefresh={() => refetch()}
        />
      )}
    </SafeAreaView>
  );
}
