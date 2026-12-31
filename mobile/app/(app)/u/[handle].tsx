import { View, Text, ScrollView, Share, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ApiError,
  friendsApi,
  profileBanner,
  profileUrl,
  queryKeys,
  type ProfileView,
  type PublicProfile,
  type ViewerConnection,
} from '@/src/api';
import {
  useDeleteFriend,
  useOpenDirectChat,
  useProfileSettings,
  usePublicProfile,
  useRespondToFriendRequest,
  useSendFriendRequest,
} from '@/src/hooks';
import {
  BriefcaseIcon, Building2Icon, CalendarIcon,
  CheckIcon, ClockIcon, EllipsisIcon, GlobeIcon, MapPinIcon, MessageCircleIcon,
  Share2Icon, UserPlusIcon, UserSearchIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { PersonSafetySheet, removeConnectionQuestion } from '@/components/PersonSafetySheet';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { DeclinedUndo, useDecline } from '@/components/connect/Declining';
import { Button, IconButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import {
  ProfileAvatar,
  ProfileCover,
  ProfileDetails,
  ProfileStatsLine,
  openWebsite,
  profileFailure,
  type ProfileDetailRow,
} from '@/components/ProfileParts';
import { ProfileWorkTaste } from '@/components/ProfileWorkTaste';
import { usePageBottom } from '@/src/lib/layout';
import { SITE, profileActionMessage } from '@/src/lib/profile-media';
import { toast } from '@/src/lib/toast';

// The icons drawn by class here, and those handed to ProfileDetails, which
// draws them so. One left out renders without its colour.
for (const Icon of [Building2Icon, CalendarIcon, CheckIcon, GlobeIcon, MapPinIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Somebody's profile, on the phone.
 *
 * The same content virgo.ph/@handle serves a stranger, rendered natively. A
 * signed-in person who taps a name should not be handed off to a browser —
 * that is the moment they are deciding whether to trust somebody with a
 * booking, and leaving the app is the worst thing to do to that decision.
 */
export default function ProfileScreen() {
  const pageBottom = usePageBottom();
  const { width } = useWindowDimensions();
  const { handle } = useLocalSearchParams<{ handle: string }>();

  const q = usePublicProfile(handle);
  // Only for an API that sends no viewer block: Settings > View profile used
  // to open your own page here, where "Hire <you>" leads to a screen that
  // refuses it.
  const { settings: own } = useProfileSettings();
  const [safetyOpen, setSafetyOpen] = useState(false);
  const confirm = useConfirm();
  const removeFriend = useDeleteFriend();
  const queryClient = useQueryClient();

  const person = q.profile;
  // Not found goes ahead of any cached copy: a block or an unpublish has to
  // take the page away, not leave the one from before it on screen.
  if (q.notFound || !person) {
    return (
      <DetailFallback
        title={handle ? `@${handle}` : 'Profile'}
        what="this profile"
        gone="This profile is private, or the handle has changed."
        icon={UserSearchIcon}
        error={q.error}
        failed={q.loadFailed}
        onRetry={() => void q.refetch()}
      />
    );
  }

  const isSelf =
    person.viewer?.isSelf ??
    (!!own?.handle && own.handle.toLowerCase() === person.handle.toLowerCase());
  const first = person.displayName.split(' ')[0];
  // The list's roles first, then the ones in their own words.
  const shownRoles = [...person.roles, ...(person.customRoles ?? [])];

  const rows: ProfileDetailRow[] = [];
  if (person.location) rows.push({ icon: MapPinIcon, text: person.location });
  if (person.studioName) rows.push({ icon: Building2Icon, text: person.studioName });
  if (person.website) {
    const site = person.website;
    rows.push({
      icon: GlobeIcon,
      text: site.replace(/^https?:\/\//i, ''),
      tone: 'link',
      onPress: () => openWebsite(site),
    });
  }
  rows.push({ icon: CalendarIcon, text: `On Virgo since ${person.memberSince}` });

  // One button from where you stand with them (Connect, or Requested) leaves
  // room for Hire beside it. Two already fill the row, so Hire goes under.
  const connection = person.viewer?.connection;
  const friendId = person.viewer?.friendId;
  const askRemove = () => {
    if (!friendId || !handle) return;
    confirm.ask(
      removeConnectionQuestion(
        person.displayName,
        () => removeFriend.mutateAsync(friendId),
        () => writeViewer(queryClient, handle, { connection: 'none', friendId: null }),
      ),
    );
  };
  const oneConnectButton = connection === 'none' || connection === 'pending_out';
  const showHire = !isSelf && (person.availableForBookings || !person.viewer);
  const sideBySide = !!person.viewer && oneConnectButton && showHire;
  const hire = showHire && (
    <Button
      tone={person.viewer ? 'quiet' : 'main'}
      // In half a row the icon's room goes to the name: "Hire Christopher".
      icon={sideBySide ? undefined : BriefcaseIcon}
      label={`Hire ${first}`}
      onPress={() => router.push(`/hire/${person.handle}`)}
      className={sideBySide ? 'flex-1' : ''}
    />
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title={`@${person.handle}`}
        right={
          <>
            <IconButton
              icon={Share2Icon}
              label="Share profile"
              onPress={() =>
                Share.share({
                  message: `${person.displayName} on Virgo — ${profileUrl(person.handle, SITE)}`,
                })
              }
            />
            {!isSelf && (
              <IconButton icon={EllipsisIcon} label="More options" onPress={() => setSafetyOpen(true)} />
            )}
          </>
        }
      />

      <ScrollView contentContainerStyle={{ paddingBottom: pageBottom }}>
        <ProfileCover banner={profileBanner(person)} width={width} />

        <View className="px-5">
          <View className="flex-row items-end justify-between" style={{ marginTop: -44 }}>
            <ProfileAvatar url={person.avatarUrl} name={person.displayName} size={88} />
            {/* Up here, beside the photo: it is what somebody deciding
                whether to hire wants to know first, and it was the fourth
                row of a list under the bio. */}
            {person.availableForBookings && (
              <View className="flex-row items-center gap-1.5 rounded-full bg-success/10 px-3 py-1.5 mb-1">
                <View className="w-[7px] h-[7px] rounded-full bg-success" />
                <Text className="text-success text-meta font-semibold">
                  Available for bookings
                </Text>
              </View>
            )}
          </View>

          <Text
            accessibilityRole="header"
            className="text-foreground text-display font-bold tracking-tight mt-3"
            numberOfLines={2}
          >
            {person.displayName}
          </Text>
          {person.title ? (
            <Text className="text-muted-foreground text-body">{person.title}</Text>
          ) : null}

          <ProfileStatsLine
            stats={person.stats}
            mutual={isSelf ? 0 : person.mutualConnections}
            className="mt-2.5"
          />

          <View className={`mt-4 gap-3 ${sideBySide ? 'flex-row' : ''}`}>
            {isSelf ? (
              <Button tone="quiet" label="Edit profile" onPress={() => router.push('/settings/profile')} />
            ) : (
              <>
                {/* Hire is the main button only when it is the only one: the
                    API sent no viewer block (one from before it). Beside
                    Connect it is the quiet one, on the left; under two
                    buttons it has a line of its own. */}
                {sideBySide && hire}
                {/* Where you stand with them is the main one: connecting, or
                    messaging once connected, is what most visits are for.
                    Hire was the main button on every profile, whether or not
                    the person was taking bookings.

                    Only when the API said where the viewer stands: guessing
                    would offer Connect to somebody already connected. */}
                {person.viewer && handle && (
                  <View className={sideBySide ? 'flex-1' : ''}>
                    <ConnectionActions
                      person={person}
                      cacheHandle={handle}
                      connection={person.viewer.connection}
                      friendId={person.viewer.friendId}
                      first={first}
                      onStale={() => q.refetch()}
                    />
                  </View>
                )}
                {!sideBySide && hire}
              </>
            )}
          </View>

          {/* The pitch, at reading size and full contrast: it was 13pt grey. */}
          {person.bio ? (
            <Text className="text-foreground text-body mt-5">{person.bio}</Text>
          ) : null}

          {/* Plain chips: terracotta is kept for what can be pressed. */}
          {shownRoles.length > 0 && (
            <View className="flex-row flex-wrap gap-2 mt-3">
              {shownRoles.map((role) => (
                <View key={role} className="rounded-full px-3 py-1.5 bg-muted">
                  <Text className="text-secondary-foreground text-meta font-semibold">
                    {role}
                  </Text>
                </View>
              ))}
            </View>
          )}

          <View className="mt-4">
            <ProfileDetails rows={rows} plain />
          </View>
        </View>

        <ProfileWorkTaste handle={person.handle} isSelf={isSelf} firstName={first} />

      </ScrollView>

      {/* By handle: the profile never carries the account id. Blocking goes
          back, because across a block this profile no longer exists. */}
      {!isSelf && (
        <PersonSafetySheet
          visible={safetyOpen}
          onClose={() => setSafetyOpen(false)}
          name={person.displayName}
          target={{ handle: person.handle }}
          source="profile"
          onBlocked={() => goBackOr()}
          onRemove={connection === 'accepted' && friendId ? askRemove : undefined}
        />
      )}
      {confirm.element}
    </SafeAreaView>
  );
}

/**
 * Where you stand with them, written to the raw cached profile; the screen
 * reads it back through withProfileDefaults like any other copy.
 */
const writeViewer = (
  queryClient: QueryClient,
  cacheHandle: string,
  next: { connection: ViewerConnection; friendId: string | null },
) =>
  queryClient.setQueryData<PublicProfile>(queryKeys.publicProfiles.detail(cacheHandle), (raw) =>
    raw ? { ...raw, viewer: { isSelf: false, ...raw.viewer, ...next } } : raw,
  );

/**
 * Something on a profile that did not go through, with the same tap again when
 * that could help: not once the server has said no.
 */
function sayFailure(
  title: string,
  err: unknown,
  action: 'connect' | 'accept' | 'decline' | 'message',
  retry?: () => void,
) {
  const refused = err instanceof ApiError && err.status >= 400 && err.status < 500;
  toast({
    text: profileFailure(title, err, action),
    icon: 'failed',
    action: retry && !refused ? { label: 'Try again', onPress: retry } : undefined,
  });
}

/**
 * Connect, and what it becomes: Requested (tap to withdraw), Decline
 * or Accept for a request they sent you, and Message once connected.
 *
 * A declined request keeps reading as Requested — the server reports it that
 * way on purpose, so nobody learns they were turned down by watching a button
 * change back. Removing a connection is in the ⋯ menu, as it is on People.
 *
 * Message only once connected: chat needs a connection, and a button that
 * answers "you can only chat with people you're connected with" is a dead end.
 */
function ConnectionActions({
  person,
  cacheHandle,
  connection,
  friendId,
  first,
  onStale,
}: {
  person: ProfileView;
  /** The handle the query is cached under, exactly as the route gave it. */
  cacheHandle: string;
  connection: ViewerConnection;
  friendId: string | null;
  first: string;
  onStale: () => void;
}) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const send = useSendFriendRequest();
  const respond = useRespondToFriendRequest();
  const remove = useDeleteFriend();
  const openDirect = useOpenDirectChat();
  const [opening, setOpening] = useState(false);

  const stand = (next: { connection: ViewerConnection; friendId: string | null }) =>
    writeViewer(queryClient, cacheHandle, next);

  const connect = () =>
    send.mutate(
      { handle: person.handle },
      {
        onSuccess: (res) => stand({ connection: 'pending_out', friendId: res.friend.id }),
        onError: (err) => {
          // A 400 means it changed elsewhere — already connected, or already
          // asked — so the page is simply out of date. Refreshing it says so
          // better than an error would.
          if (err instanceof ApiError && err.status === 400) {
            onStale();
            return;
          }
          if (err instanceof ApiError && err.status === 404) onStale();
          sayFailure("Couldn't send the request", err, 'connect', connect);
        },
      },
    );

  // Awaited, not callbacks handed to `mutate`: a Decline goes five seconds
  // later, and this page may have been left by then.
  const answer = async (accept: boolean) => {
    if (!friendId) return;
    try {
      await respond.mutateAsync({ id: friendId, accept });
      stand(accept ? { connection: 'accepted', friendId } : { connection: 'none', friendId: null });
    } catch (err) {
      onStale();
      sayFailure(
        accept ? "Couldn't accept the request" : "Couldn't decline the request",
        err,
        accept ? 'accept' : 'decline',
        () => void answer(accept),
      );
    }
  };
  // By the request's own id, as on People: declined there, it reads so here.
  const declining = useDecline(`friend:${friendId ?? person.handle}`, () => answer(false));

  // "Requested" couldn’t be tapped, so taking a request back meant finding
  // it on another screen.
  const withdraw = () => {
    if (!friendId) return;
    confirm.ask({
      title: 'Withdraw your request?',
      message: `${person.displayName} will no longer see it.`,
      cancelLabel: 'Keep it',
      confirmLabel: 'Withdraw',
      busyLabel: 'Withdrawing…',
      onConfirm: async () => {
        try {
          await remove.mutateAsync(friendId);
        } catch (err) {
          onStale();
          throw err;
        }
      },
      explain: (err) => profileActionMessage(err, 'withdraw'),
      onDone: () => stand({ connection: 'none', friendId: null }),
    });
  };

  // The profile carries no account id, by design. The viewer's own friends
  // row does, and they are entitled to it — so the chat is opened from that.
  const message = async () => {
    if (!friendId || opening) return;
    setOpening(true);
    try {
      const row = await queryClient.fetchQuery({
        queryKey: queryKeys.friends.detail(friendId),
        queryFn: () => friendsApi.get(friendId),
      });
      if (!row.friend_user_id) throw new Error('This connection has no account to message.');
      const chat = await openDirect.mutateAsync(row.friend_user_id);
      router.push(`/chat/${chat.id}`);
    } catch (err) {
      // Most likely the connection went (removed, or a block) while this page
      // sat open. Refetching turns the button back into Connect, or the page
      // into not-found, instead of offering the same failing Message again.
      onStale();
      sayFailure("Couldn't open the chat", err, 'message');
    } finally {
      setOpening(false);
    }
  };

  const accepting = respond.isPending && !!respond.variables?.accept;

  return (
    <>
      {connection === 'none' ? (
        <Button
          icon={UserPlusIcon}
          label="Connect"
          accessibilityLabel={`Connect with ${first}`}
          busy={send.isPending && 'Connecting…'}
          onPress={connect}
        />
      ) : connection === 'pending_out' ? (
        <Button
          tone="quiet"
          icon={ClockIcon}
          label="Requested"
          accessibilityHint="Withdraws your request"
          busy={remove.isPending && 'Withdrawing…'}
          disabled={!friendId}
          onPress={withdraw}
        />
      ) : connection === 'pending_in' && declining.state ? (
        <DeclinedUndo
          what={`${first}'s connection request`}
          line={`Declined. ${first} isn’t told.`}
          state={declining.state}
          onUndo={declining.undo}
        />
      ) : connection === 'pending_in' ? (
        // Accept had no Decline beside it, so the only way to say no was to
        // find the request on People.
        <AnswerButtons
          what={`${first}'s connection request`}
          answering={accepting ? 'accept' : null}
          disabled={!friendId}
          onDecline={declining.start}
          onAccept={() => void answer(true)}
        />
      ) : (
        <View className="flex-row gap-3">
          <Button
            icon={MessageCircleIcon}
            label="Message"
            accessibilityLabel={`Message ${first}`}
            busy={opening && 'Opening…'}
            disabled={!friendId}
            onPress={() => void message()}
            className="flex-1"
          />
          {/* Not a button: it says where you stand. */}
          <View
            className="min-h-[44px] px-4 rounded-[14px] bg-success/10 flex-row items-center justify-center gap-2"
            accessible
            accessibilityLabel={`Connected with ${first}`}
          >
            <CheckIcon size={17} className="text-success" />
            <Text className="text-success text-body font-semibold">Connected</Text>
          </View>
        </View>
      )}
      {confirm.element}
    </>
  );
}
