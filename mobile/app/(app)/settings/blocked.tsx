import { useCallback, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  RefreshControl,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { UserXIcon } from 'lucide-react-native';
import { useBlocks, useTheme, useUnblock } from '@/src/hooks';
import type { BlockedPerson } from '@/src/api';
import { LoadFailed } from '@/components/LoadFailed';
import { Button } from '@/components/Button';
import { PersonFace } from '@/components/PersonFace';
import { CardListSkeleton } from '@/components/Skeleton';
import { useConfirm } from '@/components/ConfirmSheet';
import { unblockQuestion } from '@/components/PersonSafetySheet';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/**
 * The people you have blocked, and the way back from each.
 *
 * Each row is what you could see of them when you blocked them, not who they
 * are now: the list is for recognising someone and undoing it, and it must not
 * keep telling you about an account you asked never to hear from.
 */
export default function BlockedPeopleScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { blocks, isLoading, loadFailed, refetch } = useBlocks();
  const unblock = useUnblock();
  const bottom = usePageBottom();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const { ask, element: confirmElement } = useConfirm();
  const confirmUnblock = useCallback(
    (person: BlockedPerson) =>
      ask(unblockQuestion(person.name, () => unblock.mutateAsync(person.id))),
    [ask, unblock],
  );

  const keyExtractor = useCallback((person: BlockedPerson) => person.id, []);

  const renderItem = useCallback<ListRenderItem<BlockedPerson>>(
    ({ item, index }) => (
      // One card, drawn a row at a time so a long list still recycles.
      <View
        className={`bg-card border-border/40 border-x px-4 min-h-[60px] py-2.5 flex-row items-center gap-3 ${
          index === 0 ? 'border-t rounded-t-[20px]' : 'border-t'
        } ${index === blocks.length - 1 ? 'border-b rounded-b-[20px]' : ''}`}
      >
        {/* The name and face as they were when you blocked them. */}
        <PersonFace name={item.name} url={item.avatarUrl} size={44} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {item.name}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {`Blocked ${shortDate(item.blockedAt)}`}
          </Text>
        </View>
        <Button
          size="sm"
          tone="quiet"
          label="Unblock"
          accessibilityLabel={`Unblock ${item.name}`}
          onPress={() => confirmUnblock(item)}
        />
      </View>
    ),
    [confirmUnblock, blocks.length],
  );

  const intro = (
    <Text className="text-muted-foreground text-meta mb-4">
      {"People you block can't message you, send you connection requests or enquiries, or find you in search and Nearby. They aren't told."}
    </Text>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Blocked people" />

      {isLoading && blocks.length === 0 ? (
        <CardListSkeleton />
      ) : loadFailed && blocks.length === 0 ? (
        <LoadFailed what="your blocked list" onRetry={() => refetch()} />
      ) : (
        <FlatList
          data={blocks}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListHeaderComponent={intro}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 12, paddingBottom: bottom }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={palette.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={UserXIcon}
              title="You haven’t blocked anyone"
              body="If someone bothers you, open their profile or your chat with them and choose Block."
            />
          }
        />
      )}
      {confirmElement}
    </SafeAreaView>
  );
}
