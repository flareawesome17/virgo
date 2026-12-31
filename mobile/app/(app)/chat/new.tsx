import { FlatList, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { UsersIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useCreateGroupChat, useOpenDirectChat } from '@/src/hooks';
import { useAllConnections } from '@/src/hooks/useFriends';
import { usePageBottom } from '@/src/lib/layout';
import { goToTab } from '@/src/lib/navigation';
import { useStepBack } from '@/src/lib/step-back';
import { toastError } from '@/src/lib/toast';
import { EmptyState } from '@/components/EmptyState';
import { FormField, FormFooter, FormInput, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PickRow } from '@/components/PickRow';
import { goBackOr } from '@/components/ScreenHeader';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import type { Friend } from '@/src/api';

cssInterop(UsersIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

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
  const pageBottom = usePageBottom();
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
      onError: (err: unknown) => toastError('Couldn’t open chat', err, () => openWith(userId)),
      onSettled: () => setOpening(null),
    });
  };

  const toggle = (userId: string) =>
    setSelected((prev) => (prev.includes(userId) ? prev.filter((x) => x !== userId) : [...prev, userId]));

  const named = title.trim().length > 0;
  const create = () => {
    if (selected.length === 0 || !named) return;
    createGroup.mutate(
      { title: title.trim(), memberIds: selected },
      { onSuccess: ({ id }) => router.replace(`/chat/${id}`) },
    );
  };

  // Back to the people, by any way back. Who was chosen and the name are kept
  // for "New group" again.
  const leaveGroup = () => setGroup(false);
  useStepBack(group, leaveGroup);

  const header = (
    <>
      {group ? (
        <View className="px-5 mt-5">
          <FormField label="Group name">
            <FormInput value={title} onChangeText={setTitle} placeholder="e.g. Reyes Wedding Team" />
          </FormField>
        </View>
      ) : null}

      {chattable.length > 8 ? (
        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder="Search your connections"
          className="mx-5 mt-4"
        />
      ) : null}

      {!group && chattable.length > 1 ? (
        <View className="mt-2">
          <ListRow
            sheet
            arrow
            lead={
              <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center">
                <UsersIcon size={20} className="text-primary" />
              </View>
            }
            title="New group"
            onPress={() => setGroup(true)}
            accessibilityHint="Choose several people for a group chat"
          />
        </View>
      ) : null}

      <SectionHeading className="px-5 mt-5 mb-1">
        {group ? `People (${selected.length})` : 'Your connections'}
      </SectionHeading>
    </>
  );

  const empty = loading ? (
    // Loading before anything else: "No connections yet" showed for the
    // moment the list took to arrive.
    <CardListSkeleton />
  ) : loadFailed && chattable.length === 0 ? (
    <LoadFailed what="your connections" onRetry={() => refetch()} compact />
  ) : chattable.length === 0 ? (
    <EmptyState
      icon={UsersIcon}
      title="No connections yet"
      body="You can only chat with people you’re connected with. Find them in Messages › People."
      action={{ label: 'Find people', onPress: () => goToTab('/(app)/(tabs)/connect?view=people') }}
    />
  ) : (
    <Text className="text-muted-foreground text-meta text-center px-5 py-6">
      No connections match “{search.trim()}”.
    </Text>
  );

  const renderItem = ({ item: f }: { item: Friend }) => {
    const userId = f.friend_user_id!;
    const face = <PersonFace name={f.friend_name} url={f.friend_avatar_url} size={40} />;
    // The email tells two people with one name apart, on screen and read out.
    const email = f.friend_email || undefined;
    return group ? (
      <PickRow
        many
        bare
        className="px-5"
        lead={face}
        title={f.friend_name}
        note={email}
        on={selected.includes(userId)}
        onPress={() => toggle(userId)}
      />
    ) : (
      <ListRow
        sheet
        lead={face}
        title={f.friend_name}
        note={email}
        busy={opening === userId}
        onPress={() => openWith(userId)}
        accessibilityHint="Opens your chat"
      />
    );
  };

  return (
    <InsetFrame edges={['top']}>
      <FormHeader
        title={group ? 'New group' : 'New chat'}
        // From a new group the X goes back to the people, as it goes back a
        // step in New showcase; from the people it leaves.
        onClose={group ? leaveGroup : () => goBackOr('/(app)/(tabs)/connect?view=messages')}
      />
      <KeyboardFrame>
        <FlatList
          className="flex-1"
          data={loading ? [] : shown}
          keyExtractor={(f) => f.id}
          renderItem={renderItem}
          extraData={[group, selected, opening]}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={{ paddingBottom: group ? 24 : pageBottom }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          initialNumToRender={14}
          windowSize={9}
        />

        {group ? (
          <FormFooter
            label={
              createGroup.isPending
                ? 'Creating…'
                : selected.length > 0
                  ? `Create group (${selected.length})`
                  : 'Choose people'
            }
            onPress={create}
            disabled={selected.length === 0 || !named}
            busy={createGroup.isPending}
            note={selected.length > 0 && !named ? 'Give the group a name so people recognise it.' : undefined}
            notice={
              createGroup.isError ? (
                <FormSaveError error={createGroup.error} title="Couldn’t create group" />
              ) : undefined
            }
          />
        ) : null}
      </KeyboardFrame>
    </InsetFrame>
  );
}
