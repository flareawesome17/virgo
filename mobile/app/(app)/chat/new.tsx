import { PressableScale } from '@/components/PressableScale';
import {
  View,
  Text,
  Pressable,
  TextInput,
  Alert,
  ActivityIndicator,
  } from 'react-native';
import { KeyboardFrame, KeyboardScroll, useFooterInset } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { goToTab } from '@/src/lib/navigation';
import { useMemo, useState } from 'react';
import { CheckIcon, UsersIcon, UserIcon, SearchIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  useCreateGroupChat,
  useOpenDirectChat,
  useTheme,
} from '@/src/hooks';
import { useAllConnections } from '@/src/hooks/useFriends';
import { LoadFailed } from '@/components/LoadFailed';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PALETTES } from '@/theme';
import { alertError } from '@/src/lib/toast';

cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UsersIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(SearchIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * Starts a chat.
 *
 * Direct and group are one screen with a mode switch rather than two: the
 * choice is only "one person or several", and the friend list is identical.
 *
 * Only friends are listed — the API rejects anyone else, so offering them here
 * would just produce an error.
 */
export default function NewChatScreen() {
  const { isDark } = useTheme();
  const footerInset = useFooterInset();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');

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
      (f) =>
        f.friend_name.toLowerCase().includes(q) ||
        (f.friend_email ?? '').toLowerCase().includes(q),
    );
  }, [chattable, search]);

  const toggle = (userId: string) => {
    if (mode === 'direct') {
      setSelected([userId]);
      return;
    }
    setSelected((prev) =>
      prev.includes(userId) ? prev.filter((x) => x !== userId) : [...prev, userId],
    );
  };

  const switchMode = (next: 'direct' | 'group') => {
    setMode(next);
    // A direct chat takes exactly one person, so a multi-selection cannot
    // carry over.
    setSelected((prev) => (next === 'direct' ? prev.slice(0, 1) : prev));
  };

  const start = () => {
    if (selected.length === 0) {
      Alert.alert('Choose someone', 'Pick who you want to chat with.');
      return;
    }

    if (mode === 'direct') {
      openDirect.mutate(selected[0], {
        onSuccess: ({ id }) => router.replace(`/chat/${id}`),
        onError: (err: any) =>
          alertError('Couldn’t open chat', err),
      });
      return;
    }

    if (!title.trim()) {
      Alert.alert('Name the group', 'Give the group a name so people recognise it.');
      return;
    }
    createGroup.mutate(
      { title: title.trim(), memberIds: selected },
      {
        onSuccess: ({ id }) => router.replace(`/chat/${id}`),
        onError: (err: any) =>
          alertError('Couldn’t create group', err),
      },
    );
  };

  const busy = openDirect.isPending || createGroup.isPending;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <ScreenHeader title="New chat" onBack={() => goBackOr('/(app)/(tabs)/chat')} />

          {/* Mode */}
          <View className="px-5 mt-4">
            <SegmentedTabs<'direct' | 'group'>
              segments={[
                { key: 'direct', label: 'One person', icon: UserIcon },
                { key: 'group', label: 'Group', icon: UsersIcon },
              ]}
              value={mode}
              onChange={switchMode}
            />
          </View>

          {mode === 'group' && (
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
                className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-control"
                style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              />
            </View>
          )}

          <View className="px-5 mt-5">
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
              {mode === 'direct' ? 'Choose a connection' : `People (${selected.length})`}
            </Text>

            {chattable.length > 8 && (
              <View className="flex-row items-center bg-secondary rounded-xl px-4 h-11 gap-3 mb-3">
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
            )}

            {/* Loading before anything else: "No connections yet" showed for
                the moment the list took to arrive. */}
            {loading ? (
              <View className="bg-card rounded-2xl py-8 items-center">
                <ActivityIndicator size="small" color={palette.primary} />
              </View>
            ) : loadFailed && chattable.length === 0 ? (
              <LoadFailed what="your connections" onRetry={() => refetch()} compact />
            ) : chattable.length === 0 ? (
              <PressableScale
                onPress={() => goToTab('/(app)/(tabs)/connect?view=people')}
                accessibilityRole="button"
                className="bg-card rounded-2xl px-4 py-6 items-center"
              >
                <Text className="text-foreground text-body font-semibold">No connections yet</Text>
                <Text className="text-muted-foreground text-meta mt-1 text-center">
                  You can only chat with people you're connected with.
                </Text>
                <Text className="text-primary text-meta font-bold mt-3">Find people</Text>
              </PressableScale>
            ) : shown.length === 0 ? (
              <Text className="text-muted-foreground text-meta text-center py-6">
                No connections match “{search.trim()}”.
              </Text>
            ) : (
              <View
                className="bg-card rounded-2xl overflow-hidden"
                style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              >
                {shown.map((f, i) => {
                  const on = selected.includes(f.friend_user_id!);
                  return (
                    <Pressable
                      key={f.id}
                      onPress={() => toggle(f.friend_user_id!)}
                      accessibilityRole={mode === 'direct' ? 'radio' : 'checkbox'}
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={f.friend_name}
                      className="px-4 py-3 min-h-[56px] flex-row items-center gap-3 active:opacity-60"
                      style={i < shown.length - 1 ? { borderBottomWidth: 1, borderBottomColor: palette.muted } : undefined}
                    >
                      <View className="w-10 h-10 rounded-full items-center justify-center" style={{ backgroundColor: palette.primary + '18' }}>
                        <Text style={{ color: palette.primary, fontWeight: '700' }}>
                          {f.friend_name.charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                          {f.friend_name}
                        </Text>
                        {f.friend_email ? (
                          <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
                            {f.friend_email}
                          </Text>
                        ) : null}
                      </View>
                      {on && (
                        <View className="w-6 h-6 rounded-full bg-action items-center justify-center">
                          <CheckIcon size={14} color={palette.actionForeground} />
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        </KeyboardScroll>

        {chattable.length > 0 && (
          <View className="px-5 pt-4 bg-background" style={{ paddingBottom: footerInset + 16 }}>
            <Pressable
              onPress={start}
              disabled={selected.length === 0 || busy}
              accessibilityRole="button"
              accessibilityState={{ disabled: selected.length === 0 || busy }}
              className={`rounded-2xl py-3.5 items-center flex-row justify-center gap-2 active:scale-[0.97] ${
                selected.length > 0 ? 'bg-action' : 'bg-muted'
              }`}
            >
              {busy && <ActivityIndicator size="small" color={palette.actionForeground} />}
              <Text className={`text-control font-bold ${selected.length > 0 ? 'text-action-foreground' : 'text-muted-foreground'}`}>
                {busy
                  ? 'Starting…'
                  : mode === 'direct'
                    ? 'Start chat'
                    : `Create group${selected.length > 0 ? ` (${selected.length})` : ''}`}
              </Text>
            </Pressable>
          </View>
        )}
      </KeyboardFrame>
    </SafeAreaView>
  );
}
