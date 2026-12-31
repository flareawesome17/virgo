import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  BellIcon,
  CircleAlertIcon,
  EyeIcon,
  FileTextIcon,
  MapPinIcon,
  PauseCircleIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserXIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  useAuth,
  useBilling,
  useLocationSharing,
  useSetNearbyHidden,
  useShareLocation,
  useStopSharingLocation,
  useTheme,
} from '@/src/hooks';
import type { ClosingProof } from '@/src/hooks/useAuth';
import { PasswordInput } from '@/components/auth/AuthFields';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import {
  ChoiceChip, ChoiceChips, FormCard, FormField, FormHint, FormInput, FormNotice, FormSwitchRow,
} from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { appleSignInAvailable, confirmWithApple } from '@/src/lib/apple-sign-in';
import { APPLE_SUBSCRIPTIONS_URL, appleStore } from '@/src/lib/apple-store';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { errorLine, sayError, type Said } from '@/src/lib/say-error';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** Offered pause lengths. A free-text field invites typos on a one-way door. */
const PAUSE_OPTIONS = [7, 14, 30, 90] as const;

/**
 * One privacy switch. The server decides what it says, so while that is being
 * read or changed there is a spinner in its place, and when it could not be
 * read a retry: a switch there would be a guess, and a tap on it could do the
 * opposite of what was meant.
 */
function PrivacySwitch({
  icon,
  title,
  detail,
  value,
  busy,
  first,
  onChange,
  onRetry,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  value: boolean;
  busy?: boolean;
  first?: boolean;
  onChange: (next: boolean) => void;
  /** Given when it could not be read. */
  onRetry?: () => void;
}) {
  if (onRetry && !busy) {
    return (
      <ListRow
        first={first}
        icon={icon}
        title={title}
        note={detail}
        trailing={<TextButton small label="Try again" accessibilityLabel={`Try again, ${title}`} onPress={onRetry} />}
      />
    );
  }
  return (
    <FormSwitchRow
      first={first}
      icon={icon}
      label={title}
      hint={detail}
      value={value}
      busy={busy}
      onValueChange={onChange}
    />
  );
}

/**
 * Privacy.
 *
 * Only controls that actually do something: each toggle maps to a value the
 * server reads. The row used to carry a "Soon" badge because there was
 * nothing behind it — the alternative to this screen is that badge, not a
 * longer list of switches that go nowhere.
 */
export default function PrivacyScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  // `?focus=close` opens it at "Close your account": Account's "Pause or
  // delete account" came in at the top, with nothing to say where they were.
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const pageScroll = useRef<ScrollView>(null);
  const [closeY, setCloseY] = useState<number | null>(null);
  const focusPending = useRef(focus === 'close');
  useEffect(() => {
    if (!focusPending.current || closeY === null) return;
    const timer = setTimeout(() => {
      if (focusPending.current) pageScroll.current?.scrollTo({ y: Math.max(closeY - 12, 0), animated: true });
    }, 120);
    return () => clearTimeout(timer);
  }, [closeY]);
  const { profile, updateProfile, disableAccount, deleteAccount } = useAuth();

  /** Which closing action is being confirmed, if any. */
  const [closing, setClosing] = useState<'pause' | 'delete' | null>(null);
  const [password, setPassword] = useState('');
  const [pauseDays, setPauseDays] = useState<number>(30);
  const [typedConfirm, setTypedConfirm] = useState('');
  /** Why it was refused, said in the sheet with everything still filled in. */
  const [refusal, setRefusal] = useState<Said | null>(null);
  // Read when an answer comes back, which may be after the sheet was closed.
  const closingNow = useRef(closing);
  closingNow.current = closing;

  // The sheet gives up its height to the keyboard, and on a small phone the
  // field being typed in was what went out of sight. It is scrolled back.
  const sheetScroll = useRef<ScrollView>(null);
  const typingIn = useRef<'password' | 'typed' | null>(null);
  const top = useRef({ body: 0, password: 0, typed: 0 });
  const showField = () => {
    if (!typingIn.current) return;
    sheetScroll.current?.scrollTo({ y: top.current.body + top.current[typingIn.current] - 8, animated: true });
  };
  const typing = (field: 'password' | 'typed') => ({
    onFocus: () => {
      typingIn.current = field;
      showField();
    },
    onBlur: () => {
      if (typingIn.current === field) typingIn.current = null;
    },
  });

  // An account an Apple ID opens confirms with Apple on an iPhone: one Apple
  // made has a password nobody was ever told, and Apple's rules want it
  // deletable from the app. Deleting that way also ends its Apple sign-in.
  const appleAccount = !!profile?.signsInWithApple;
  // A plan bought through the App Store that will renew: deleting the account
  // cannot stop it (see the delete sheet).
  const { billing } = useBilling();
  const appleRenewing =
    billing?.subscription?.provider === 'apple' &&
    billing.subscription.renews &&
    ['active', 'past_due'].includes(billing.subscription.status);
  const [appleHere, setAppleHere] = useState(false);
  const [passwordInstead, setPasswordInstead] = useState(false);
  const [askingApple, setAskingApple] = useState(false);
  useEffect(() => {
    if (!appleAccount) return;
    let alive = true;
    appleSignInAvailable().then((yes) => {
      if (alive) setAppleHere(yes);
    });
    return () => {
      alive = false;
    };
  }, [appleAccount]);
  const withApple = appleAccount && appleHere && !passwordInstead;
  /** Whether the confirm button has what it needs. Apple is asked on the tap. */
  const proofReady = withApple || password.length > 0;

  const dismissClosing = () => {
    setClosing(null);
    setPassword('');
    setTypedConfirm('');
    setPasswordInstead(false);
    setRefusal(null);
  };

  const refused = (title: string, err: unknown) => {
    if (closingNow.current) setRefusal(sayError(err, title));
    else toastError(title, err);
  };

  /** The password, or Apple asked now. Null when Apple's sheet was closed. */
  const closingProof = async (): Promise<ClosingProof | null> => {
    setRefusal(null);
    if (!withApple) return { password };
    setAskingApple(true);
    try {
      const apple = await confirmWithApple();
      return apple ? { apple } : null;
    } catch (err) {
      refused('Apple did not confirm', err);
      return null;
    } finally {
      setAskingApple(false);
    }
  };

  const closingFailed = (title: string, err: any) => {
    // The account does not sign in with Apple after all: ask for the password.
    if ((err?.body as { code?: unknown } | undefined)?.code === 'NOT_APPLE') {
      setPasswordInstead(true);
    }
    refused(title, err);
  };

  const confirmPause = async () => {
    const proof = await closingProof();
    if (!proof) return;
    disableAccount.mutate(
      { ...proof, days: pauseDays },
      {
        onSuccess: ({ disabledUntil }) => {
          dismissClosing();
          Alert.alert(
            'Account paused',
            `You are signed out everywhere. It lifts on ${shortDate(disabledUntil)}, or sooner if you sign in again — you will be asked whether to unpause.`,
            [{ text: 'OK', onPress: () => router.replace('/(auth)/welcome') }],
          );
        },
        onError: (err: any) => closingFailed('Couldn’t pause', err),
      },
    );
  };

  const confirmDelete = async () => {
    const proof = await closingProof();
    if (!proof) return;
    deleteAccount.mutate(proof, {
      onSuccess: ({ filesDeleted }) => {
        dismissClosing();
        Alert.alert(
          'Account deleted',
          `Your account and ${filesDeleted} file${filesDeleted === 1 ? '' : 's'} are gone.`,
          [{ text: 'OK', onPress: () => router.replace('/(auth)/welcome') }],
        );
      },
      onError: (err: any) => closingFailed('Couldn’t delete', err),
    });
  };

  const {
    sharing,
    place: shownIn,
    source,
    hidden,
    exactLocation,
    exactLocationStale,
    isLoading: loadingLocation,
    loadFailed: locationFailed,
    data: locationStatus,
    refetch: refetchLocation,
  } = useLocationSharing();
  // Not known, rather than off. A failed load read as "not sharing", and a
  // tap on that switch could do the opposite of what was meant.
  const locationUnknown = locationFailed && !locationStatus;
  // What places them. An older API sends no source, and there sharing was the
  // only way to be placed.
  const placedBy =
    source !== undefined ? source : sharing ? (shownIn ? 'place' : 'gps') : null;
  const startSharing = useShareLocation();
  const stopSharing = useStopSharingLocation();
  const setHidden = useSetNearbyHidden();

  const discoverable = profile?.discoverable ?? true;

  const toggleDiscoverable = (next: boolean) => {
    updateProfile.mutate(
      { discoverable: next },
      {
        onError: (err) => toastError('Couldn’t save', err, () => toggleDiscoverable(next)),
      },
    );
  };

  /** "Show me in Nearby" is the inverse of the hidden flag. */
  const toggleShown = (next: boolean) => {
    setHidden.mutate(!next, {
      onError: (err) => toastError("Couldn't change that", err, () => toggleShown(next)),
    });
  };

  const toggleExactLocation = (next: boolean) => {
    const mutation = next ? startSharing : stopSharing;
    mutation.mutate(undefined as never, {
      onError: (err: Error & { code?: string }) => {
        // Refused for good: only the phone's own settings can undo it.
        if (err.code === 'LOCATION_BLOCKED') {
          Alert.alert("Couldn't change your exact location", errorLine(err), [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
          ]);
          return;
        }
        toastError("Couldn't change your exact location", err, () => toggleExactLocation(next));
      },
    });
  };

  /*
   * What each switch says, from the server's own answer — which applies the
   * 30-day expiry. "You appear in Nearby" used to be said to anyone with the
   * switch on, including people whose position had expired weeks before.
   */
  const shownDetail = locationUnknown
    ? "Couldn't check whether you're shown in Nearby"
    : hidden
      ? 'Nobody sees you in Nearby. You can still look around'
      : placedBy === 'gps'
        ? 'Shown near your exact location. Others see a distance, never a place'
        : placedBy && shownIn
          ? `Shown in ${shownIn}. Never your street`
          : 'Add your city to your profile to appear in Nearby';
  const exactDetail = locationUnknown
    ? "Couldn't check whether you're sharing it"
    : exactLocationStale
      ? 'Over 30 days old, so the city in your address is used instead. Turn it off and on to update it'
      : exactLocation
        ? 'From this device, kept to about a kilometre. Turning it off erases it'
        : 'Off. Nearby uses the city in your address';

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Privacy" subtitle="Who can find you, and your data" />
      <ScrollView
        ref={pageScroll}
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: pageBottom, gap: SECTION_GAP }}
        onScrollBeginDrag={() => {
          focusPending.current = false;
        }}
      >
        <View className="gap-2">
          <SectionHeading>Discovery</SectionHeading>
          <FormCard>
            <PrivacySwitch
              first
              icon={SearchIcon}
              title="Find me by name"
              detail={
                discoverable
                  ? 'People searching your name can find you'
                  : 'Only people who know your exact email can find you'
              }
              value={discoverable}
              busy={updateProfile.isPending}
              onChange={toggleDiscoverable}
            />
            <PrivacySwitch
              icon={EyeIcon}
              title="Show me in Nearby"
              detail={shownDetail}
              value={!hidden}
              busy={loadingLocation || setHidden.isPending}
              onChange={toggleShown}
              onRetry={locationUnknown ? () => void refetchLocation() : undefined}
            />
            <PrivacySwitch
              icon={MapPinIcon}
              title="Use my exact location"
              detail={exactDetail}
              value={exactLocation}
              busy={loadingLocation || startSharing.isPending || stopSharing.isPending}
              onChange={toggleExactLocation}
              onRetry={locationUnknown ? () => void refetchLocation() : undefined}
            />
          </FormCard>
          <FormHint>
            Turning off name search does not hide you from people you already share a workspace with,
            and an exact email address still reaches you — otherwise nobody could invite you. Nearby
            places you by the city in your address, never the street.
          </FormHint>
        </View>

        <View className="gap-2">
          <SectionHeading>Notifications</SectionHeading>
          {/* Push to this phone moved to the top of Notification settings,
              above the switches it governs (board 302). The way there stays. */}
          <FormCard>
            <ListRow
              first
              icon={BellIcon}
              title="Notification settings"
              note="Push to this phone, and what sends one"
              onPress={() => router.push('/settings/notifications')}
            />
          </FormCard>
        </View>

        <View className="gap-2">
          <SectionHeading>Your data</SectionHeading>
          <FormCard>
            <ListRow
              first
              icon={Trash2Icon}
              title="Delete my cloud media"
              note="Erase every photo, video and audio file you have uploaded"
              // Storage, scrolled to its last row: the same confirmation as before.
              onPress={() => router.push({ pathname: '/settings/storage', params: { focus: 'delete' } })}
            />
            <ListRow
              icon={FileTextIcon}
              title="Privacy Policy & Terms"
              note="What is collected and why"
              onPress={() => router.push('/legal?tab=privacy')}
            />
          </FormCard>
        </View>

        <FormCard>
          <View className="flex-row items-start gap-3 p-4">
            <ShieldCheckIcon size={20} color={palette.secondaryForeground} />
            <Text className="text-muted-foreground text-meta flex-1">
              Client share links are public to anyone holding the URL. Turn a link off
              from its album when a shoot is finished.
            </Text>
          </View>
        </FormCard>

        {/* Closing the account.
            Last, under a heading of its own: these are the two actions that
            cannot be undone by signing in again, and the note above, which is
            not a button, keeps every other row a tap away from them. */}
        <View className="gap-2" onLayout={(e) => setCloseY(e.nativeEvent.layout.y)}>
          <SectionHeading>Close your account</SectionHeading>
          <FormCard>
            <ListRow
              first
              icon={PauseCircleIcon}
              title="Pause my account"
              note="Sign out everywhere for a set number of days. Nothing is deleted, and signing in again lifts it early"
              onPress={() => setClosing('pause')}
            />
            <ListRow
              danger
              icon={UserXIcon}
              title="Delete my account"
              note="Erase the account, every workspace, album, message and file. This cannot be undone"
              onPress={() => setClosing('delete')}
            />
          </FormCard>
        </View>
      </ScrollView>

      {/* Confirmation. A sheet rather than an Alert: both need a password
          typed, and Alert.prompt is iOS-only. It scrolls as one, buttons and
          all, when the keyboard or a large text size leaves it too little room. */}
      <BottomSheet
        visible={closing !== null}
        onClose={dismissClosing}
        surface="background"
      >
        <ScrollView
          ref={sheetScroll}
          style={{ flexShrink: 1 }}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 12 }}
          onLayout={showField}
        >
          <SheetHeader
            title={closing === 'pause' ? 'Pause your account' : 'Delete your account'}
            note={
              closing === 'pause'
                ? 'You will be signed out on every device. Nobody can message you or invite you until it lifts — on the date, or when you sign in again and choose to unpause.'
                : 'Your workspaces, albums, messages and every uploaded file are erased. Share links stop working. This cannot be undone.'
            }
          />
          <View
            className="px-5 gap-5"
            onLayout={(event) => {
              top.current.body = event.nativeEvent.layout.y;
            }}
          >
            {/* Apple bills its subscriptions, and only the person can stop one:
                no server can cancel it for them. Said before they delete, with
                the way to do it, so Apple does not go on charging for an
                account that is gone. */}
            {closing === 'delete' && appleRenewing ? (
              <FormCard>
                <View className="p-4">
                  <Text className="text-foreground text-body">
                    Deleting your account does not cancel your plan with Apple. Cancel it first in
                    Settings → your name → Subscriptions, or Apple keeps charging for it.
                  </Text>
                  {appleStore ? (
                    <TextButton
                      label="Manage subscription"
                      onPress={() => {
                        void appleStore
                          ?.showManageSubscriptions()
                          .then((shown) => (shown ? undefined : Linking.openURL(APPLE_SUBSCRIPTIONS_URL)))
                          .catch(() => Linking.openURL(APPLE_SUBSCRIPTIONS_URL));
                      }}
                      className="self-start -mb-2"
                    />
                  ) : null}
                </View>
              </FormCard>
            ) : null}

            {closing === 'pause' ? (
              <FormField
                label="For how long"
                hint={`Comes back on ${shortDate(new Date(Date.now() + pauseDays * 86400000))}.`}
              >
                <ChoiceChips>
                  {PAUSE_OPTIONS.map((days) => (
                    <ChoiceChip
                      key={days}
                      label={`${days} days`}
                      selected={pauseDays === days}
                      onPress={() => setPauseDays(days)}
                    />
                  ))}
                </ChoiceChips>
              </FormField>
            ) : null}

            {withApple ? (
              <FormField label="Confirm it is you">
                <FormCard>
                  <Text className="text-foreground text-body p-4">
                    {closing === 'delete'
                      ? 'This account signs in with Apple. Apple asks you to confirm it is you, and your Apple ID stops signing in to Virgo.'
                      : 'This account signs in with Apple. Apple asks you to confirm it is you.'}
                  </Text>
                </FormCard>
                <TextButton
                  label="Use my password instead"
                  onPress={() => setPasswordInstead(true)}
                  className="self-start -mb-2"
                />
              </FormField>
            ) : (
              <View
                onLayout={(event) => {
                  top.current.password = event.nativeEvent.layout.y;
                }}
              >
                <FormField
                  label="Your password"
                  hint={
                    appleAccount
                      ? 'This account signs in with Apple. If you never set a password for it, choose Forgot password on the sign-in screen to set one.'
                      : profile?.signsInWithGoogle
                        ? 'This account signs in with Google. If you never set a password for it, choose Forgot password on the sign-in screen to set one.'
                        : undefined
                  }
                >
                  <PasswordInput
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Confirm it is you"
                    {...typing('password')}
                  />
                </FormField>
              </View>
            )}

            {closing === 'delete' ? (
              <View
                onLayout={(event) => {
                  top.current.typed = event.nativeEvent.layout.y;
                }}
              >
                <FormField label="Type DELETE to confirm">
                  <FormInput
                    value={typedConfirm}
                    onChangeText={setTypedConfirm}
                    placeholder="DELETE"
                    autoCapitalize="characters"
                    autoCorrect={false}
                    {...typing('typed')}
                  />
                </FormField>
              </View>
            ) : null}

            {refusal ? (
              <FormNotice tone="error" icon={CircleAlertIcon} title={refusal.title} body={refusal.message} />
            ) : null}

            <View className="flex-row gap-3">
              <Button size="lg" tone="quiet" label="Cancel" onPress={dismissClosing} className="flex-1" />
              {closing === 'pause' ? (
                <Button
                  size="lg"
                  label={`Pause ${pauseDays} days`}
                  busy={askingApple ? 'Confirming…' : disableAccount.isPending && 'Pausing…'}
                  disabled={!proofReady}
                  onPress={() => void confirmPause()}
                  className="flex-1"
                />
              ) : (
                <Button
                  size="lg"
                  tone="danger"
                  label="Delete forever"
                  busy={askingApple ? 'Confirming…' : deleteAccount.isPending && 'Deleting…'}
                  disabled={!proofReady || typedConfirm !== 'DELETE'}
                  onPress={() => void confirmDelete()}
                  className="flex-1"
                />
              )}
            </View>
          </View>
        </ScrollView>
      </BottomSheet>
    </SafeAreaView>
  );
}
