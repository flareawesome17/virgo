import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  BanIcon,
  BellIcon,
  BellOffIcon,
  CameraIcon,
  CheckIcon,
  FlagIcon,
  LogOutIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  UserIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  useAddConversationMember,
  useAuth,
  useConversation,
  useDeleteConversation,
  useLeaveConversation,
  useMuteConversation,
  useOpenDirectChat,
  useParticipants,
  useTheme,
} from '@/src/hooks';
import {
  GROUP_ABOUT_MAX,
  groupSubtitle,
  type GroupAddPolicy,
  type Participant,
} from '@/src/api';
import { useAllConnections } from '@/src/hooks/useFriends';
import { reportableMessageIds } from '@/src/hooks/useChat';
import { usePins, useRemoveMember, useSetAdmin, useUpdateGroup } from '@/src/hooks/useChatCrew';
import { usePageBottom } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormCard, FormField, FormInput } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PersonSafetySheet, firstName, usePersonSafety } from '@/components/PersonSafetySheet';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { ActionSheet, ChoiceSheet, Pill } from '@/components/WorkspaceBits';
import { PALETTES } from '@/theme';
import { ChatAvatar, isTeamChat } from '@/components/chat/ChatAvatar';
import { MuteSheet } from '@/components/chat/MuteSheet';
import { GroupMemberSheet, memberRoles, type MemberAction } from '@/components/chat/GroupMemberSheet';
import { useGroupPhotoEditor } from '@/components/chat/GroupPhoto';
import { requestInThread } from '@/components/chat/thread-requests';
import {
  chatError,
  firstNameOf,
  groupError,
  mutedUntilLabel,
} from '@/components/chat/chat-words';

for (const Icon of [
  BellIcon, BellOffIcon, CameraIcon, CheckIcon, PencilIcon, PinIcon, PlusIcon, SearchIcon, UserPlusIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const ADD_POLICY_OPTIONS: { value: GroupAddPolicy; label: string; description: string }[] = [
  { value: 'everyone', label: 'Everyone', description: 'Anyone here can add people they are connected with' },
  { value: 'admins', label: 'Admins', description: 'Only admins add people' },
];

/**
 * Conversation info.
 *
 * The counterpart to the thread: who is in it, what it is called, whether it
 * interrupts you, and how to get out of it. Everything here writes to the
 * server — mute and delete are per-person; a group's name, About, photo and
 * people are shared, and only its admins change them.
 */
export default function ConversationInfoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const {
    participants,
    isLoading,
    loadFailed: membersFailed,
    refetch: refetchMembers,
  } = useParticipants(id);
  const { conversation } = useConversation(id);
  const mute = useMuteConversation(id);
  const addMember = useAddConversationMember(id);
  const leave = useLeaveConversation();
  const remove = useDeleteConversation();
  const updateGroup = useUpdateGroup(id ?? '');
  const removeMember = useRemoveMember(id ?? '');
  const setAdmin = useSetAdmin(id ?? '');
  const openDirect = useOpenDirectChat();
  const photo = useGroupPhotoEditor(id ?? '');
  const { pins } = usePins(id);

  const [addOpen, setAddOpen] = useState(false);
  // Only once the sheet is open: the whole list is a page per hundred people.
  const connections = useAllConnections({ enabled: addOpen });
  const [addSearch, setAddSearch] = useState('');
  /** The one being added, so only its row shows the spinner. */
  const [adding, setAdding] = useState<string | null>(null);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [aboutEditing, setAboutEditing] = useState(false);
  const [aboutDraft, setAboutDraft] = useState('');
  const [muteOpen, setMuteOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  /** The group member whose menu is open. */
  const [memberFor, setMemberFor] = useState<Participant | null>(null);
  /** The group member being reported or blocked, from their menu. */
  const [safetyFor, setSafetyFor] = useState<Participant | null>(null);

  // The server's word first: a group with two members left is still a group.
  const isGroup = conversation?.isGroup ?? participants.length > 2;
  const others = useMemo(
    () => participants.filter((p) => p.id !== user?.id),
    [participants, user?.id],
  );
  const title = conversation?.title ?? (isGroup ? 'Group' : (others[0]?.name ?? 'Conversation'));
  const muted = !!conversation?.muted;
  const isAdmin = !!conversation?.isAdmin;
  const team = isTeamChat(conversation);
  // A team chat takes its workspace's name; the server refuses it on its own.
  const canRename = isGroup && isAdmin && !team;
  const canAdd = isGroup && ((conversation?.addPolicy ?? 'everyone') === 'everyone' || isAdmin);
  const about = conversation?.about?.trim() || null;
  const subtitle = conversation ? groupSubtitle(conversation) : null;
  /** Admins first, as the server sends them; kept in that order whatever arrives. */
  const people = useMemo(
    () => participants.slice().sort((a, b) => Number(!!b.is_admin) - Number(!!a.is_admin)),
    [participants],
  );

  // By account id: participants carry it, and a handle is often unpublished.
  // Blocking needs no navigation afterwards — the thread stays, frozen, and
  // the refreshed participants turn this row into Unblock.
  const direct = !isGroup ? (others[0] ?? null) : null;
  const directSafety = usePersonSafety({
    name: direct?.name ?? '',
    target: direct ? { userId: direct.id } : null,
    source: 'chat',
    blockId: direct?.block_id ?? null,
    // The latest messages between the two of you, as this phone has them.
    messages: () =>
      direct && user && id
        ? { conversationId: id, messageIds: reportableMessageIds(queryClient, id, [user.id, direct.id]) }
        : null,
  });
  const directFirst = firstName(direct?.name ?? '');

  /** The other person's work, or their handle, under their name. */
  const directLine = direct ? memberRoles(direct) || (direct.handle ? `@${direct.handle}` : '') : '';

  /** Added while the sheet is open: they keep their row, ticked (board 322). */
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(() => new Set());
  /** Connections not already in this group, narrowed by the search. */
  const addable = useMemo(() => {
    const inside = new Set(participants.map((p) => p.id));
    const q = addSearch.trim().toLowerCase();
    return connections.friends.filter(
      (f) =>
        f.friend_user_id &&
        (!inside.has(f.friend_user_id) || justAdded.has(f.friend_user_id)) &&
        (!q || f.friend_name.toLowerCase().includes(q)),
    );
  }, [connections.friends, participants, addSearch, justAdded]);
  /** The direct chat's contact: the other person, not you as well. */
  const contactRows = useMemo(() => participants.filter((p) => p.id !== user?.id), [participants, user?.id]);
  const closeAdd = () => {
    setAddOpen(false);
    setJustAdded(new Set());
  };

  const submitRename = () => {
    const next = titleDraft.trim();
    if (!next) return;
    updateGroup.mutate(
      { title: next },
      {
        onSuccess: () => setRenaming(false),
        onError: (err) => toast({ text: groupError(err), icon: 'failed' }),
      },
    );
  };

  const submitAbout = () => {
    updateGroup.mutate(
      { about: aboutDraft.trim() || null },
      {
        onSuccess: () => setAboutEditing(false),
        onError: (err) => toast({ text: groupError(err), icon: 'failed' }),
      },
    );
  };

  const applyMute = (minutes: number) => {
    setMuteOpen(false);
    mute.mutate(minutes, {
      onError: (err) => toastError('Couldn’t change notifications', err, () => applyMute(minutes)),
    });
  };

  /** Back to the chat, opening on search or the Pinned sheet. */
  const openInThread = (kind: 'search' | 'pins') => {
    if (!id) return;
    requestInThread(id, kind === 'pins' ? { kind: 'pins' } : { kind: 'search' });
    goBackOr(`/chat/${id}`);
  };

  const onMemberAction = (action: MemberAction, p: Participant) => {
    const first = firstNameOf(p.name);
    switch (action) {
      case 'message':
        openDirect.mutate(p.id, {
          onSuccess: ({ id: chatId }) => router.push(`/chat/${chatId}`),
          onError: (err) => toast({ text: chatError(err), icon: 'failed' }),
        });
        return;
      case 'profile':
        if (p.handle) router.push(`/u/${p.handle}`);
        return;
      case 'admin':
        setAdmin.mutate(
          { userId: p.id, admin: !p.is_admin },
          {
            onSuccess: () => toast(p.is_admin ? `${first} is no longer an admin` : `${first} is an admin now`),
            onError: (err) => toast({ text: groupError(err), icon: 'failed' }),
          },
        );
        return;
      case 'remove':
        confirm.ask({
          title: `Remove ${first} from the group?`,
          message: `${first} won’t see new messages. The chat says ${first} was removed.`,
          confirmLabel: 'Remove',
          busyLabel: 'Removing…',
          onConfirm: () => removeMember.mutateAsync(p.id),
          onDone: () => toast(`${first} was removed from the group`),
          explain: groupError,
        });
        return;
      case 'report':
        setSafetyFor(p);
        return;
    }
  };

  /** Past the thread as well as this screen: it no longer exists for this account. */
  const toMessages = () => router.dismissTo('/(app)/(tabs)/connect?view=messages');

  const confirmLeave = () =>
    // Said plainly: leaving takes the group and its history out of your app.
    // The row used to promise the history would stay, and then the thread
    // couldn’t be opened at all.
    confirm.ask({
      title: 'Leave group?',
      message:
        "You'll stop getting its messages, and the group and its history will be removed from your chats. It carries on for everyone else.",
      confirmLabel: 'Leave',
      busyLabel: 'Leaving…',
      onConfirm: () => leave.mutateAsync(id),
      onDone: toMessages,
      explain: groupError,
    });

  const confirmDelete = () =>
    confirm.ask({
      title: 'Delete this conversation?',
      message: isGroup
        ? 'This removes the conversation and its history from your app, and leaves the group.'
        : 'This clears the conversation from your app. The other person keeps their copy, and a new message from them will start the thread again.',
      onConfirm: () => remove.mutateAsync(id),
      onDone: toMessages,
      explain: chatError,
    });

  const addPerson = (userId: string, name: string) => {
    // One at a time: the others wait, without going grey under the finger.
    if (adding !== null) return;
    setAdding(userId);
    // The sheet stays: adding three people was opening it three times.
    addMember.mutate(userId, {
      onSuccess: () => setJustAdded((current) => new Set(current).add(userId)),
      onError: (err) => toast({ text: `Couldn’t add ${firstNameOf(name)}. ${groupError(err)}`, icon: 'failed' }),
      onSettled: () => setAdding(null),
    });
  };

  const renameForm = (
    <View className="w-full mt-4 gap-3">
      <FormInput
        value={titleDraft}
        onChangeText={setTitleDraft}
        placeholder="Group name"
        accessibilityLabel="Group name"
        autoFocus
      />
      <View className="flex-row gap-3">
        <Button tone="quiet" label="Cancel" onPress={() => setRenaming(false)} className="flex-1" />
        <Button
          label="Save name"
          onPress={submitRename}
          disabled={!titleDraft.trim()}
          busy={updateGroup.isPending && 'Saving…'}
          className="flex-1"
        />
      </View>
    </View>
  );

  /** One of the three tiles under About. */
  const tile = (
    label: string,
    Icon: LucideIcon,
    onPress: () => void,
    a11y?: string,
    busy = false,
  ) => (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      accessibilityState={{ busy }}
      className="flex-1 min-h-[68px] py-2 rounded-[20px] bg-card border border-border/40 items-center justify-center gap-1 active:opacity-60"
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.mutedForeground} />
      ) : (
        <Icon size={20} className="text-foreground" />
      )}
      <Text className="text-foreground text-meta font-semibold" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );

  const deleteAction = (
    <View className="px-5 mt-5">
      <TextButton tone="danger" label="Delete conversation" onPress={confirmDelete} />
      <Text className="text-muted-foreground text-meta text-center">
        {isGroup ? 'Clears the history and leaves' : 'Clears the history for you only'}
      </Text>
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title={isGroup ? 'Group info' : 'Contact info'}
        onBack={() => goBackOr(`/chat/${id}`)}
      />
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: pageBottom }}
        >
          {isGroup ? (
            <>
              {/* The photo (admins change it), the name (admins rename it,
                  except a team chat's), and what made the group. */}
              <View className="items-center px-5 mt-3">
                <View style={{ width: 88, height: 88 }}>
                  <ChatAvatar name={title} url={conversation?.avatarUrl} size={88} group square={team} />
                  {photo.busy ? (
                    <View
                      className="absolute inset-0 items-center justify-center bg-background/60"
                      style={{ borderRadius: team ? 25 : 44 }}
                    >
                      <ActivityIndicator size="small" color={palette.primary} />
                    </View>
                  ) : null}
                  {isAdmin ? (
                    <Pressable
                      onPress={() => setPhotoMenuOpen(true)}
                      disabled={photo.busy}
                      accessibilityRole="button"
                      accessibilityLabel="Change the group photo"
                      hitSlop={4}
                      className="absolute -right-1 -bottom-1 w-9 h-9 rounded-full bg-card border border-border/40 items-center justify-center active:opacity-60"
                    >
                      <CameraIcon size={17} className="text-foreground" />
                    </Pressable>
                  ) : null}
                </View>

                {renaming ? (
                  renameForm
                ) : (
                  <Pressable
                    onPress={() => {
                      setTitleDraft(conversation?.title ?? '');
                      setRenaming(true);
                    }}
                    disabled={!canRename}
                    accessibilityRole={canRename ? 'button' : 'header'}
                    accessibilityLabel={canRename ? `${title}. Rename the group` : title}
                    className="mt-2 min-h-[44px] flex-row items-center justify-center gap-1.5 max-w-full active:opacity-60"
                  >
                    <Text
                      className="text-foreground text-title font-bold tracking-tight text-center"
                      numberOfLines={2}
                      style={{ flexShrink: 1 }}
                    >
                      {title}
                    </Text>
                    {canRename ? <PencilIcon size={17} className="text-muted-foreground" /> : null}
                  </Pressable>
                )}
                {subtitle ? (
                  <Text className={`text-muted-foreground text-meta text-center ${renaming ? 'mt-3' : ''}`}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>

              <View className="px-5 mt-5 gap-4">
                {/* About: the one line everyone sees at the top of info. */}
                {aboutEditing ? (
                  <View className="gap-2">
                    <FormField label="About">
                      <FormInput
                        value={aboutDraft}
                        onChangeText={setAboutDraft}
                        placeholder="The date, the place, where call sheets go"
                        accessibilityLabel="About this group"
                        maxLength={GROUP_ABOUT_MAX}
                        multiline
                        autoFocus
                      />
                    </FormField>
                    <Text className="text-muted-foreground text-meta text-right" style={{ fontVariant: ['tabular-nums'] }}>
                      {aboutDraft.length}/{GROUP_ABOUT_MAX}
                    </Text>
                    <View className="flex-row gap-3">
                      <Button tone="quiet" label="Cancel" onPress={() => setAboutEditing(false)} className="flex-1" />
                      <Button
                        label="Save"
                        onPress={submitAbout}
                        busy={updateGroup.isPending && 'Saving…'}
                        className="flex-1"
                      />
                    </View>
                  </View>
                ) : about || isAdmin ? (
                  <Pressable
                    onPress={() => {
                      setAboutDraft(about ?? '');
                      setAboutEditing(true);
                    }}
                    disabled={!isAdmin}
                    accessibilityRole={isAdmin ? 'button' : 'text'}
                    accessibilityLabel={`About. ${about ?? 'Nothing yet'}`}
                    accessibilityHint={isAdmin ? 'Changes what everyone here sees' : undefined}
                    className="rounded-[20px] border border-border/40 bg-card p-4 flex-row items-start gap-3 active:opacity-60"
                  >
                    <View className="flex-1 min-w-0 gap-0.5">
                      <Text className="text-muted-foreground text-meta font-semibold">About</Text>
                      <Text className={`text-body ${about ? 'text-foreground' : 'text-muted-foreground'}`}>
                        {about ?? 'Add a line everyone here sees: the date, the place, where call sheets go.'}
                      </Text>
                    </View>
                    {isAdmin ? <PencilIcon size={17} className="text-muted-foreground mt-0.5" /> : null}
                  </Pressable>
                ) : null}

                <View className="flex-row gap-2">
                  {tile('Search', SearchIcon, () => openInThread('search'), 'Search this chat')}
                  {tile(
                    muted ? 'Muted' : 'Mute',
                    muted ? BellOffIcon : BellIcon,
                    () => (muted ? applyMute(0) : setMuteOpen(true)),
                    muted ? `Muted. ${mutedUntilLabel(conversation?.mutedUntil ?? null)}. Unmute` : 'Mute',
                    mute.isPending,
                  )}
                  {tile(
                    pins.length > 0 ? `Pinned ${pins.length}` : 'Pinned',
                    PinIcon,
                    () => openInThread('pins'),
                    `Pinned, ${pins.length}`,
                  )}
                </View>
              </View>

              {/* People, admins first. */}
              <View className="px-5 mt-5 gap-2.5">
                <SectionHeading>
                  {participants.length > 0
                    ? `${participants.length} ${participants.length === 1 ? 'person' : 'people'}`
                    : 'People'}
                </SectionHeading>
                <FormCard>
                  {canAdd ? (
                    <ListRow
                      first
                      lead={
                        <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center">
                          <PlusIcon size={18} className="text-primary" />
                        </View>
                      }
                      title="Add people"
                      arrow={false}
                      onPress={() => {
                        setAddSearch('');
                        setAddOpen(true);
                      }}
                    />
                  ) : null}
                  {isLoading && participants.length === 0 ? (
                    <RowsSkeleton count={2} label="Loading the people here" className="px-4" />
                  ) : membersFailed && participants.length === 0 ? (
                    // An empty card read as a group with nobody in it.
                    <LoadFailed what="the people here" onRetry={() => void refetchMembers()} compact />
                  ) : (
                    people.map((p, i) => {
                      const me = p.id === user?.id;
                      const roles = memberRoles(p);
                      return (
                        <ListRow
                          key={p.id}
                          first={i === 0 && !canAdd}
                          lead={<PersonFace name={p.name} url={p.avatar_url} size={40} />}
                          title={me ? 'You' : p.name}
                          note={roles || undefined}
                          arrow={false}
                          trailing={
                            p.blocked_by_me || p.is_admin ? (
                              <View className="flex-row items-center gap-1.5">
                                {p.blocked_by_me ? <Pill tone="danger">Blocked</Pill> : null}
                                {p.is_admin ? <Pill tone="muted">Admin</Pill> : null}
                              </View>
                            ) : undefined
                          }
                          onPress={me ? undefined : () => setMemberFor(p)}
                          // A label replaces what the row contains, so the pills
                          // are only heard if the label says them too.
                          accessibilityLabel={[
                            me ? 'You' : p.name,
                            roles || null,
                            p.is_admin ? 'admin' : null,
                            p.blocked_by_me ? 'blocked' : null,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                          accessibilityHint={me ? undefined : 'Shows what you can do'}
                        />
                      );
                    })
                  )}
                </FormCard>
              </View>

              {/* Who can add people (admins), then the ways out. */}
              <View className="px-5 mt-5">
                <FormCard>
                  {isAdmin ? (
                    <ListRow
                      first
                      title="Who can add people"
                      value={(conversation?.addPolicy ?? 'everyone') === 'admins' ? 'Admins' : 'Everyone'}
                      busy={updateGroup.isPending}
                      onPress={() => setPolicyOpen(true)}
                    />
                  ) : null}
                  <ListRow
                    first={!isAdmin}
                    icon={LogOutIcon}
                    title="Leave group"
                    note="Removes the group and its history from your chats"
                    arrow={false}
                    onPress={confirmLeave}
                  />
                </FormCard>
              </View>

              {deleteAction}
            </>
          ) : (
            <>
              {/* Who it is with, and what they do, or their handle. */}
              <View className="items-center px-5 mt-3">
                <PersonFace name={title} url={others[0]?.avatar_url} size={88} />
                <Text
                  accessibilityRole="header"
                  className="text-foreground text-title font-bold tracking-tight mt-3 text-center"
                >
                  {title}
                </Text>
                {directLine ? (
                  <Text className="text-muted-foreground text-meta text-center mt-1">{directLine}</Text>
                ) : null}
              </View>

              <View className="px-5 mt-5 gap-2.5">
                <SectionHeading>Notifications</SectionHeading>
                <FormCard>
                  <ListRow
                    first
                    icon={muted ? BellOffIcon : BellIcon}
                    title={muted ? 'Unmute' : 'Mute notifications'}
                    note={
                      muted
                        ? mutedUntilLabel(conversation?.mutedUntil ?? null) || undefined
                        : 'No sounds, banners or badge from this chat'
                    }
                    arrow={false}
                    busy={mute.isPending}
                    onPress={() => (muted ? applyMute(0) : setMuteOpen(true))}
                  />
                </FormCard>
              </View>

              <View className="px-5 mt-5 gap-2.5">
                <SectionHeading>Contact</SectionHeading>
                <FormCard>
                  {isLoading && participants.length === 0 ? (
                    <RowsSkeleton count={2} label="Loading the people here" className="px-4" />
                  ) : membersFailed && participants.length === 0 ? (
                    <LoadFailed what="the members" onRetry={() => void refetchMembers()} compact />
                  ) : (
                    // The person you are talking to. Your own row ("YOU") said
                    // nothing you didn't know (board 322).
                    contactRows.map((p, i) => (
                      <ListRow
                        key={p.id}
                        first={i === 0}
                        lead={<PersonFace name={p.name} url={p.avatar_url} size={40} />}
                        title={p.name}
                        trailing={p.blocked_by_me ? <Pill tone="danger">Blocked</Pill> : undefined}
                        // Their profile, when they have a public page to open.
                        onPress={p.handle ? () => router.push(`/u/${p.handle}`) : undefined}
                        accessibilityLabel={p.blocked_by_me ? `${p.name}, blocked` : p.name}
                        accessibilityHint={p.handle ? 'Opens their profile' : undefined}
                      />
                    ))
                  )}
                </FormCard>
              </View>

              {/* Direct-chat shortcuts. "Your connections" was here too, and led
                  away from the person this chat is with (board 322). */}
              {others[0]?.handle ? (
                <View className="px-5 mt-5 gap-2.5">
                  <SectionHeading>Shortcuts</SectionHeading>
                  <FormCard>
                    {/* Their profile, the obvious next stop from a chat — which was
                        missing while "who is nearby", unrelated to this person, sat
                        here. Only when they have a public page to open. */}
                    <ListRow
                      first
                      icon={UserIcon}
                      title="View profile"
                      onPress={() => router.push(`/u/${others[0].handle}`)}
                    />
                  </FormCard>
                </View>
              ) : null}

              {/* Safety, for a direct chat. Its own card rather than a place in
                  Exits: blocking keeps the conversation, so it is not a way out of
                  it, and reporting has nothing to do with leaving. */}
              {direct ? (
                <View className="px-5 mt-5 gap-2.5">
                  <SectionHeading>Safety</SectionHeading>
                  <FormCard>
                    <ListRow
                      first
                      icon={FlagIcon}
                      title={`Report ${directFirst}`}
                      note="Tell us something's wrong. They won't know."
                      arrow={false}
                      onPress={directSafety.openReport}
                    />
                    {direct.blocked_by_me ? (
                      <ListRow
                        icon={BanIcon}
                        title={`Unblock ${directFirst}`}
                        note="You’ll be able to message each other in this chat again."
                        arrow={false}
                        busy={directSafety.pending}
                        onPress={directSafety.confirmUnblock}
                      />
                    ) : (
                      <ListRow
                        icon={BanIcon}
                        title={`Block ${directFirst}`}
                        note="They can't message you or find you. They won't be told."
                        danger
                        arrow={false}
                        busy={directSafety.pending}
                        onPress={directSafety.confirmBlock}
                      />
                    )}
                  </FormCard>
                </View>
              ) : null}

              {deleteAction}
            </>
          )}
        </KeyboardScroll>
      </KeyboardFrame>

      <MuteSheet visible={muteOpen} onClose={() => setMuteOpen(false)} onPick={applyMute} />

      {/* Add members */}
      <BottomSheet visible={addOpen} onClose={closeAdd}>
        <SheetHeader title="Add to group" note="Only your connections can be added." />
        {connections.friends.length > 8 ? (
          <SearchField
            value={addSearch}
            onChangeText={setAddSearch}
            placeholder="Search your connections"
            className="mx-5 mb-2"
          />
        ) : null}

        {/* Loading and failure first: "everyone is already in this group"
            showed while the list was still on its way. */}
        {connections.loading ? (
          <RowsSkeleton label="Loading your connections" />
        ) : connections.loadFailed && connections.friends.length === 0 ? (
          <LoadFailed what="your connections" onRetry={() => void connections.refetch()} compact />
        ) : addable.length === 0 ? (
          <Text className="text-muted-foreground text-meta text-center px-5 py-8">
            {addSearch.trim()
              ? `No connections match “${addSearch.trim()}”.`
              : 'Everyone you are connected with is already in this group.'}
          </Text>
        ) : (
          <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
            {addable.map((f) => {
              const userId = f.friend_user_id!;
              const added = justAdded.has(userId);
              return (
                <ListRow
                  key={f.id}
                  sheet
                  lead={<PersonFace name={f.friend_name} url={f.friend_avatar_url} size={40} />}
                  title={f.friend_name}
                  busy={adding === userId}
                  onPress={added ? undefined : () => addPerson(userId, f.friend_name)}
                  accessibilityLabel={`Add ${f.friend_name}`}
                  trailing={
                    added ? (
                      <View className="flex-row items-center gap-1">
                        <CheckIcon size={15} className="text-success" />
                        <Text className="text-success text-meta font-semibold">Added</Text>
                      </View>
                    ) : (
                      <UserPlusIcon size={17} className="text-primary" />
                    )
                  }
                />
              );
            })}
          </ScrollView>
        )}

        <Button size="lg" tone="quiet" label="Done" onPress={closeAdd} className="mx-5 mt-3 mb-5" />
      </BottomSheet>

      {/* The group photo: choose one, or take it off. The menu is the confirmation. */}
      <ActionSheet
        visible={photoMenuOpen}
        title="Group photo"
        actions={[
          { label: conversation?.avatarUrl ? 'Choose a new photo' : 'Choose a photo', onPress: () => void photo.choose() },
          ...(conversation?.avatarUrl
            ? [{ label: 'Remove photo', destructive: true, onPress: photo.remove }]
            : []),
        ]}
        onClose={() => setPhotoMenuOpen(false)}
      />

      <ChoiceSheet
        visible={policyOpen}
        title="Who can add people"
        hint="Admins can always add and remove people."
        options={ADD_POLICY_OPTIONS}
        value={conversation?.addPolicy ?? 'everyone'}
        onChoose={(addPolicy) => {
          if (addPolicy === (conversation?.addPolicy ?? 'everyone')) return;
          updateGroup.mutate({ addPolicy }, { onError: (err) => toast({ text: groupError(err), icon: 'failed' }) });
        }}
        onClose={() => setPolicyOpen(false)}
      />

      <GroupMemberSheet
        member={memberFor}
        iAmAdmin={isAdmin}
        onClose={() => setMemberFor(null)}
        onAction={onMemberAction}
      />

      {directSafety.sheets}

      {/* Report or block, from a member's menu. */}
      <PersonSafetySheet
        visible={!!safetyFor}
        onClose={() => setSafetyFor(null)}
        name={safetyFor?.name ?? ''}
        target={safetyFor ? { userId: safetyFor.id } : null}
        source="chat"
        blockId={safetyFor?.block_id ?? null}
      />

      {confirm.element}
    </SafeAreaView>
  );
}
