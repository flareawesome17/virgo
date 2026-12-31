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
import { useMemo, useState, type ReactNode } from 'react';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import {
  MapPinIcon,
  MessageCircleIcon,
  UserPlusIcon,
  ShieldCheckIcon,
  EllipsisIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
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
import type { NearbyPerson, NearbySource } from '@/src/api';
import { RolePicker } from '@/components';
import { AppSwitch } from '@/components/AppSwitch';
import { Button, IconButton, TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FilterChip } from '@/components/FilterChip';
import { FormCard, FormLabel } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { LocationField } from '@/components/LocationField';
import { PersonFace } from '@/components/PersonFace';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { isEventUpcoming } from '@/src/lib/calendar';
import { openFinishSetup } from '@/src/lib/finish-setup';
import { INK_ROOM } from '@/src/lib/ink-room';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { canonicalLocation, isKnownLocation } from '@/src/lib/ph-locations';
import { errorLine } from '@/src/lib/say-error';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

cssInterop(MapPinIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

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
      ? `In ${person.place} · about ${person.distanceKm}\u00A0km`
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
  const pageBottom = usePageBottom();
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
  const { friends: incoming, refetch: refetchIncoming } = useFriends({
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
        onError: (err) => {
          // Refused for good: the phone won't ask again, so the way on is Settings.
          if ((err as { code?: string }).code === 'LOCATION_BLOCKED') {
            Alert.alert("Couldn't use your exact location", errorLine(err), [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open Settings', onPress: () => void Linking.openSettings() },
            ]);
            return;
          }
          toastError("Couldn't use your exact location", err, () => toggleExact(true));
        },
      });
      return;
    }
    stopSharing.mutate(undefined, {
      onError: (err) =>
        toastError("Couldn't stop using your exact location", err, () => toggleExact(false)),
    });
  };

  /** No city, or one that could not be placed: the sheet that asks for it, or Settings, where it is spelt. */
  const fixCity = () =>
    addressUnplaced ? router.push('/settings/profile') : openFinishSetup({ step: 'city' });

  /** One line on how you are placed, and one on what it means. */
  const placement: { title: string; detail: string } = statusUnknown
    ? { title: "Couldn't check how you're shown", detail: 'Check your connection and try again.' }
    : loadingStatus && !status
      ? { title: "Checking how you're shown", detail: 'Others see your city or how far away you are.' }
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
        onError: (err) => toastError("Couldn't send the request", err, () => addFriend(person)),
      },
    );
  };

  // Through the same handler as People: one answer at a time, and a failure
  // that says so. A double tap here sent it twice and a failure said nothing.
  const acceptFrom = (userId: string) => {
    if (respond.isPending) return;
    const match = incoming.find((f) => f.friend_user_id === userId);
    if (!match) {
      // The answer has to name a request, and theirs is not in the list yet.
      toast({ text: 'Couldn’t open the request. Try again.', icon: 'failed' });
      void refetchIncoming();
      return;
    }
    respond.mutate(
      { id: match.id, accept: true },
      {
        onError: (err) => toastError("Couldn't accept the request", err, () => acceptFrom(userId)),
      },
    );
  };

  const message = (person: NearbyPerson) => {
    openDirect.mutate(person.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => toastError("Couldn't open the chat", err, () => message(person)),
    });
  };

  // Two lists from one query: people you already know, and people you don't —
  // the second is the actual point of the screen.
  const friendsNearby = people.filter((p) => p.relationship === 'accepted');
  const suggested = people.filter((p) => p.relationship !== 'accepted');

  /**
   * What you can do about somebody besides hiring them: connect, accept their
   * request, message them, or see that you asked. `busy` is theirs, on its
   * way; `waiting` is somebody's, and one goes at a time.
   */
  const relationshipAction = (person: NearbyPerson) =>
    person.relationship === 'accepted'
      ? {
          label: 'Message',
          icon: MessageCircleIcon,
          a11y: `Message ${person.name}`,
          onPress: () => message(person),
          busy: openDirect.isPending && openDirect.variables === person.id && 'Opening…',
          waiting: openDirect.isPending,
        }
      : person.relationship === 'pending_in'
        ? {
            label: 'Accept request',
            icon: undefined,
            a11y: `Accept ${person.name}'s request`,
            onPress: () => acceptFrom(person.id),
            // The one being answered has left the list of requests.
            busy: respond.isPending && !incoming.some((f) => f.friend_user_id === person.id) && 'Accepting…',
            waiting: respond.isPending,
          }
        : person.relationship === 'pending_out'
          ? null
          : {
              label: 'Connect',
              icon: UserPlusIcon,
              a11y: `Connect with ${person.name}`,
              onPress: () => addFriend(person),
              busy:
                sendRequest.isPending &&
                !!sendRequest.variables &&
                'userId' in sendRequest.variables &&
                sendRequest.variables.userId === person.id &&
                'Sending…',
              waiting: sendRequest.isPending,
            };

  /*
   * One row per person (board 297). Hire, filled, on everyone with a published
   * profile — Nearby is the hiring tool, and hiring meant opening the profile,
   * finding Hire there and only then the form. The rest of the row opens the
   * profile. Connect, Accept or Message sits under the name, so the row keeps
   * one filled button. Somebody with no published profile has no form to open
   * and no profile to see, so their row keeps Connect where Hire would be.
   */
  const renderPerson = (person: NearbyPerson, i: number) => {
    const handle = person.handle ?? null;
    const action = relationshipAction(person);
    // Defaulted, not assumed present: a response cached before roles existed
    // has no such field, and a missing badge list must not take the whole
    // screen down with it.
    const roles = person.roles ?? [];
    return (
      <View key={person.id} className={`px-4 py-3 ${i === 0 ? '' : 'border-t border-border/40'}`}>
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={handle ? () => router.push(`/u/${handle}`) : undefined}
            disabled={!handle}
            accessibilityRole={handle ? 'button' : undefined}
            accessibilityLabel={`${person.name}. ${whereLabel(person)}${
              roles.length > 0 ? `. ${roles.join(', ')}` : ''
            }`}
            accessibilityHint={handle ? 'Opens their profile' : undefined}
            className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-3 active:opacity-60"
          >
            <PersonFace name={person.name} url={person.avatarUrl} size={44} />

            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
                {person.name}
              </Text>
              {/* Two lines rather than one: beside the buttons on a narrow phone,
                  "about 4 km" was the part that got cut. */}
              <View className="flex-row items-start gap-1">
                <MapPinIcon size={14} className="text-muted-foreground mt-0.5" />
                <Text className="text-muted-foreground text-meta flex-1">
                  {whereLabel(person)}
                </Text>
              </View>
              {roles.length > 0 && (
                <View className="flex-row flex-wrap gap-1 mt-1.5">
                  {roles.map((role) => {
                    // The role you searched for is dark, as its filter is, so
                    // somebody with five roles still shows why they are here.
                    const matched = roleFilter.includes(role);
                    return (
                      <View
                        key={role}
                        className={`px-2 py-0.5 rounded-full ${matched ? 'bg-foreground' : 'bg-muted'}`}
                      >
                        <Text
                          className={`text-eyebrow font-semibold ${
                            matched ? 'text-background' : 'text-secondary-foreground'
                          }`}
                        >
                          {role}
                          {INK_ROOM}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </Pressable>

          <View className="flex-row items-center">
            {handle ? (
              <Button
                label="Hire"
                accessibilityLabel={`Hire ${person.name}`}
                onPress={() => router.push(`/hire/${handle}`)}
              />
            ) : action ? (
              <Button
                label={person.relationship === 'pending_in' ? 'Accept' : action.label}
                accessibilityLabel={action.a11y}
                busy={action.busy}
                disabled={action.waiting}
                onPress={action.onPress}
              />
            ) : (
              // Words, not a grey button: there is nothing here to press.
              <Text className="text-muted-foreground text-meta">Requested</Text>
            )}

            {/* Nearby is where strangers meet, so every row carries the way out. */}
            <IconButton
              icon={EllipsisIcon}
              tone="muted"
              label={`More options for ${person.name}`}
              accessibilityHint="Opens report and block options"
              onPress={() => setSafetyFor(person)}
              className="-mr-3"
            />
          </View>
        </View>

        {/* With Hire on the row, the rest of what you can do is a line under
            the name: out of the button's way, never gone. */}
        {handle ? (
          <View className="flex-row items-center gap-3 -mb-2">
            {/* The face's room, so the words start where the name does. */}
            <View className="w-[44px]" />
            {action ? (
              <TextButton
                small
                icon={action.icon}
                label={action.label}
                accessibilityLabel={action.a11y}
                busy={action.busy}
                disabled={action.waiting && !action.busy}
                onPress={action.onPress}
              />
            ) : (
              <View className="min-h-[44px] justify-center">
                <Text className="text-muted-foreground text-meta">Requested</Text>
              </View>
            )}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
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
      {/* The place box and its suggestions scroll clear of the keyboard. In a
          plain ScrollView, Android's keyboard covered the suggestions. */}
      <KeyboardFrame>
      <KeyboardScroll
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: CARD_GAP,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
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
        {/* How you are placed. Being shown is the default — everyone with an
            address is here at their city — so this says where, offers the
            device's position for a closer match, and points at the one place
            to hide. */}
        <FormCard>
          <PlacementRow
            first
            lead={<MapPinIcon size={20} color={sharing ? palette.success : loadingStatus && !status ? palette.mutedForeground : palette.warning} />}
            title={placement.title}
            note={placement.detail}
            link={
              // A city picked in an older version places them until they
              // say otherwise; this is the way back to the address.
              placedBy === 'place' && status?.addressPlace ? (
                <TextButton
                  small
                  label={`Use ${status.addressPlace} from my address instead`}
                  disabled={stopSharing.isPending}
                  onPress={() => toggleExact(false)}
                />
              ) : placedBy === null && !statusUnknown && !loadingStatus ? (
                // No city yet: the same sheet as Finish setting up (board
                // 312). A city that could not be placed is fixed in Settings.
                <TextButton small label={addressUnplaced ? 'Check my city' : 'Add your city'} onPress={fixCity} />
              ) : null
            }
            trailing={
              loadingStatus ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : statusUnknown ? (
                <TextButton small label="Try again" onPress={() => void refetchStatus()} />
              ) : null
            }
          />

          {/* Optional, and only ever closer than the city. Not while the
              status is unknown: a switch drawn off would be a guess. */}
          {!statusUnknown && (
            <PlacementRow
              title="Use my exact location"
              note={exactDetail}
              link={
                exactLocation && (positionAgeing || positionExpired) ? (
                  <TextButton
                    small
                    label={positionExpired ? 'Update my position' : 'Update it before it expires'}
                    disabled={startSharing.isPending}
                    onPress={() => toggleExact(true)}
                  />
                ) : null
              }
              trailing={
                startSharing.isPending || stopSharing.isPending || loadingStatus ? (
                  <ActivityIndicator size="small" color={palette.primary} />
                ) : (
                  <AppSwitch
                    value={exactLocation}
                    onValueChange={toggleExact}
                    accessibilityLabel="Use my exact location"
                  />
                )
              }
            />
          )}

          <ListRow
            icon={ShieldCheckIcon}
            title={hidden ? 'Show me again in Privacy' : 'Hide me in Privacy'}
            note="Others see your city, or how far away you are — never your street."
            onPress={() => router.push('/settings/privacy')}
          />
        </FormCard>

        {/* Where to look from. For everyone: somebody with no city of their
            own can still look around one. */}
        <View className="gap-2">
          <FilterLabel
            action={
              searchPlace && placedBy !== null
                ? { label: 'Back to my location', onPress: () => setPlaceInput('') }
                : undefined
            }
          >
            Near
          </FilterLabel>
          {eventShortcuts.length > 0 && (
            <ChipRow>
              {eventShortcuts.map((event) => {
                // Compared canonically: the chip is on when the search is
                // measuring from this event's place, however it got there.
                const place = canonicalLocation(event.location ?? '');
                return (
                  <FilterChip
                    key={event.id}
                    label={`${event.title} · ${place}`}
                    on={searchPlace === place}
                    onPress={() => setPlaceInput(place)}
                    accessibilityLabel={`Near ${event.title}, ${place}`}
                  />
                );
              })}
            </ChipRow>
          )}
          <LocationField
            value={placeInput}
            onChange={setPlaceInput}
            placeholder={myPlace ?? (placedBy === 'gps' ? 'Where you are' : 'Cebu City')}
            label="Near"
          />
          <Text className="text-muted-foreground text-meta">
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
          <View className="gap-2">
            <FilterLabel>Within</FilterLabel>
            <ChipRow>
              {RADII.map((r) => (
                <FilterChip
                  key={r}
                  label={`${r} km`}
                  on={r === radiusKm}
                  onPress={() => setRadiusKm(r)}
                  accessibilityLabel={`Within ${r} km`}
                />
              ))}
            </ChipRow>
          </View>
        )}

        {/* Role filter — the point of the screen: "an SDE photo editor within
            30km", not "whoever happens to be around". */}
        {!nowhere && (
          <View className="gap-2">
            <FilterLabel
              action={
                roleFilter.length > 0
                  ? { label: 'Clear', accessibilityLabel: 'Clear the roles', onPress: () => setRoleFilter([]) }
                  : undefined
              }
            >
              Looking for
            </FilterLabel>
            <RolePicker
              selected={roleFilter}
              onChange={setRoleFilter}
              counts={counts}
            />
            <Text className="text-muted-foreground text-meta">
              {roleFilter.length === 0
                ? `Everyone within ${radiusKm} km${near}. Pick a role to narrow it down — the number is how many are in range.`
                : `Anyone who does ${roleFilter.join(' or ')}.`}
            </Text>
          </View>
        )}

        {/* Results. The shared states bring the page's margin with them. */}
        {nowhere ? (
          <View className="-mx-5">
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
              action={{ label: addressUnplaced ? 'Check my city' : 'Add your city', onPress: fixCity }}
            />
          </View>
        ) : isLoading ? (
          <View className="-mx-5 -mt-3">
            <CardListSkeleton count={3} />
          </View>
        ) : loadFailed ? (
          <View className="-mx-5">
            <LoadFailed what="who is nearby" onRetry={() => refetch()} compact />
          </View>
        ) : people.length === 0 ? (
          <View className="-mx-5">
            <EmptyState
              compact
              icon={MapPinIcon}
              title={
                roleFilter.length > 0
                  ? `No ${roleFilter.join(' or ')} within ${radiusKm} km${near}`
                  : `Nobody within ${radiusKm} km${near}`
              }
              body={
                roleFilter.length > 0
                  ? 'Try a wider radius, a different role, or another city.'
                  : 'Try a wider radius or another city.'
              }
              action={
                roleFilter.length > 0
                  ? { label: 'Clear the filter', onPress: () => setRoleFilter([]) }
                  : undefined
              }
            />
          </View>
        ) : (
          <>
            {suggested.length > 0 && (
              <View className="gap-2.5">
                <SectionHeading>Suggested collaborators</SectionHeading>
                <FormCard>{suggested.map(renderPerson)}</FormCard>
              </View>
            )}

            {friendsNearby.length > 0 && (
              <View className="gap-2.5">
                <SectionHeading>Connections nearby</SectionHeading>
                <FormCard>{friendsNearby.map(renderPerson)}</FormCard>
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

/**
 * A row of the card that says how you are placed: what is so, what it means,
 * and under that a way to change it. ListRow has no room for the last.
 */
function PlacementRow({
  lead,
  title,
  note,
  link,
  trailing,
  first,
}: {
  lead?: ReactNode;
  title: string;
  note: string;
  link?: ReactNode;
  trailing?: ReactNode;
  first?: boolean;
}) {
  return (
    <View
      className={`min-h-[52px] flex-row items-center gap-3 px-4 py-2.5 ${first ? '' : 'border-t border-border/40'}`}
    >
      {lead}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta">{note}</Text>
        {link ? <View className="items-start -mb-2.5">{link}</View> : null}
      </View>
      {trailing}
    </View>
  );
}

/** The name of a filter, and the way to undo it at the right. */
function FilterLabel({
  children,
  action,
}: {
  children: string;
  action?: { label: string; onPress: () => void; accessibilityLabel?: string };
}) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <FormLabel>{children}</FormLabel>
      {/* 44 to the finger without making the label's line that tall. */}
      {action ? <TextButton small className="-my-3" {...action} /> : null}
    </View>
  );
}

/** Filters in a line that runs to the edges of the screen. */
function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      className="-mx-5 -my-1"
      // Room for a chip's 44 points of touch, which a scroller would cut off.
      contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE_MARGIN, paddingVertical: 4 }}
    >
      {children}
    </ScrollView>
  );
}
