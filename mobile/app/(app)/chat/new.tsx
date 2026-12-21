import { PressableScale } from '@/components/PressableScale';
import { View, Text, Pressable, TextInput, Alert, ActivityIndicator, FlatList } from 'react-native';
import { KeyboardFrame, useFooterInset } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { goToTab } from '@/src/lib/navigation';
import { useMemo, useState } from 'react';
import { CheckIcon, ChevronRightIcon, UsersIcon, SearchIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useCreateGroupChat, useOpenDirectChat, useTheme } from '@/src/hooks';
import { useAllConnections } from '@/src/hooks/useFriends';
import { LoadFailed } from '@/components/LoadFailed';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { PALETTES } from '@/theme';
import { alertError } from '@/src/lib/toast';
import type { Friend } from '@/src/api';

for (const Icon of [CheckIcon, ChevronRightIcon, UsersIcon, SearchIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Starts a chat (board 322).
 *
 * A tap on someone opens the chat with them, as a messages app does; it used
 * to only tick them, and Start chat waited at the foot of the screen. Picking
 * several is "New group", a row of its own at the top. Faces are their
 * photos, and the list draws as it scrolls, so a few hundred connections no
 * longer render at once.
 *
 * Only connections are listed — the API rejects anyone else, so offering them
 * here would just produce an error.
 */
export default function NewChatScreen() {
  const { isDark } = useTheme();
  const footerInset = useFooterInset();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  const [group, setGroup] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  /** The person whose chat is opening, so only their row shows it. */
  const [opening, setOpening] = useState<string | null>(null);

  // Every connection, not the first hundred: past those, nobody could be
  // messaged from here.
  const { friends, loadFailed, loading, refetch } = useAllConnections();
  const openDirect = useOpenDirectChat();
  const createGroup = useCreateGroupChat();

  // Contacts predating real friendships have no account to chat with.
  const chattable = useMemo(() => friends.filter((f) => f.friend_user_id), [friends]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return chattable;
    return chattable.filter(
      (f) => f.friend_name.toLowerCase().includes(q) || (f.friend_email ?? '').toLowerCase().includes(q),
    );
  }, [chattable, search]);

  const openWith = (userId: string) => {
    if (opening) return;
    setOpening(userId);
    openDirect.mutate(userId, {
      onSuccess: ({ id }) => router.replace(`/chat/${id}`),
      onError: (err: unknown) => alertError('Couldn’t open chat', err),
      onSettled: () => setOpening(null),
    });
  };

  const tap = (userId: string) => {
    if (!group) {
      openWith(userId);
      return;
    }
    setSelected((prev) => (prev.includes(userId) ? prev.filter((x) => x !== userId) : [...prev, userId]));
  };

  const create = () => {
    if (selected.length === 0) return;
    if (!title.trim()) {
      Alert.alert('Name the group', 'Give the group a name so people recognise it.');
      return;
    }
    createGroup.mutate(
      { title: title.trim(), memberIds: selected },
      {
        onSuccess: ({ id }) => router.replace(`/chat/${id}`),
        onError: (err: unknown) => alertError('Couldn’t create group', err),
      },
    );
  };

  const leaveGroup = () => {
    setGroup(false);
    setSelected([]);
  };

  const header = (
    <>
      <ScreenHeader
        title={group ? 'New group' : 'New chat'}
        onBack={group ? leaveGroup : () => goBackOr('/(app)/(tabs)/chat')}
      />

      {group ? (
        <View className="px-5 mt-4">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Group name
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Reyes Wedding Team"
            placeholderTextColor={placeholder}
            accessibilityLabel="Group name"
            className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-control border border-border/60"
          />
        </View>
      ) : null}

      {chattable.length > 8 ? (
        <View className="mx-5 mt-4 flex-row items-center bg-secondary rounded-xl px-4 h-11 gap-3">
          <SearchIcon size={15} className="text-muted-foreground" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search your connections"
            placeholderTextColor={placeholder}
            accessibilityLabel="Search your connections"
            autoCorrect={false}
            className="text-foreground text-body flex-1"
          />
        </View>
      ) : null}

      {!group && chattable.length > 1 ? (
        <Pressable
          onPress={() => setGroup(true)}
          accessibilityRole="button"
          accessibilityHint="Choose several people for a group chat"
          className="mt-3 px-5 min-h-[60px] flex-row items-center gap-3 active:opacity-60"
        >
          <View className="w-11 h-11 rounded-full bg-primary/10 items-center justify-center">
            <UsersIcon size={20} className="text-primary" />
          </View>
          <Text className="flex-1 text-foreground text-control font-semibold">New group</Text>
          <ChevronRightIcon size={18} className="text-muted-foreground" />
        </Pressable>
      ) : null}

      <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mt-4 mb-1 px-6">
        {group ? `People (${selected.length})` : 'Your connections'}
      </Text>
    </>
  );

  const empty = loading ? (
    // Loading before anything else: "No connections yet" showed for the
    // moment the list took to arrive.
    <View className="py-8 items-center">
      <ActivityIndicator size="small" color={palette.primary} />
    </View>
  ) : loadFailed && chattable.length === 0 ? (
    <View className="px-5">
      <LoadFailed what="your connections" onRetry={() => refetch()} compact />
    </View>
  ) : chattable.length === 0 ? (
    <PressableScale
      onPress={() => goToTab('/(app)/(tabs)/connect?view=people')}
      accessibilityRole="button"
      className="mx-5 bg-card rounded-2xl px-4 py-6 items-center"
    >
      <Text className="text-foreground text-body font-semibold">No connections yet</Text>
      <Text className="text-muted-foreground text-meta mt-1 text-center">
        You can only chat with people you’re connected with.
      </Text>
      <Text className="text-primary text-meta font-bold mt-3">Find people</Text>
    </PressableScale>
  ) : (
    <Text className="text-muted-foreground text-meta text-center py-6">No connections match “{search.trim()}”.</Text>
  );

  const renderItem = ({ item: f }: { item: Friend }) => {
    const userId = f.friend_user_id!;
    const on = selected.includes(userId);
    return (
      <Pressable
        onPress={() => tap(userId)}
        disabled={!group && opening !== null}
        accessibilityRole={group ? 'checkbox' : 'button'}
        accessibilityState={group ? { checked: on } : { busy: opening === userId }}
        accessibilityLabel={f.friend_name}
        accessibilityHint={group ? undefined : 'Opens your chat'}
        className="px-5 min-h-[64px] flex-row items-center gap-3 active:opacity-60"
      >
        <ChatAvatar name={f.friend_name} url={f.friend_avatar_url} size={44} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-control font-semibold" numberOfLines={1}>
            {f.friend_name}
          </Text>
          {f.friend_email ? (
            <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
              {f.friend_email}
            </Text>
          ) : null}
        </View>
        {group ? (
          <View
            className={`w-6 h-6 rounded-full items-center justify-center ${on ? 'bg-action' : 'border-2 border-input'}`}
          >
            {on ? <CheckIcon size={14} color={palette.actionForeground} /> : null}
          </View>
        ) : opening === userId ? (
          <ActivityIndicator size="small" color={palette.primary} />
        ) : null}
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <KeyboardFrame>
        <FlatList
          className="flex-1"
          data={loading ? [] : shown}
          keyExtractor={(f) => f.id}
          renderItem={renderItem}
          extraData={[group, selected, opening]}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          initialNumToRender={14}
          windowSize={9}
        />

        {group ? (
          <View className="px-5 pt-4 bg-background" style={{ paddingBottom: footerInset + 16 }}>
            <Pressable
              onPress={create}
              disabled={selected.length === 0 || createGroup.isPending}
              accessibilityRole="button"
              accessibilityState={{ disabled: selected.length === 0 || createGroup.isPending }}
              className={`rounded-2xl py-3.5 items-center flex-row justify-center gap-2 active:scale-[0.97] ${
                selected.length > 0 ? 'bg-action' : 'bg-muted'
              }`}
            >
              {createGroup.isPending && <ActivityIndicator size="small" color={palette.actionForeground} />}
              <Text
                className={`text-control font-bold ${selected.length > 0 ? 'text-action-foreground' : 'text-muted-foreground'}`}
              >
                {createGroup.isPending
                  ? 'Creating…'
                  : selected.length > 0
                    ? `Create group (${selected.length})`
                    : 'Choose people'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </KeyboardFrame>
    </SafeAreaView>
  );
}
