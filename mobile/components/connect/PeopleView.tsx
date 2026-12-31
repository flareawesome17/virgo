import {
  View,
  Text,
  FlatList,
  RefreshControl,
  Pressable,
  Platform,
} from 'react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useNavigation } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  SearchIcon,
  UserPlusIcon,
  UsersIcon,
  MapPinIcon,
  EllipsisIcon,
  MessageCircleIcon,
  BriefcaseIcon,
  CalendarIcon,
  BanknoteIcon,
  Undo2Icon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  useAnswerEnquiry,
  useDeleteFriend,
  useFriendPresence,
  useFriends,
  useHireEnquiries,
  useOpenDirectChat,
  usePeopleSearch,
  usePeopleUnseen,
  useRespondToFriendRequest,
  useSendFriendRequest,
  useTheme,
} from '@/src/hooks';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';
import { SearchField } from '@/components/SearchField';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { useTabBottomInset } from '@/components/TabScreen';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { shortDate } from '@/src/lib/dates';
import { lastSeenLabel, usePresence } from '@/src/lib/presence-store';
import { toast, toastError } from '@/src/lib/toast';
import { ApiError, type Friend, type HireEnquiry, type PersonResult } from '@/src/api';
import { PALETTES } from '@/theme';

for (const Icon of [BriefcaseIcon, CalendarIcon, BanknoteIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A value once it has stopped changing for `ms`.
 *
 * For the people search: every keystroke was a request, and typing a name at
 * speed hit the rate limit, which came back as a search error.
 */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

const tap = () => {
  if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
};

/**
 * Whether a name matches what was typed: the start of the name, of any word
 * in it, or of the handle with its @ left off.
 */
function nameMatches(q: string, name: string, handle?: string | null): boolean {
  const needle = q.trim().replace(/^@+/, '').toLowerCase();
  if (!needle) return false;
  const lower = name.toLowerCase();
  if (lower.startsWith(needle) || lower.split(/\s+/).some((w) => w.startsWith(needle))) return true;
  return !!handle && handle.toLowerCase().startsWith(needle);
}

/** How many there are, at the end of a section's heading. */
function Count({ of }: { of: number }) {
  if (!of) return null;
  return <Text className="text-muted-foreground text-meta">{of}</Text>;
}

/** People on their way. The skeleton keeps a page's margin; it is inside one here. */
function LoadingPeople() {
  return (
    <View className="-mx-5 -mt-3">
      <CardListSkeleton count={3} />
    </View>
  );
}

/**
 * Messages › People.
 *
 * Who is waiting on you — hire enquiries and connection requests — then the
 * requests you are waiting on, then everyone you are connected to, by name.
 * Searching looks through your own connections first and the rest of Virgo
 * after them.
 *
 * Collaborators by workspace used to fill the rest of this screen: every
 * member of every workspace, one person as many times as they had
 * workspaces, with Access and Remove. Each workspace's Members tab is where
 * that is managed, and it is still there.
 */
export function PeopleView() {
  const bottomInset = useTabBottomInset();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  const sendRequest = useSendFriendRequest();
  const respond = useRespondToFriendRequest();
  const removeFriend = useDeleteFriend();
  const unseen = usePeopleUnseen();
  const confirm = useConfirm();

  // Requests addressed to me. `requested_by: 'them'` is the recipient's side of
  // the pair the server writes.
  const incoming = useFriends({ status: 'pending', requested_by: 'them', limit: 100 });
  // Requests I sent, so they can be taken back.
  const outgoing = useFriends({ status: 'pending', requested_by: 'me', limit: 100 });
  const hire = useHireEnquiries();
  /*
   * useFriendPresence, not useFriends: it seeds the presence store from the
   * snapshot, which is what puts a live dot on each row. Every connection, by
   * name.
   */
  const connections = useFriendPresence();

  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const settledSearch = useSettled(search, 300);
  const term = search.trim();
  const searching = term.length >= 2;
  const people = usePeopleSearch(settledSearch);
  /** The incoming request whose More menu is open. */
  const [safetyFor, setSafetyFor] = useState<Friend | null>(null);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      incoming.refetch(),
      outgoing.refetch(),
      connections.refetch(),
      hire.refetch(),
      unseen.refetch(),
      ...(searching ? [people.refetch()] : []),
    ]);
    setRefreshing(false);
  };

  // ── Actions ───────────────────────────────────────────────────────────────

  const { ask } = confirm;
  const { mutateAsync: removeRow } = removeFriend;

  const withdraw = (row: Friend) =>
    ask({
      title: 'Withdraw your request?',
      message: `${row.friend_name} will no longer see it.`,
      cancelLabel: 'Keep it',
      confirmLabel: 'Withdraw',
      busyLabel: 'Withdrawing…',
      onConfirm: () => removeRow(row.id),
    });

  /**
   * Accepting or declining, once. The row leaves the list as soon as it is
   * answered (useRespondToFriendRequest), so it cannot be answered twice.
   */
  const answer = (row: Friend, accept: boolean): void => {
    // Not callbacks handed to `mutate`: those are kept for the last call only,
    // so of two quick answers the first could fail without a word.
    respond.mutateAsync({ id: row.id, accept }).then(
      () => {
        if (accept) tap();
      },
      (err: unknown) =>
        toastError(
          accept ? "Couldn't accept the request" : "Couldn't decline the request",
          err,
          () => answer(row, accept),
        ),
    );
  };

  /**
   * A search result says there is a request, and the list it would be in has
   * not loaded or no longer has it. The button did nothing at all.
   */
  const requestMissing = (list: { refetch: () => unknown }) => {
    toast({ text: "Couldn't open the request. Try again.", icon: 'failed' });
    void list.refetch();
    void people.refetch();
  };

  /*
   * Nothing said for a request that went: the button turning to "Requested"
   * with a tap is the answer. "They will see it in their network" named a
   * screen the app no longer has.
   */
  const connect = (userId: string) =>
    sendRequest.mutate(
      { userId },
      {
        onSuccess: tap,
        onError: (err) => {
          // A 400 is the relationship having moved on somewhere else — already
          // connected, already asked, or they asked first — so the row is out
          // of date rather than wrong. Refreshing it shows the right button.
          if (err instanceof ApiError && err.status === 400) {
            void people.refetch();
            void incoming.refetch();
            return;
          }
          toastError("Couldn't send the request", err, () => connect(userId));
        },
      },
    );

  // One function for every row, the same one each render. Each row was given
  // a new arrow of its own, which made a memoised row redraw anyway: every
  // letter typed in the search box drew every connection again.
  const onMoreFriend = useCallback(
    (row: Friend) =>
      ask({
        title: `Remove ${row.friend_name}?`,
        // Says what survives: removing a connection does not take them off the
        // workspaces they were already added to.
        message:
          'They will no longer be one of your connections. They stay on any workspace you already added them to — remove them there separately.',
        confirmLabel: 'Remove',
        busyLabel: 'Removing…',
        onConfirm: () => removeRow(row.id),
      }),
    [ask, removeRow],
  );

  // ── Search ────────────────────────────────────────────────────────────────

  /** Your own connections that match, first, by name. */
  const connectionMatches = useMemo(
    () =>
      searching
        ? connections.friends.filter((f) => nameMatches(term, f.friend_name, f.friend_handle))
        : [],
    [searching, connections.friends, term],
  );
  const shownAccountIds = useMemo(
    () => new Set(connectionMatches.map((f) => f.friend_user_id).filter(Boolean) as string[]),
    [connectionMatches],
  );
  const results = useMemo(
    () => people.people.filter((p) => !shownAccountIds.has(p.id)),
    [people.people, shownAccountIds],
  );
  // Nothing is said about a search that has not been run yet. "Nobody found"
  // flashed while the debounce settled, and any refresh in the background
  // collapsed results that were already on screen into a spinner.
  const settling = term !== settledSearch.trim();
  const resultsPending = settling || people.isLoading;

  const pendingEnquiries = hire.pending;
  const otherEnquiries = hire.enquiries.length - pendingEnquiries.length;

  /*
   * Connections draw as the list scrolls (board 322): a few hundred rendered
   * at once, each with its own presence and chat hooks, and People took
   * seconds to open. Everything above them is the list's header.
   */
  const listed = !searching && !connections.loading ? connections.friends : [];
  const renderConnection = ({ item, index }: { item: Friend; index: number }) => {
    const first = index === 0;
    const last = index === listed.length - 1;
    return (
      // One FormCard between them, drawn a row at a time.
      <View
        className="mx-5 bg-card overflow-hidden border-border/40"
        style={{
          borderLeftWidth: 1,
          borderRightWidth: 1,
          borderTopWidth: first ? 1 : 0,
          borderBottomWidth: last ? 1 : 0,
          borderTopLeftRadius: first ? 20 : 0,
          borderTopRightRadius: first ? 20 : 0,
          borderBottomLeftRadius: last ? 20 : 0,
          borderBottomRightRadius: last ? 20 : 0,
        }}
      >
        <FriendRow friend={item} first={first} onMore={onMoreFriend} />
      </View>
    );
  };

  const searchResults = (
    <View className="px-5 pt-3 gap-5">
      {connectionMatches.length > 0 ? (
        <View className="gap-2.5">
          <SectionHeading>Your connections</SectionHeading>
          <FormCard>
            {connectionMatches.map((f, i) => (
              <FriendRow key={f.id} friend={f} first={i === 0} onMore={onMoreFriend} />
            ))}
          </FormCard>
        </View>
      ) : null}

      <View className="gap-2.5">
        <SectionHeading>People on Virgo</SectionHeading>
        {resultsPending && results.length === 0 ? (
          <LoadingPeople />
        ) : (
          <FormCard>
            {people.loadFailed && results.length === 0 ? (
              <LoadFailed what="the search results" onRetry={() => people.refetch()} compact />
            ) : results.length === 0 ? (
              <EmptyState
                compact
                icon={SearchIcon}
                title={connectionMatches.length > 0 ? 'Nobody else by that name' : 'Nobody found'}
                body={
                  connectionMatches.length > 0
                    ? undefined
                    : 'Try a first name, a surname, an @handle, or their full email address.'
                }
              />
            ) : (
              results.map((p, i) => {
                const sent = outgoing.friends.find((f) => f.friend_user_id === p.id);
                const received = incoming.friends.find((f) => f.friend_user_id === p.id);
                return (
                  <PersonRow
                    key={p.id}
                    person={p}
                    first={i === 0}
                    connecting={
                      sendRequest.isPending &&
                      !!sendRequest.variables &&
                      'userId' in sendRequest.variables &&
                      sendRequest.variables.userId === p.id
                    }
                    onConnect={() => connect(p.id)}
                    onWithdraw={() => (sent ? withdraw(sent) : requestMissing(outgoing))}
                    onAccept={() => (received ? answer(received, true) : requestMissing(incoming))}
                    // The one being answered has left the list of requests.
                    accepting={respond.isPending && !received}
                    waiting={respond.isPending}
                  />
                );
              })
            )}
          </FormCard>
        )}
      </View>
    </View>
  );

  const sections = (
    <View className="px-5 pt-3 gap-5">
      {/* Paid work waiting on you. It lived under Settings, with no count
          anywhere, and was found only through its push. */}
      {pendingEnquiries.length > 0 ? (
        <View className="gap-2.5">
          <SectionHeading
            right={<Count of={pendingEnquiries.length} />}
            action={{
              label: 'See all',
              accessibilityLabel: 'See all hire enquiries',
              onPress: () => router.push('/friends/enquiries'),
            }}
          >
            Hire enquiries
          </SectionHeading>
          <View className="gap-4">
            {pendingEnquiries.map((e) => (
              <EnquiryCard key={e.id} enquiry={e} />
            ))}
          </View>
        </View>
      ) : otherEnquiries > 0 ? (
        // Answered and sent ones still need a way in.
        <FormCard>
          <ListRow
            first
            icon={BriefcaseIcon}
            title="Hire enquiries"
            onPress={() => router.push('/friends/enquiries')}
          />
        </FormCard>
      ) : hire.loadFailed && !hire.data ? (
        // Said, not left out: a list that failed looked like nobody asking.
        <View className="gap-2.5">
          <SectionHeading>Hire enquiries</SectionHeading>
          <FormCard>
            <LoadFailed what="your hire enquiries" onRetry={() => hire.refetch()} inline />
          </FormCard>
        </View>
      ) : null}

      {incoming.friends.length > 0 ? (
        <View className="gap-2.5">
          <SectionHeading right={<Count of={incoming.friends.length} />}>Connection requests</SectionHeading>
          <FormCard>
            {incoming.friends.map((req, i) => (
              <RequestRow
                key={req.id}
                request={req}
                first={i === 0}
                answering={
                  respond.isPending && respond.variables?.id === req.id
                    ? respond.variables.accept
                      ? 'accept'
                      : 'decline'
                    : null
                }
                onAccept={() => answer(req, true)}
                onDecline={() => answer(req, false)}
                onMore={() => setSafetyFor(req)}
              />
            ))}
          </FormCard>
        </View>
      ) : incoming.loadFailed && !incoming.data ? (
        <View className="gap-2.5">
          <SectionHeading>Connection requests</SectionHeading>
          <FormCard>
            <LoadFailed what="your connection requests" onRetry={() => incoming.refetch()} inline />
          </FormCard>
        </View>
      ) : null}

      {outgoing.friends.length > 0 ? (
        <View className="gap-2.5">
          <SectionHeading right={<Count of={outgoing.friends.length} />}>Sent requests</SectionHeading>
          <FormCard>
            {outgoing.friends.map((row, i) => (
              <View
                key={row.id}
                className={`min-h-[52px] px-4 py-3 flex-row items-center gap-3 ${
                  i === 0 ? '' : 'border-t border-border/40'
                }`}
              >
                <PersonFace url={row.friend_avatar_url} name={row.friend_name} size={40} />
                <View className="flex-1 min-w-0">
                  <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                    {row.friend_name}
                  </Text>
                  <Text className="text-muted-foreground text-meta">Waiting for them</Text>
                </View>
                <Button
                  size="sm"
                  tone="quiet"
                  label="Withdraw"
                  accessibilityLabel={`Withdraw your request to ${row.friend_name}`}
                  disabled={removeFriend.isPending}
                  onPress={() => withdraw(row)}
                />
              </View>
            ))}
          </FormCard>
        </View>
      ) : outgoing.loadFailed && !outgoing.data ? (
        <View className="gap-2.5">
          <SectionHeading>Sent requests</SectionHeading>
          <FormCard>
            <LoadFailed what="the requests you sent" onRetry={() => outgoing.refetch()} inline />
          </FormCard>
        </View>
      ) : null}

      {/* The connections themselves are the list's rows, right under this. */}
      <View className={listed.length > 0 ? 'pb-2.5' : 'gap-2.5'}>
        <SectionHeading right={<Count of={connections.friends.length} />}>Connections</SectionHeading>
        {listed.length > 0 ? null : connections.loading ? (
          <LoadingPeople />
        ) : (
          <FormCard>
            {connections.loadFailed ? (
              <LoadFailed what="your connections" onRetry={() => connections.refetch()} compact />
            ) : (
              <EmptyState
                compact
                icon={UsersIcon}
                title="No connections yet"
                body="Search for someone above, or see who works near you."
                action={{ label: 'Find people nearby', onPress: () => router.push('/discover/nearby') }}
              />
            )}
          </FormCard>
        )}
      </View>
    </View>
  );

  return (
    <View className="flex-1">
      <FlatList
        data={listed}
        keyExtractor={(f) => f.id}
        renderItem={renderConnection}
        initialNumToRender={12}
        windowSize={9}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        ListHeaderComponent={
          <>
            {/* Search, and Nearby beside it: the other way in to people you do
                not know by name yet. Only here, on People — it sat over
                Messages too, unlabelled. */}
            <View className="px-5 pt-4 pb-2 flex-row items-center gap-3">
              <SearchField
                value={search}
                onChangeText={setSearch}
                placeholder="Search people"
                autoCapitalize="none"
                className="flex-1"
              />
              <Button
                tone="quiet"
                icon={MapPinIcon}
                label="Nearby"
                accessibilityLabel="Find people nearby"
                onPress={() => router.push('/discover/nearby')}
              />
            </View>
            {searching ? searchResults : sections}
          </>
        }
      />

      {/* By account id, which a request carries and a legacy free-text row
          does not — those rows get no button. A block deletes the request on
          both sides, and the refreshed list drops it. */}
      <PersonSafetySheet
        visible={!!safetyFor}
        onClose={() => setSafetyFor(null)}
        name={safetyFor?.friend_name ?? ''}
        target={safetyFor?.friend_user_id ? { userId: safetyFor.friend_user_id } : null}
        source="requests"
      />
      {confirm.element}
    </View>
  );
}

/**
 * One request.
 *
 * The name has the row to itself, with Decline and Accept full width under it.
 * Beside the avatar, two buttons and a menu left a 375 pt phone about six
 * characters of name, and none at large text sizes. And the row opens the
 * profile now, so a request is not just an initial and "wants to connect".
 */
const RequestRow = memo(function RequestRow({
  request,
  first,
  answering,
  onAccept,
  onDecline,
  onMore,
}: {
  request: Friend;
  first: boolean;
  answering: 'accept' | 'decline' | null;
  onAccept: () => void;
  onDecline: () => void;
  onMore: () => void;
}) {
  const handle = request.friend_handle ?? null;
  return (
    <View className={`p-4 gap-3 ${first ? '' : 'border-t border-border/40'}`}>
      <View className="flex-row items-center gap-3">
        <Pressable
          onPress={handle ? () => router.push(`/u/${handle}`) : undefined}
          disabled={!handle}
          accessibilityRole={handle ? 'button' : undefined}
          accessibilityLabel={handle ? `${request.friend_name}'s profile` : request.friend_name}
          className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-3 active:opacity-60"
        >
          <PersonFace url={request.friend_avatar_url} name={request.friend_name} size={44} />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
              {request.friend_name}
            </Text>
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {handle ? `@${handle} · wants to connect` : 'Wants to connect'}
            </Text>
          </View>
        </Pressable>
        {/* A request is often all you have of a stranger — no profile if
            theirs is unpublished, no chat until you accept — so the way to
            report or block them is on the request itself. */}
        {request.friend_user_id ? (
          <IconButton
            icon={EllipsisIcon}
            tone="muted"
            label={`More options for ${request.friend_name}`}
            accessibilityHint="Opens report and block options"
            onPress={onMore}
            className="-mr-3"
          />
        ) : null}
      </View>
      <AnswerButtons
        what={`${request.friend_name}'s request`}
        answering={answering}
        onDecline={onDecline}
        onAccept={onAccept}
      />
    </View>
  );
});

/** Someone found by search, with the button their relationship calls for. */
function PersonRow({
  person,
  first,
  connecting,
  onConnect,
  onWithdraw,
  onAccept,
  accepting,
  waiting,
}: {
  person: PersonResult;
  first: boolean;
  connecting: boolean;
  onConnect: () => void;
  onWithdraw: () => void;
  onAccept: () => void;
  /** This person's request is being accepted. */
  accepting: boolean;
  /** Somebody's is: one answer at a time. */
  waiting: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const handle = person.handle ?? null;
  const openDirect = useOpenDirectChat();
  const message = () =>
    openDirect.mutate(person.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => toastError("Couldn't open the chat", err, message),
    });

  return (
    <View
      className={`min-h-[52px] px-4 py-3 flex-row items-center gap-3 ${first ? '' : 'border-t border-border/40'}`}
    >
      {/* The row opens their profile, when they have one: search results were
          a dead end, and a "Connected" one couldn’t even be messaged. */}
      <Pressable
        onPress={handle ? () => router.push(`/u/${handle}`) : undefined}
        disabled={!handle}
        accessibilityRole={handle ? 'button' : undefined}
        accessibilityLabel={handle ? `${person.name}'s profile` : person.name}
        className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-3 active:opacity-60"
      >
        <PersonFace url={person.avatarUrl} name={person.name} size={40} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {person.name}
          </Text>
          {/* The address only comes back when it was what you searched for,
              so most rows show the handle, and an unpublished account shows
              neither. */}
          {person.email || handle ? (
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {person.email || `@${handle}`}
            </Text>
          ) : null}
        </View>
      </Pressable>

      {person.relationship === 'accepted' ? (
        <IconButton
          icon={MessageCircleIcon}
          color={palette.primary}
          label={`Message ${person.name}`}
          busy={openDirect.isPending}
          onPress={message}
          className="-mr-3"
        />
      ) : person.relationship === 'pending_out' ? (
        <Button
          size="sm"
          tone="quiet"
          label="Requested"
          accessibilityLabel={`Requested. Withdraw your request to ${person.name}`}
          onPress={onWithdraw}
        />
      ) : person.relationship === 'pending_in' ? (
        <Button
          size="sm"
          label="Accept"
          accessibilityLabel={`Accept ${person.name}'s request`}
          busy={accepting && 'Accepting…'}
          disabled={waiting}
          onPress={onAccept}
        />
      ) : (
        <Button
          size="sm"
          icon={UserPlusIcon}
          label="Connect"
          accessibilityLabel={`Connect with ${person.name}`}
          busy={connecting && 'Sending…'}
          onPress={onConnect}
        />
      )}
    </View>
  );
}

/**
 * One connection, with whether they are around.
 *
 * Its own component because `usePresence` is a hook keyed on one person: a
 * friend coming online re-renders their row and nothing else.
 */
const FriendRow = memo(function FriendRow({
  friend,
  first,
  onMore,
}: {
  friend: Friend;
  first: boolean;
  /** Given the row's own connection, so one function serves every row. */
  onMore: (friend: Friend) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { online, lastSeenAt } = usePresence(friend.friend_user_id);
  // A friend added by name, with no account behind them yet, can never be
  // online — so they get no dot at all rather than a grey one implying they
  // are simply away.
  const hasAccount = !!friend.friend_user_id;
  const handle = friend.friend_handle ?? null;
  const openDirect = useOpenDirectChat();
  const message = async () => {
    if (!friend.friend_user_id || openDirect.isPending) return;
    try {
      const chat = await openDirect.mutateAsync(friend.friend_user_id);
      router.push(`/chat/${chat.id}`);
    } catch (err) {
      toastError("Couldn't open the chat", err, () => void message());
    }
  };

  return (
    <View
      className={`min-h-[52px] pl-4 pr-0.5 py-2.5 flex-row items-center ${first ? '' : 'border-t border-border/40'}`}
    >
      <Pressable
        onPress={handle ? () => router.push(`/u/${handle}`) : undefined}
        disabled={!handle}
        accessibilityRole={handle ? 'button' : undefined}
        accessibilityLabel={
          handle
            ? `${friend.friend_name}'s profile${hasAccount ? (online ? ', active now' : '') : ''}`
            : friend.friend_name
        }
        className="flex-1 min-w-0 flex-row items-center gap-3 min-h-[44px] active:opacity-60"
      >
        <View>
          <PersonFace url={friend.friend_avatar_url} name={friend.friend_name} size={40} />
          {hasAccount && (
            // Ringed in the card colour so it reads as cut into the avatar
            // rather than stuck on top of it.
            <View
              style={{
                position: 'absolute',
                right: -1,
                bottom: -1,
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: online ? palette.success : palette.mutedForeground,
                borderWidth: 2,
                borderColor: palette.card,
              }}
            />
          )}
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {friend.friend_name}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {/* When they were last around, falling back to the address for
                somebody with no account to be around in. */}
            {hasAccount ? (online ? 'Active now' : lastSeenLabel(lastSeenAt)) : (friend.friend_email ?? '')}
          </Text>
        </View>
      </Pressable>

      {hasAccount && (
        <IconButton
          icon={MessageCircleIcon}
          color={palette.primary}
          label={`Message ${friend.friend_name}`}
          busy={openDirect.isPending}
          onPress={() => void message()}
        />
      )}
      <IconButton
        icon={EllipsisIcon}
        tone="muted"
        label={`More options for ${friend.friend_name}`}
        accessibilityHint="Remove this connection"
        onPress={() => onMore(friend)}
      />
    </View>
  );
});

/** How long a declined enquiry waits, with Undo, before it is sent (board 325). */
const ENQUIRY_UNDO_MS = 5000;

/**
 * Decline that waits a moment with Undo, as declining an applicant already
 * does: one mis-tap turned paid work away for good. Leaving the screen sends a
 * decline still waiting rather than dropping it.
 */
export function useDelayedDecline(send: () => void) {
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        sendRef.current();
      }
    },
    [],
  );
  const start = useCallback(() => {
    setWaiting(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      sendRef.current();
    }, ENQUIRY_UNDO_MS);
  }, []);
  const undo = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setWaiting(false);
  }, []);
  /** After the decline has been answered, or failed. */
  const settle = useCallback(() => setWaiting(false), []);
  return { waiting, start, undo, settle };
}

/** The line a declined enquiry shows while Undo is still possible. */
export function DeclinedUndo({ name, onUndo }: { name: string; onUndo: () => void }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-3 rounded-[14px] bg-background px-3.5"
    >
      <Text className="flex-1 text-foreground text-meta py-3">
        Declined. It leaves your list in a moment.
      </Text>
      <TextButton
        small
        icon={Undo2Icon}
        label="Undo"
        accessibilityLabel={`Undo declining ${name}'s enquiry`}
        onPress={onUndo}
      />
    </View>
  );
}

/**
 * A hire enquiry waiting on you: who, what, when and for how much, with the
 * answer under it. The card opens the full list, where sent and answered
 * ones are too.
 */
function EnquiryCard({ enquiry }: { enquiry: HireEnquiry }) {
  const answer = useAnswerEnquiry();
  const navigation = useNavigation();
  const [acting, setActing] = useState<'accept' | 'decline' | null>(null);

  /*
   * Awaited, not callbacks handed to `mutate`. This card leaves the list the
   * moment it is answered, and React Query drops those callbacks once the card
   * is gone: the chat never opened, and a refusal said nothing at all.
   */
  const respond = async (accept: boolean) => {
    setActing(accept ? 'accept' : 'decline');
    try {
      const result = await answer.mutateAsync({ id: enquiry.id, accept });
      if (accept) tap();
      // Unless they have already gone somewhere else themselves.
      if (accept && result.conversationId && navigation.isFocused()) {
        router.push(`/chat/${result.conversationId}`);
      }
    } catch (err) {
      toastError(
        accept ? "Couldn't accept the enquiry" : "Couldn't decline the enquiry",
        err,
        () => void respond(accept),
      );
    } finally {
      setActing(null);
      if (!accept) declining.settle();
    }
  };
  const declining = useDelayedDecline(() => void respond(false));

  const details = [
    enquiry.roleWanted ? { icon: BriefcaseIcon, text: enquiry.roleWanted } : null,
    enquiry.eventDate ? { icon: CalendarIcon, text: shortDate(enquiry.eventDate) } : null,
    enquiry.budget ? { icon: BanknoteIcon, text: enquiry.budget } : null,
  ].filter(Boolean) as { icon: typeof BriefcaseIcon; text: string }[];

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <Pressable
          onPress={() => router.push('/friends/enquiries')}
          accessibilityRole="button"
          accessibilityLabel={`${enquiry.personName} wants to hire you. ${enquiry.message}`}
          accessibilityHint="Opens all your enquiries"
          className="active:opacity-60"
        >
          <View className="flex-row items-center gap-3">
            <PersonFace url={enquiry.personAvatarUrl} name={enquiry.personName} size={40} />
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {enquiry.personName}
              </Text>
              <Text className="text-muted-foreground text-meta">Wants to hire you</Text>
            </View>
          </View>
          {details.length > 0 && (
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 mt-2.5">
              {details.map(({ icon: Icon, text }) => (
                <View key={text} className="flex-row items-center gap-1">
                  <Icon size={14} className="text-muted-foreground" />
                  <Text className="text-muted-foreground text-meta">{text}</Text>
                </View>
              ))}
            </View>
          )}
          <Text className="text-foreground text-meta mt-2" numberOfLines={3}>
            {enquiry.message}
          </Text>
        </Pressable>
        {declining.waiting ? (
          <DeclinedUndo name={enquiry.personName} onUndo={declining.undo} />
        ) : (
          <AnswerButtons
            what={`${enquiry.personName}'s enquiry`}
            answering={acting}
            onDecline={declining.start}
            onAccept={() => void respond(true)}
          />
        )}
      </View>
    </FormCard>
  );
}
