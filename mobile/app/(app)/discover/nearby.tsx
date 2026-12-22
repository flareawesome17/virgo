import { PressableScale } from '@/components/PressableScale';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Linking,
  Platform,
} from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { RemoteImage } from '@/components/RemoteImage';
import * as Haptics from 'expo-haptics';
import { profileActionMessage } from '@/src/lib/profile-media';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  MapPinIcon,
  MessageCircleIcon,
  UserPlusIcon,
  ShieldCheckIcon,
  EllipsisIcon,
  ChevronRightIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { LocationField } from '@/components/LocationField';
import { canonicalLocation, isKnownLocation } from '@/src/lib/ph-locations';
import { isEventUpcoming } from '@/src/lib/calendar';
import {
  useAuth,
  useFriends,
  useLocationSharing,
  useNearbyPeople,
  useNearbyRoleCounts,
  useOpenDirectChat,
  useScheduleEvents,
  useRespondToFriendRequest,
  useSendFriendRequest,
  useShareLocation,
  useStopSharingLocation,
  useTheme,
} from '@/src/hooks';
import { RolePicker } from '@/components';
import { openFinishSetup } from '@/src/lib/finish-setup';
import type { NearbyPerson, NearbySource } from '@/src/api';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';

cssInterop(MapPinIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MessageCircleIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserPlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ShieldCheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(EllipsisIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** The API caps the radius at 200km. */
const RADII = [5, 25, 50, 100, 200];

/**
 * Where somebody is, said as honestly as the server knows it.
 *
 * A town's centre is the same point for everybody in that town, so "3 km
 * away" from one would be precise-looking and wrong: it says "In Ozamiz City,
 * Misamis Occidental", with a rough distance only once they are clearly
 * somewhere else. The server decides that: it sends 0 for anyone too close to
 * their point to measure, and never a figure finer than both positions allow.
 * Somebody whose town box names no town it knows stands at the province's
 * capital, so inside the province they read as just the province.
 */
function whereLabel(person: NearbyPerson): string {
  if (person.approximate && person.place) {
    return person.distanceKm >= 1
      ? `In ${person.place} · about ${person.distanceKm} km`
      : `In ${person.place}`;
  }
  if (person.distanceKm < 1) return 'under 1 km away';
  return `${person.distanceKm} km away`;
}

/**
 * Collaborators near you.
 *
 * Everyone with an address is here at their city's centre, never their
 * street, unless they hide — and anyone can look, from their own city or one
 * they type. Sharing the device's position is optional and only makes the
 * match closer. Nobody's coordinates cross the wire — the server returns a
 * distance and a place name and nothing more.
 */
export default function NearbyScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [radiusKm, setRadiusKm] = useState(50);
  /** Empty means everyone; otherwise only people who do one of these. */
  const [roleFilter, setRoleFilter] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  /** The person whose More menu is open. */
  const [safetyFor, setSafetyFor] = useState<NearbyPerson | null>(null);

  /**
   * What is in the "Near" box, and what is actually being searched.
   *
   * Two states, because they are not the same thing: the box holds whatever
   * has been typed, and only a value the app has coordinates for becomes a
   * search. Sending every keystroke would mean a request per letter, each one
   * refused by the server for naming a place that does not exist.
   */
  const [placeInput, setPlaceInput] = useState('');
  const searchPlace = isKnownLocation(placeInput)
    ? canonicalLocation(placeInput)
    : '';

  const { profile } = useAuth();
  const {
    sharing,
    place: myPlace,
    updatedAt: myUpdatedAt,
    source,
    precision: myPrecision,
    hidden,
    exactLocation,
    exactLocationStale,
    data: status,
    isLoading: loadingStatus,
    loadFailed: statusFailed,
    refetch: refetchStatus,
  } = useLocationSharing();
  // Never read, rather than read as nowhere: "You're not in Nearby" was the
  // wrong thing to tell somebody whose status simply failed to load.
  const statusUnknown = statusFailed && !status;
  /*
   * What places you. An older API sends no `source`, and there sharing was
   * the only way to be placed at all.
   */
  const placedBy: NearbySource | null =
    source !== undefined ? source : sharing ? (myPlace ? 'place' : 'gps') : null;
  /*
   * A device position stops counting after 30 days, and nothing used to say
   * so: people dropped off Nearby and never knew. Now the city in their
   * address takes over, and the age is shown with a way to refresh it from
   * 25 days on.
   */
  const positionAgeDays =
    exactLocation && myUpdatedAt
      ? Math.floor((Date.now() - new Date(myUpdatedAt).getTime()) / 86_400_000)
      : null;
  const positionExpired =
    exactLocationStale || (positionAgeDays !== null && positionAgeDays >= 30);
  const positionAgeing = positionAgeDays !== null && positionAgeDays >= 25;
  const startSharing = useShareLocation();
  const stopSharing = useStopSharingLocation();

  const {
    people,
    data: result,
    isLoading,
    loadFailed,
    refetch,
  } = useNearbyPeople(radiusKm, roleFilter, searchPlace);
  const { counts } = useNearbyRoleCounts(radiusKm, searchPlace);

  /*
   * Nowhere to measure from: no city in the address, nothing shared, nothing
   * typed. Read from the search itself, which is the thing that failed to
   * have an origin; an older API says it with `sharing: false` instead.
   */
  const nowhere =
    !!result &&
    !searchPlace &&
    (result.origin !== undefined ? result.origin === null : !result.sharing);
  /** An address on the profile whose city the server couldn’t place. */
  const addressUnplaced =
    !!profile?.addressCity && profile.addressPlace === null;

  /** "within 50 km of Cebu City", or just "within 50 km" when it is you. */
  const near = searchPlace ? ` of ${searchPlace}` : '';

  /**
   * Your own upcoming shoots, as one-tap search centres.
   *
   * The question behind this screen is usually "who is free near my job", and
   * the job is already on your calendar with a place on it. Typing that place
   * again is work the app can do.
   *
   * Only events we can actually measure from. A shoot at "Shangri-La Mactan"
   * is a real event with no coordinates, and offering it would produce a chip
   * that answers with an error — the typed field below still handles it.
   */
  const { events } = useScheduleEvents({ limit: 100 });
  const eventShortcuts = useMemo(() => {
    const now = new Date();
    return events
      .filter(
        (e) =>
          e.location &&
          isKnownLocation(e.location) &&
          isEventUpcoming(e.event_date, e.event_time, now),
      )
      .sort((a, b) =>
        `${a.event_date}${a.event_time ?? ''}`.localeCompare(
          `${b.event_date}${b.event_time ?? ''}`,
        ),
      )
      .slice(0, 5);
  }, [events]);

  const sendRequest = useSendFriendRequest();
  const respond = useRespondToFriendRequest();
  const openDirect = useOpenDirectChat();

  // Accepting from here needs the friend row, which the nearby result does not
  // carry — only the account id. The incoming list maps one to the other.
  const { friends: incoming } = useFriends({
    status: 'pending',
    requested_by: 'them',
    limit: 50,
  });

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetch(), refetchStatus()]);
    setRefreshing(false);
  };

  /** "Use my exact location": the device's position, or back to the city. */
  const toggleExact = (next: boolean) => {
    if (next) {
      startSharing.mutate(undefined, {
        onError: (err: any) =>
          Alert.alert(
            "Couldn't use your exact location",
            err?.message || 'Please try again.',
            err?.code === 'LOCATION_BLOCKED'
              ? [
                  { text: 'Not now', style: 'cancel' },
                  { text: 'Open Settings', onPress: () => void Linking.openSettings() },
                ]
              : undefined,
          ),
      });
      return;
    }
    stopSharing.mutate(undefined, {
      // Fixed copy: the server's text is written for the API, not for this
      // screen.
      onError: () =>
        Alert.alert(
          "Couldn't stop using your exact location",
          'Check your connection and try again.',
        ),
    });
  };

  /** One line on how you are placed, and one on what it means. */
  const placement: { title: string; detail: string } = statusUnknown
    ? { title: "Couldn't check how you're shown", detail: 'Check your connection and try again.' }
    : hidden
      ? {
          title: "You're hidden from Nearby",
          detail: 'Nobody sees you here. You can still look around.',
        }
      : placedBy === 'gps'
        ? {
            title: "You're shown at your exact location",
            detail:
              positionAgeDays !== null && positionAgeDays > 0
                ? `From this device, ${positionAgeDays} ${positionAgeDays === 1 ? 'day' : 'days'} ago. Others see a distance, never a place.`
                : 'From this device. Others see a distance, never a place.',
          }
        : placedBy === 'place'
          ? { title: `You're shown in ${myPlace}`, detail: 'The city you picked.' }
          : placedBy === 'address'
            ? {
                title: `You're shown in ${myPlace}`,
                detail:
                  myPrecision === 'province'
                    ? "From your address — never your street. We couldn't find its town, so distances are measured from your province's capital and are rough. Check the spelling in your profile."
                    : 'From the city in your address — never your street.',
              }
            : {
                title: "You're not in Nearby yet",
                detail: addressUnplaced
                  ? "We couldn't place the city in your address. Check its spelling in your profile."
                  : 'Add your city and people near you can find and hire you.',
              };

  const exactDetail = positionExpired
    ? 'Over 30 days old, so your city is used instead.'
    : exactLocation
      ? 'Kept to about a kilometre. Turning it off erases it straight away.'
      : placedBy === 'address' || placedBy === 'place'
        ? `Optional — a closer match than ${myPlace}.`
        : 'Optional — a closer match than a city.';

  /*
   * No alert when a request goes: the row turns to "Requested" once Nearby
   * refreshes, with a tap to say so. The alert named a "network" the app no
   * longer has, and People says Connect where this said Add.
   */
  const addFriend = (person: NearbyPerson) => {
    sendRequest.mutate(
      { userId: person.id },
      {
        onSuccess: () => {
          if (Platform.OS !== 'web') {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          }
        },
        onError: (err) => Alert.alert("Couldn't send the request", profileActionMessage(err, 'connect')),
      },
    );
  };

  // Through the same handler as People: one answer at a time, and a failure
  // that says so. A double tap here sent it twice and a failure said nothing.
  const acceptFrom = (userId: string) => {
    if (respond.isPending) return;
    const match = incoming.find((f) => f.friend_user_id === userId);
    if (!match) return;
    respond.mutate(
      { id: match.id, accept: true },
      {
        onError: (err) =>
          Alert.alert("Couldn't accept the request", profileActionMessage(err, 'accept')),
      },
    );
  };

  const message = (person: NearbyPerson) => {
    openDirect.mutate(person.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => Alert.alert("Couldn't open the chat", profileActionMessage(err, 'message')),
    });
  };

  // Two lists from one query: people you already know, and people you don't —
  // the second is the actual point of the screen.
  const friendsNearby = people.filter((p) => p.relationship === 'accepted');
  const suggested = people.filter((p) => p.relationship !== 'accepted');

  /**
   * What you can do about somebody besides hiring them: connect, accept their
   * request, message them, or see that you asked.
   */
  const relationshipAction = (person: NearbyPerson) =>
    person.relationship === 'accepted'
      ? { label: 'Message', a11y: `Message ${person.name}`, onPress: () => message(person), busy: openDirect.isPending }
      : person.relationship === 'pending_in'
        ? { label: 'Accept request', a11y: `Accept ${person.name}'s request`, onPress: () => acceptFrom(person.id), busy: respond.isPending }
        : person.relationship === 'pending_out'
          ? null
          : { label: 'Connect', a11y: `Connect with ${person.name}`, onPress: () => addFriend(person), busy: sendRequest.isPending };

  /*
   * One row per person (board 297). Hire, filled, on everyone with a published
   * profile — Nearby is the hiring tool, and hiring meant opening the profile,
   * finding Hire there and only then the form. The rest of the row opens the
   * profile. Connect, Accept or Message sits under the name, so the row keeps
   * one filled button. Somebody with no published profile has no form to open
   * and no profile to see, so their row keeps Connect where Hire would be.
   */
  const renderPerson = (person: NearbyPerson, i: number, total: number) => {
    const handle = person.handle ?? null;
    const action = relationshipAction(person);
    return (
      <View
        key={person.id}
        className="px-4 py-3"
        style={
          i < total - 1
            ? { borderBottomWidth: 1, borderBottomColor: palette.muted }
            : undefined
        }
      >
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={handle ? () => router.push(`/u/${handle}`) : undefined}
            disabled={!handle}
            accessibilityRole={handle ? 'button' : undefined}
            accessibilityLabel={`${person.name}. ${whereLabel(person)}${
              (person.roles ?? []).length > 0 ? `. ${(person.roles ?? []).join(', ')}` : ''
            }`}
            accessibilityHint={handle ? 'Opens their profile' : undefined}
            className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-3 active:opacity-60"
          >
            {person.avatarUrl ? (
              <RemoteImage
                source={{ uri: person.avatarUrl }}
                style={{ width: 44, height: 44, borderRadius: 22 }}
              />
            ) : (
              <View
                className="w-11 h-11 rounded-full items-center justify-center"
                style={{ backgroundColor: palette.primary + '18' }}
              >
                <Text style={{ color: palette.primary, fontWeight: '700', fontSize: 16 }}>
                  {person.name.charAt(0).toUpperCase()}
                </Text>
              </View>
            )}

            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {person.name}
              </Text>
              {/* Two lines rather than one: beside the buttons on a narrow phone,
                  "about 4 km" was the part that got cut. */}
              <View className="flex-row items-start gap-1 mt-0.5">
                <MapPinIcon size={11} className="text-muted-foreground mt-0.5" />
                <Text className="text-muted-foreground text-meta flex-1" numberOfLines={2}>
                  {whereLabel(person)}
                </Text>
              </View>
              {/* Defaulted, not assumed present: a response cached before roles
                  existed has no such field, and a missing badge list must not take
                  the whole screen down with it. */}
              {(person.roles ?? []).length > 0 && (
                <View className="flex-row flex-wrap gap-1 mt-1.5">
                  {(person.roles ?? []).map((role) => {
                    // The role you searched for is highlighted, so somebody with
                    // five roles still shows why they are in this list.
                    const matched = roleFilter.includes(role);
                    return (
                      <View
                        key={role}
                        className={`px-1.5 py-0.5 rounded-md ${matched ? 'bg-action' : 'bg-primary/10'}`}
                      >
                        <Text
                          className={`text-eyebrow font-bold ${
                            matched ? 'text-action-foreground' : 'text-primary'
                          }`}
                        >
                          {role}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </Pressable>

          {handle ? (
            <PressableScale
              onPress={() => router.push(`/hire/${handle}`)}
              accessibilityRole="button"
              accessibilityLabel={`Hire ${person.name}`}
              className="h-11 px-[18px] rounded-xl bg-action items-center justify-center"
            >
              <Text className="text-action-foreground text-body font-semibold">Hire</Text>
            </PressableScale>
          ) : person.relationship === 'pending_out' ? (
            <View className="px-3 min-h-[44px] justify-center rounded-xl bg-muted">
              <Text className="text-foreground text-meta font-bold">Requested</Text>
            </View>
          ) : action ? (
            <PressableScale
              onPress={action.onPress}
              disabled={action.busy}
              accessibilityRole="button"
              accessibilityLabel={action.a11y}
              accessibilityState={{ busy: action.busy }}
              className="px-3 min-h-[44px] rounded-xl bg-action flex-row items-center justify-center gap-1.5"
            >
              {person.relationship === 'accepted' ? (
                <MessageCircleIcon size={14} className="text-action-foreground" />
              ) : person.relationship === 'none' ? (
                <UserPlusIcon size={14} className="text-action-foreground" />
              ) : null}
              <Text className="text-action-foreground text-meta font-bold">
                {person.relationship === 'pending_in' ? 'Accept' : action.label}
              </Text>
            </PressableScale>
          ) : null}

          {/* Nearby is where strangers meet, so every row carries the way out. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`More options for ${person.name}`}
            onPress={() => setSafetyFor(person)}
            className="w-11 h-11 -mr-2 items-center justify-center active:opacity-60"
          >
            <EllipsisIcon size={16} className="text-muted-foreground" />
          </Pressable>
        </View>

        {/* With Hire on the row, the rest of what you can do is a line under
            the name: out of the button's way, never gone. */}
        {handle ? (
          <View className="flex-row items-center pl-14 mt-0.5">
            {action ? (
              <Pressable
                onPress={action.onPress}
                disabled={action.busy}
                accessibilityRole="button"
                accessibilityLabel={action.a11y}
                accessibilityState={{ busy: action.busy }}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 8 }}
                className="min-h-[32px] flex-row items-center gap-1 self-start active:opacity-60"
                style={{ opacity: action.busy ? 0.6 : 1 }}
              >
                {person.relationship === 'accepted' ? (
                  <MessageCircleIcon size={13} className="text-primary" />
                ) : person.relationship === 'none' ? (
                  <UserPlusIcon size={13} className="text-primary" />
                ) : null}
                <Text className="text-primary text-meta font-semibold">{action.label}</Text>
              </Pressable>
            ) : (
              <Text className="text-muted-foreground text-meta min-h-[32px] py-1.5">Requested</Text>
            )}
          </View>
        ) : null}
      </View>
    );
  };

  const cardShadow = {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  } as const;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* The place box and its suggestions scroll clear of the keyboard. In a
          plain ScrollView, Android's keyboard covered the suggestions. */}
      <KeyboardFrame>
      <KeyboardScroll
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
        // A tap on a city suggestion picks it. Without this the first tap only
        // closed the keyboard, and the suggestion needed a second.
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.primary}
          />
        }
      >
        <ScreenHeader
          title="Nearby"
          subtitle={
            searchPlace
              ? `Around ${searchPlace}`
              : myPlace && placedBy !== null && placedBy !== 'gps'
                ? `Around ${myPlace}`
                : 'Freelancers and collaborators around you'
          }
        />

        {/* How you are placed. Being shown is the default — everyone with an
            address is here at their city — so this says where, offers the
            device's position for a closer match, and points at the one place
            to hide. */}
        <View className="px-5 mt-4">
          <View className="bg-card rounded-2xl p-4" style={cardShadow}>
            <View className="flex-row items-center gap-3">
              <View
                className="w-10 h-10 rounded-xl items-center justify-center"
                style={{ backgroundColor: sharing ? palette.success + '18' : palette.mutedForeground + '20' }}
              >
                <MapPinIcon size={18} color={sharing ? palette.success : palette.warning} />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="text-foreground text-body font-bold">{placement.title}</Text>
                <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                  {placement.detail}
                </Text>
                {/* A city picked in an older version places them until they
                    say otherwise; this is the way back to the address. */}
                {placedBy === 'place' && status?.addressPlace ? (
                  <Pressable
                    onPress={() => toggleExact(false)}
                    disabled={stopSharing.isPending}
                    accessibilityRole="button"
                    hitSlop={6}
                    className="mt-1.5 self-start active:opacity-60"
                  >
                    <Text className="text-primary text-meta font-bold">
                      Use {status.addressPlace} from my address instead
                    </Text>
                  </Pressable>
                ) : placedBy === null && !statusUnknown && !loadingStatus ? (
                  // No city yet: the same sheet as Finish setting up (board
                  // 312). A city that could not be placed is fixed in Settings.
                  <Pressable
                    onPress={() =>
                      addressUnplaced ? router.push('/settings/profile') : openFinishSetup({ step: 'city' })
                    }
                    accessibilityRole="button"
                    hitSlop={6}
                    className="mt-1.5 self-start active:opacity-60"
                  >
                    <Text className="text-primary text-meta font-bold">
                      {addressUnplaced ? 'Check my city' : 'Add your city'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {loadingStatus ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : statusUnknown ? (
                <Pressable
                  onPress={() => void refetchStatus()}
                  accessibilityRole="button"
                  className="min-h-[44px] px-2 justify-center active:opacity-60"
                >
                  <Text className="text-primary text-meta font-bold">Try again</Text>
                </Pressable>
              ) : null}
            </View>

            {/* Optional, and only ever closer than the city. Not while the
                status is unknown: a switch drawn off would be a guess. */}
            {!statusUnknown && (
              <View
                className="flex-row items-center gap-3 mt-3.5 pt-3.5"
                style={{ borderTopWidth: 1, borderTopColor: palette.muted }}
              >
                <View className="flex-1 min-w-0">
                  <Text className="text-foreground text-body font-semibold">
                    Use my exact location
                  </Text>
                  <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                    {exactDetail}
                  </Text>
                  {exactLocation && (positionAgeing || positionExpired) && (
                    <Pressable
                      onPress={() => toggleExact(true)}
                      disabled={startSharing.isPending}
                      accessibilityRole="button"
                      hitSlop={6}
                      className="mt-1.5 self-start active:opacity-60"
                    >
                      <Text className="text-primary text-meta font-bold">
                        {positionExpired ? 'Update my position' : 'Update it before it expires'}
                      </Text>
                    </Pressable>
                  )}
                </View>
                {startSharing.isPending || stopSharing.isPending || loadingStatus ? (
                  <ActivityIndicator size="small" color={palette.primary} />
                ) : (
                  <AppSwitch
                    value={exactLocation}
                    onValueChange={toggleExact}
                    accessibilityLabel="Use my exact location"
                  />
                )}
              </View>
            )}

            <Pressable
              onPress={() => router.push('/settings/privacy')}
              accessibilityRole="button"
              className="flex-row items-center gap-2 mt-3.5 pt-3.5 active:opacity-60"
              style={{ borderTopWidth: 1, borderTopColor: palette.muted }}
            >
              <ShieldCheckIcon size={13} className="text-muted-foreground" />
              <Text className="text-muted-foreground text-meta flex-1 leading-4">
                Others see your city, or how far away you are — never your
                street.{' '}
                <Text className="text-primary font-bold">
                  {hidden ? 'Show me again in Privacy' : 'Hide me in Privacy'}
                </Text>
              </Text>
              <ChevronRightIcon size={13} className="text-muted-foreground" />
            </Pressable>
          </View>
        </View>

        {/* Where to look from. For everyone: somebody with no city of their
            own can still look around one. */}
        <View className="px-5 mt-5">
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] ml-1">
              Near
            </Text>
            {searchPlace && placedBy !== null ? (
              <Pressable onPress={() => setPlaceInput('')} accessibilityRole="button" hitSlop={12} className="active:opacity-60">
                <Text className="text-primary text-meta font-semibold">
                  Back to my location
                </Text>
              </Pressable>
            ) : null}
          </View>
          {eventShortcuts.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
            >
              {eventShortcuts.map((event) => {
                // Compared canonically: the chip is on when the search is
                // measuring from this event's place, however it got there.
                const place = canonicalLocation(event.location ?? '');
                const on = searchPlace === place;
                return (
                  <Pressable
                    key={event.id}
                    onPress={() => setPlaceInput(place)}
                    accessibilityRole="button"
                    accessibilityLabel={`Near ${event.title}, ${place}`}
                    accessibilityState={{ selected: on }}
                    className={`min-h-[44px] px-3 py-1.5 rounded-2xl justify-center active:opacity-60 ${
                      on ? 'bg-action' : 'bg-card border border-border'
                    }`}
                  >
                    <Text
                      numberOfLines={1}
                      className={`text-meta font-bold ${on ? 'text-action-foreground' : 'text-foreground'}`}
                    >
                      {event.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className={`text-meta leading-4 ${on ? 'text-action-foreground/80' : 'text-muted-foreground'}`}
                    >
                      {place}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          <LocationField
            value={placeInput}
            onChange={setPlaceInput}
            placeholder={myPlace ?? (placedBy === 'gps' ? 'Where you are' : 'Cebu City')}
          />
          <Text className="text-muted-foreground text-meta mt-2 ml-1 leading-4">
            {searchPlace
              ? `Measuring from ${searchPlace}. This does not move you.`
              : placedBy === 'gps'
                ? 'Searching from where you are. Type a city to look somewhere else.'
                : placedBy !== null && myPlace
                  ? `Searching from ${myPlace}. Type a city to look somewhere else.`
                  : 'Type a city to look around it.'}
          </Text>
        </View>

        {/* Radius. Only once there is somewhere to measure from, like the
            roles: until then there is nothing for it to narrow. */}
        {!nowhere && (
        <View className="px-5 mt-5">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Within
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {RADII.map((r) => {
              const on = r === radiusKm;
              return (
                <Pressable
                  key={r}
                  onPress={() => setRadiusKm(r)}
                  accessibilityRole="button"
                  accessibilityLabel={`Within ${r} km`}
                  accessibilityState={{ selected: on }}
                  // 44 pt to look at and to touch (board 297): they were 34.
                  className={`h-11 px-4 rounded-full items-center justify-center active:opacity-60 ${
                    on ? 'bg-action' : 'bg-card border border-border'
                  }`}
                >
                  <Text
                    className={`text-body font-semibold ${on ? 'text-action-foreground' : 'text-foreground'}`}
                  >
                    {r} km
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        )}

        {/* Role filter — the point of the screen: "an SDE photo editor within
            30km", not "whoever happens to be around". */}
        {!nowhere && (
          <View className="px-5 mt-5">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] ml-1">
                Looking for
              </Text>
              {roleFilter.length > 0 && (
                <Pressable
                  onPress={() => setRoleFilter([])}
                  accessibilityRole="button"
                  accessibilityLabel="Clear the roles"
                  hitSlop={12}
                  className="active:opacity-60"
                >
                  <Text className="text-primary text-meta font-semibold">Clear</Text>
                </Pressable>
              )}
            </View>
            <RolePicker
              selected={roleFilter}
              onChange={setRoleFilter}
              counts={counts}
            />
            <Text className="text-muted-foreground text-meta mt-2 ml-1 leading-4">
              {roleFilter.length === 0
                ? `Everyone within ${radiusKm} km${near}. Pick a role to narrow it down — the number is how many are in range.`
                : `Anyone who does ${roleFilter.join(' or ')}.`}
            </Text>
          </View>
        )}

        {/* Results */}
        {nowhere ? (
          <EmptyState
            icon={MapPinIcon}
            title={
              addressUnplaced
                ? "We couldn't place your city"
                : "Add your city to see who's near you"
            }
            body={
              addressUnplaced
                ? 'Nearby measures from the city in your address. Check its spelling, and the province, in your profile.'
                : 'Nearby measures from the city in your address — never your street. Or type a city above to look around it.'
            }
            action={{
              label: addressUnplaced ? 'Check my city' : 'Add your city',
              onPress: () =>
                addressUnplaced ? router.push('/settings/profile') : openFinishSetup({ step: 'city' }),
            }}
          />
        ) : isLoading ? (
          <View className="pt-14 items-center">
            <ActivityIndicator size="small" color={palette.primary} />
          </View>
        ) : loadFailed ? (
          <View className="pt-14">
            <LoadFailed what="who is nearby" onRetry={() => refetch()} compact />
          </View>
        ) : people.length === 0 ? (
          <View className="px-10 pt-14 items-center">
            <Text className="text-foreground text-control font-bold text-center">
              {roleFilter.length > 0
                ? `No ${roleFilter.join(' or ')} within ${radiusKm} km${near}`
                : `Nobody within ${radiusKm} km${near}`}
            </Text>
            <Text className="text-muted-foreground text-meta text-center mt-2 leading-5">
              {roleFilter.length > 0
                ? 'Try a wider radius, a different role, or another city.'
                : 'Try a wider radius or another city.'}
            </Text>
            {roleFilter.length > 0 && (
              <Pressable
                onPress={() => setRoleFilter([])}
                accessibilityRole="button"
                className="mt-4 bg-card rounded-xl px-5 py-2.5 active:scale-[0.97]"
                style={cardShadow}
              >
                <Text className="text-foreground text-body font-semibold">
                  Clear the filter
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          <>
            {suggested.length > 0 && (
              <View className="px-5 mt-6">
                <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
                  Suggested collaborators
                </Text>
                <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
                  {suggested.map((p, i) => renderPerson(p, i, suggested.length))}
                </View>
              </View>
            )}

            {friendsNearby.length > 0 && (
              <View className="px-5 mt-6">
                <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
                  Connections nearby
                </Text>
                <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
                  {friendsNearby.map((p, i) => renderPerson(p, i, friendsNearby.length))}
                </View>
              </View>
            )}
          </>
        )}
      </KeyboardScroll>
      </KeyboardFrame>

      {/* One menu for every row. A block refreshes the discover queries, and
          the server leaves the person out of the next answer. */}
      <PersonSafetySheet
        visible={!!safetyFor}
        onClose={() => setSafetyFor(null)}
        name={safetyFor?.name ?? ''}
        target={safetyFor ? { userId: safetyFor.id } : null}
        source="nearby"
      />
    </SafeAreaView>
  );
}
