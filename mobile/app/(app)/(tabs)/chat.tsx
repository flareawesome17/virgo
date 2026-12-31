import { View, Text, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArchiveIcon, MessageCircleIcon, SearchIcon, SquarePenIcon } from 'lucide-react-native';
import { useConversations, useTheme } from '@/src/hooks';
import { IconButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { SearchField } from '@/components/SearchField';
import { CardListSkeleton } from '@/components/Skeleton';
import { TabScreen, useTabBottomInset } from '@/components/TabScreen';
import { useChatRowMenu } from '@/components/chat/ChatRowMenu';
import { ConversationRow } from '@/components/chat/ConversationRow';
import type { Conversation } from '@/src/api';
import { PALETTES } from '@/theme';

/**
 * Conversations, direct and group.
 *
 * Pinned chats come first, from the server, with a rule under them; archived
 * ones wait behind the Archived row at the top. Holding a row lifts it with
 * its menu — there are no swipe actions, which would stop the list scrolling
 * on an iPhone.
 *
 * Drawn inside Messages (connect.tsx), under its bar; opened on its own it
 * brings the same bar with it.
 */
export default function ChatScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const bottomInset = useTabBottomInset();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');

  // Debounced: the search runs on the server and scans message bodies, so it
  // should not fire once per keystroke.
  useEffect(() => {
    const id = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);

  const {
    conversations,
    refetch,
    isFetching,
    loadFailed,
    loadingFirst,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    archivedCount,
  } = useConversations(term);
  const searching = term.length > 0;
  // Only while a new term is in flight; the 15s background poll should not
  // make the box look busy.
  const looking = searching && isFetching;

  const pinnedCount = useMemo(() => conversations.filter((c) => c.pinned).length, [conversations]);
  const rowMenu = useChatRowMenu({ pinnedCount });
  const hold = rowMenu.hold;

  // The rule goes under the last pinned chat, when anything follows it. Not
  // in search results, which are not the list's order.
  const lastPinnedId = useMemo(() => {
    if (searching) return null;
    let last = -1;
    for (const [i, c] of conversations.entries()) if (c.pinned) last = i;
    return last >= 0 && last < conversations.length - 1 ? conversations[last].id : null;
  }, [conversations, searching]);

  const renderConversation = useCallback(
    ({ item }: { item: Conversation }) => (
      <ConversationRow
        item={item}
        onHold={hold}
        dividerAfter={item.id === lastPinnedId}
        searchTerm={searching ? term : undefined}
      />
    ),
    [hold, lastPinnedId, searching, term],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const list = (
    <View className="flex-1 bg-background">
      {/* Search, and the way to start a chat.
          The button lives beside the search box rather than in the bar above,
          whose + makes other things. It was in a header drawn only when this
          screen stood on its own, which left somebody with one conversation
          no way at all to start another. The empty state has its own button,
          so the gap opened the moment a first chat existed. */}
      <View className="px-5 pt-4 pb-2 flex-row items-center gap-3">
        <View className="flex-1">
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder="Search names and messages"
            busy={looking}
          />
        </View>
        {/* A pen, and quiet: the + in the bar above makes things, and two
            terracotta pluses a thumb apart read as the same button twice. */}
        <IconButton filled icon={SquarePenIcon} label="Start a new chat" onPress={() => router.push('/chat/new')} />
      </View>

      <FlatList
        data={conversations}
        keyExtractor={(c) => c.id}
        // Archived chats wait here, and come back when someone writes.
        ListHeaderComponent={
          !searching && archivedCount > 0 ? (
            <ListRow
              sheet
              arrow
              // As wide as the faces under it, so the names line up.
              lead={
                <View className="w-[48px] items-center">
                  <ArchiveIcon size={20} color={palette.secondaryForeground} />
                </View>
              }
              title="Archived"
              value={String(archivedCount)}
              onPress={() => router.push('/chat/archived')}
              accessibilityLabel={`Archived, ${archivedCount} chat${archivedCount === 1 ? '' : 's'}`}
            />
          ) : null
        }
        contentContainerStyle={{ paddingBottom: bottomInset }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.primary}
          />
        }
        // Past the first hundred, a page at a time. They could only be found
        // by searching before.
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          isFetchingNextPage ? (
            <View className="py-4 items-center">
              <ActivityIndicator size="small" color={palette.primary} />
            </View>
          ) : null
        }
        renderItem={renderConversation}
        ListEmptyComponent={
          // Nothing is said about an inbox that has not arrived yet. It
          // showed "No conversations" while the first page loaded.
          loadingFirst ? (
            <CardListSkeleton />
          ) : // An empty inbox and an unreachable server look identical otherwise.
          loadFailed ? (
            <View className="mt-12">
              <LoadFailed what="your chats" onRetry={() => refetch()} compact />
            </View>
          ) : searching ? (
            <EmptyState
              icon={SearchIcon}
              title="No matches"
              body={`Nothing found for “${term}”. Search a name, a group, or something that was said.`}
            />
          ) : (
            <EmptyState
              icon={MessageCircleIcon}
              title="No conversations"
              body="Start a chat with a connection, or create a group for a shoot."
              action={{ label: 'New chat', onPress: () => router.push('/chat/new') }}
            />
          )
        }
      />
      {rowMenu.element}
    </View>
  );

  if (embedded) return list;
  return (
    <TabScreen title="Messages">
      <Text className="px-5 text-muted-foreground text-meta">
        {searching
          ? `${conversations.length} result${conversations.length === 1 ? '' : 's'}`
          : `${conversations.length}${hasNextPage ? '+' : ''} conversation${conversations.length === 1 && !hasNextPage ? '' : 's'}`}
      </Text>
      {list}
    </TabScreen>
  );
}
