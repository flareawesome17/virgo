import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  Platform,
  TextInput,
  Linking,
} from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BottomSheet } from '@/components/BottomSheet';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  SearchIcon,
  MapPinIcon,
  BellIcon,
  ChevronRightIcon,
  ShieldCheckIcon,
  Trash2Icon,
  FileTextIcon,
  PauseCircleIcon,
  UserXIcon,
  EyeIcon,
  EyeOffIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  useAuth,
  useBilling,
  useLocationSharing,
  useSetNearbyHidden,
  useShareLocation,
  useStopSharingLocation,
  useTheme,
} from '@/src/hooks';
import { api } from '@/src/api/client';
import type { ClosingProof } from '@/src/hooks/useAuth';
import { appleSignInAvailable, confirmWithApple } from '@/src/lib/apple-sign-in';
import { APPLE_SUBSCRIPTIONS_URL, appleStore } from '@/src/lib/apple-store';
import {
  ensurePermissions,
  getPushRegistration,
  hasNotificationPermission,
  isPushTurnedOff,
  isRemotePushAvailable,
  setPushTurnedOff,
} from '@/src/lib/notifications';
import { alertError } from '@/src/lib/toast';
import { usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';

for (const Icon of [
  SearchIcon, MapPinIcon, BellIcon, ChevronRightIcon,
  ShieldCheckIcon, Trash2Icon, FileTextIcon, PauseCircleIcon, UserXIcon,
  EyeIcon, EyeOffIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** Offered pause lengths. A free-text field invites typos on a one-way door. */
const PAUSE_OPTIONS = [7, 14, 30, 90] as const;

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
  const placeholder = usePlaceholderColor();
  const { profile, updateProfile, disableAccount, deleteAccount } = useAuth();

  /** Which closing action is being confirmed, if any. */
  const [closing, setClosing] = useState<'pause' | 'delete' | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pauseDays, setPauseDays] = useState<number>(30);
  const [typedConfirm, setTypedConfirm] = useState('');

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
    setShowPassword(false);
    setTypedConfirm('');
    setPasswordInstead(false);
  };

  /** The password, or Apple asked now. Null when Apple's sheet was closed. */
  const closingProof = async (): Promise<ClosingProof | null> => {
    if (!withApple) return { password };
    setAskingApple(true);
    try {
      const apple = await confirmWithApple();
      return apple ? { apple } : null;
    } catch (err: any) {
      alertError('Apple did not confirm', err);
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
    alertError(title, err);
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
            `You are signed out everywhere. It lifts on ${disabledUntil.slice(0, 10)}, or sooner if you sign in again — you will be asked whether to unpause.`,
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

  // Whether this device receives push for this account: allowed by the system,
  // and not switched off here. Both read without asking for anything — this
  // used to call getPushRegistration, which prompts, just to draw the switch.
  const userId = profile?.id ?? null;
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const pushPossible = isRemotePushAvailable();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!pushPossible || !userId) {
        if (!cancelled) setPushOn(false);
        return;
      }
      const [off, allowed] = await Promise.all([
        isPushTurnedOff(userId),
        hasNotificationPermission(),
      ]);
      if (!cancelled) setPushOn(!off && allowed);
    })();
    return () => {
      cancelled = true;
    };
  }, [pushPossible, userId]);

  const toggleDiscoverable = (next: boolean) => {
    updateProfile.mutate(
      { discoverable: next },
      {
        onError: (err: any) =>
          alertError('Couldn’t save', err),
      },
    );
  };

  /** "Show me in Nearby" is the inverse of the hidden flag. */
  const toggleShown = (next: boolean) => {
    setHidden.mutate(!next, {
      onError: (err: any) =>
        alertError("Couldn't change that", err),
    });
  };

  const toggleExactLocation = (next: boolean) => {
    const mutation = next ? startSharing : stopSharing;
    mutation.mutate(undefined as never, {
      onError: (err: any) =>
        Alert.alert(
          "Couldn't change your exact location",
          err?.message || 'Please try again.',
          err?.code === 'LOCATION_BLOCKED'
            ? [
                { text: 'Not now', style: 'cancel' },
                { text: 'Open Settings', onPress: () => void Linking.openSettings() },
              ]
            : undefined,
        ),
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

  const togglePush = async (next: boolean) => {
    if (!userId) return;
    setPushBusy(true);
    try {
      if (next) {
        // They just asked for it; no explainer in front of the system prompt.
        if (!(await ensurePermissions({ explain: false }))) {
          Alert.alert(
            'Notifications are off',
            `Turn them on for Virgo in your ${Platform.OS === 'ios' ? 'iOS' : 'Android'} settings, then try again.`,
          );
          return;
        }
        const registration = await getPushRegistration();
        if (!registration) {
          Alert.alert(
            'Not available here',
            'Push notifications are not available on this device. Reminders still go off on this phone.',
          );
          return;
        }
        await api.post('/notifications/token', { body: registration });
        await setPushTurnedOff(userId, false);
        setPushOn(true);
        return;
      }

      // Without permission there is no token to forget, and asking for one
      // just to switch push off would be backwards.
      const registration = (await hasNotificationPermission())
        ? await getPushRegistration()
        : null;
      if (registration) {
        await api.delete('/notifications/token', { body: { token: registration.token } });
      }
      // Only once the server has let go of the token: remembered first, a
      // failed delete would show Off while push kept arriving.
      await setPushTurnedOff(userId, true);
      setPushOn(false);
    } catch {
      Alert.alert(
        'Couldn’t change notifications',
        'Check your connection and try again.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const border = palette.muted;
  const cardShadow = {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  } as const;

  const Toggle = ({
    icon: Icon,
    tint,
    title,
    detail,
    value,
    busy,
    onChange,
    last,
    onRetry,
  }: {
    icon: LucideIcon;
    tint: string;
    title: string;
    detail: string;
    value: boolean;
    busy?: boolean;
    onChange: (next: boolean) => void;
    last?: boolean;
    /** Couldn’t be read: a retry instead of a switch that would guess. */
    onRetry?: () => void;
  }) => (
    <View
      className="px-4 py-3.5 flex-row items-center gap-3"
      style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: border }}
    >
      <View
        style={{
          width: 32, height: 32, borderRadius: 10,
          backgroundColor: `${tint}14`,
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Icon size={15} color={tint} />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta mt-0.5 leading-4">{detail}</Text>
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={palette.primary} />
      ) : onRetry ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          className="min-h-[44px] px-2 justify-center active:opacity-60"
        >
          <Text className="text-primary text-meta font-bold">Try again</Text>
        </Pressable>
      ) : (
        <AppSwitch
          value={value}
          onValueChange={onChange}
          accessibilityLabel={title}
        />
      )}
    </View>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
      >
        <ScreenHeader title="Privacy" subtitle="Who can find you, and what leaves your device" />

        {/* Discovery */}
        <View className="px-5 mt-5">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Discovery
          </Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
            <Toggle
              icon={SearchIcon}
              tint={palette.info}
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
            <Toggle
              icon={EyeIcon}
              tint={palette.success}
              title="Show me in Nearby"
              detail={shownDetail}
              value={!hidden}
              busy={loadingLocation || setHidden.isPending}
              onChange={toggleShown}
              onRetry={locationUnknown ? () => void refetchLocation() : undefined}
            />
            <Toggle
              icon={MapPinIcon}
              tint={palette.accent}
              title="Use my exact location"
              detail={exactDetail}
              value={exactLocation}
              busy={loadingLocation || startSharing.isPending || stopSharing.isPending}
              onChange={toggleExactLocation}
              onRetry={locationUnknown ? () => void refetchLocation() : undefined}
              last
            />
          </View>
          <Text className="text-muted-foreground text-meta mt-2 ml-1 leading-4">
            Turning off name search does not hide you from people you already
            share a workspace with, and an exact email address still reaches
            you — otherwise nobody could invite you. Nearby places you by the
            city in your address, never the street.
          </Text>
        </View>

        {/* Notifications */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Notifications
          </Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
            <Toggle
              icon={BellIcon}
              tint={palette.primary}
              title="Push to this device"
              detail={
                !pushPossible
                  ? 'Not available on this device'
                  : pushOn
                    ? 'Messages and reminders reach you when the app is closed'
                    : 'This device will not receive push. Local alarms still fire'
              }
              value={!!pushOn}
              busy={pushOn === null || pushBusy}
              onChange={(next) => void togglePush(next)}
              last
            />
          </View>
        </View>

        {/* Your data */}
        <View className="px-5 mt-6">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Your data
          </Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
            <Pressable
              onPress={() => router.push('/settings/sync')}
              accessibilityRole="button"
              className="px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
              style={{ borderBottomWidth: 1, borderBottomColor: border }}
            >
              <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${palette.destructive}14`, alignItems: 'center', justifyContent: 'center' }}>
                <Trash2Icon size={15} color={palette.destructive} />
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-body font-semibold">
                  Delete my cloud media
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5">
                  Erase every photo, video and audio file you have uploaded
                </Text>
              </View>
              <ChevronRightIcon size={14} className="text-muted-foreground" />
            </Pressable>

            <Pressable
              onPress={() => router.push('/legal?tab=privacy')}
              accessibilityRole="button"
              className="px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
            >
              <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${palette.secondaryForeground}14`, alignItems: 'center', justifyContent: 'center' }}>
                <FileTextIcon size={15} color={palette.secondaryForeground} />
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-body font-semibold">
                  Privacy Policy & Terms
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5">
                  What is collected and why
                </Text>
              </View>
              <ChevronRightIcon size={14} className="text-muted-foreground" />
            </Pressable>
          </View>
        </View>

        <View
          className="mx-5 mt-6 flex-row items-start gap-3 bg-card rounded-2xl px-4 py-3.5"
          style={cardShadow}
        >
          <ShieldCheckIcon size={14} className="text-muted-foreground" />
          <Text className="text-muted-foreground text-meta flex-1 leading-5">
            Client share links are public to anyone holding the URL. Revoke a
            link from the album&rsquo;s menu when a shoot is finished.
          </Text>
        </View>

        {/* Closing the account.
            Last, and visually separate: these are the two actions that cannot
            be undone by signing in again, and nothing above them should be
            one mis-tap away from either. */}
        <View className="px-5 mt-8">
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            Close your account
          </Text>
          <View className="bg-card rounded-2xl overflow-hidden" style={cardShadow}>
            <Pressable
              onPress={() => setClosing('pause')}
              accessibilityRole="button"
              className="px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
              style={{ borderBottomWidth: 1, borderBottomColor: border }}
            >
              <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${palette.info}14`, alignItems: 'center', justifyContent: 'center' }}>
                {/* color prop, not style: cssInterop maps className to it, and
                    the style form does not typecheck against ViewStyle. */}
                <PauseCircleIcon size={15} color={palette.info} />
              </View>
              <View className="flex-1">
                <Text className="text-foreground text-body font-semibold">
                  Pause my account
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                  Sign out everywhere for a set number of days. Nothing is
                  deleted, and signing in again lifts it early
                </Text>
              </View>
              <ChevronRightIcon size={14} className="text-muted-foreground" />
            </Pressable>

            <Pressable
              onPress={() => setClosing('delete')}
              accessibilityRole="button"
              className="px-4 py-3.5 flex-row items-center gap-3 active:opacity-60"
            >
              <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${palette.destructive}14`, alignItems: 'center', justifyContent: 'center' }}>
                <UserXIcon size={15} color={palette.destructive} />
              </View>
              <View className="flex-1">
                <Text className="text-destructive text-body font-semibold">
                  Delete my account
                </Text>
                <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                  Erase the account, every workspace, album, message and file.
                  This cannot be undone
                </Text>
              </View>
              <ChevronRightIcon size={14} className="text-muted-foreground" />
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Confirmation. A sheet rather than an Alert: both need a password
          typed, and Alert.prompt is iOS-only. */}
      <BottomSheet
        visible={closing !== null}
        onClose={dismissClosing}
        surface="background"
      >
        <View className="px-5 pt-2 pb-3">
          <Text className="text-foreground text-heading font-bold tracking-tight">
            {closing === 'pause' ? 'Pause your account' : 'Delete your account'}
          </Text>
          <Text className="text-muted-foreground text-meta mt-1.5 leading-5">
            {closing === 'pause'
              ? 'You will be signed out on every device. Nobody can message you or invite you until it lifts — on the date, or when you sign in again and choose to unpause.'
              : 'Your workspaces, albums, messages and every uploaded file are erased. Share links stop working. This cannot be undone.'}
          </Text>

          {/* Apple bills its subscriptions, and only the person can stop one:
              no server can cancel it for them. Said before they delete, with
              the way to do it, so Apple does not go on charging for an
              account that is gone. */}
          {closing === 'delete' && appleRenewing && (
            <View className="mt-4 bg-card rounded-2xl px-4 py-3.5">
              <Text className="text-foreground text-body leading-5">
                Deleting your account does not cancel your plan with Apple. Cancel it first in
                Settings → your name → Subscriptions, or Apple keeps charging for it.
              </Text>
              {appleStore && (
                <Pressable
                  onPress={() => {
                    void appleStore
                      ?.showManageSubscriptions()
                      .then((shown) => (shown ? undefined : Linking.openURL(APPLE_SUBSCRIPTIONS_URL)))
                      .catch(() => Linking.openURL(APPLE_SUBSCRIPTIONS_URL));
                  }}
                  accessibilityRole="button"
                  className="self-start mt-1 py-2 active:opacity-60"
                >
                  <Text className="text-primary text-body font-semibold">Manage subscription</Text>
                </Pressable>
              )}
            </View>
          )}

          {closing === 'pause' && (
            <View className="mt-5">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2">
                For how long
              </Text>
              <View className="flex-row gap-2">
                {PAUSE_OPTIONS.map((days) => (
                  <Pressable
                    key={days}
                    onPress={() => setPauseDays(days)}
                    accessibilityRole="button"
                    accessibilityLabel={`${days} days`}
                    accessibilityState={{ selected: pauseDays === days }}
                    className={`flex-1 rounded-xl py-3 items-center active:scale-[0.96] ${
                      pauseDays === days ? 'bg-action' : 'bg-card'
                    }`}
                  >
                    <Text
                      className={`text-body font-bold ${
                        pauseDays === days ? 'text-action-foreground' : 'text-foreground'
                      }`}
                    >
                      {days}d
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text className="text-muted-foreground text-meta mt-2">
                Comes back on{' '}
                {new Date(Date.now() + pauseDays * 86400000)
                  .toISOString()
                  .slice(0, 10)}
                .
              </Text>
            </View>
          )}

          {withApple ? (
            <View className="mt-5">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2">
                Confirm it is you
              </Text>
              <View className="bg-card rounded-2xl px-4 py-3.5">
                <Text className="text-foreground text-body leading-5">
                  {closing === 'delete'
                    ? 'This account signs in with Apple. Apple asks you to confirm it is you, and your Apple ID stops signing in to Virgo.'
                    : 'This account signs in with Apple. Apple asks you to confirm it is you.'}
                </Text>
              </View>
              <Pressable
                onPress={() => setPasswordInstead(true)}
                accessibilityRole="button"
                className="self-start mt-1 py-2 active:opacity-60"
              >
                <Text className="text-primary text-body font-semibold">Use my password instead</Text>
              </Pressable>
            </View>
          ) : (
            <View className="mt-5">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2">
                Your password
              </Text>
              <View className="bg-card border border-input rounded-2xl flex-row items-center px-4">
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  placeholder="Confirm it is you"
                  placeholderTextColor={placeholder}
                  autoCapitalize="none"
                  className="flex-1 py-3.5 text-foreground text-control"
                />
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Show password"
                  accessibilityState={{ checked: showPassword }}
                  onPress={() => setShowPassword((s) => !s)}
                  hitSlop={14}
                  className="pl-3 active:opacity-60"
                >
                  {showPassword ? (
                    <EyeOffIcon size={17} className="text-muted-foreground" />
                  ) : (
                    <EyeIcon size={17} className="text-muted-foreground" />
                  )}
                </Pressable>
              </View>
              {appleAccount && (
                <Text className="text-muted-foreground text-meta mt-2 leading-4">
                  This account signs in with Apple. If you never set a password for it, choose
                  Forgot password on the sign-in screen to set one.
                </Text>
              )}
              {!appleAccount && profile?.signsInWithGoogle && (
                <Text className="text-muted-foreground text-meta mt-2 leading-4">
                  This account signs in with Google. If you never set a password for it, choose
                  Forgot password on the sign-in screen to set one.
                </Text>
              )}
            </View>
          )}

          {closing === 'delete' && (
            <View className="mt-4">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2">
                Type DELETE to confirm
              </Text>
              <TextInput
                value={typedConfirm}
                onChangeText={setTypedConfirm}
                placeholder="DELETE"
                placeholderTextColor={placeholder}
                autoCapitalize="characters"
                autoCorrect={false}
                className="bg-card border border-input rounded-2xl px-4 py-3.5 text-foreground text-control"
              />
            </View>
          )}

          <View className="flex-row gap-3 mt-6">
            <Pressable
              onPress={dismissClosing}
              accessibilityRole="button"
              className="flex-1 bg-card rounded-2xl py-3.5 items-center active:scale-[0.97]"
            >
              <Text className="text-foreground text-control font-semibold">Cancel</Text>
            </Pressable>
            {closing === 'pause' ? (
              <Pressable
                onPress={confirmPause}
                disabled={!proofReady || disableAccount.isPending || askingApple}
                accessibilityRole="button"
                accessibilityState={{ disabled: !proofReady || disableAccount.isPending || askingApple }}
                className={`flex-1 rounded-2xl py-3.5 items-center active:scale-[0.97] ${
                  proofReady ? 'bg-action' : 'bg-muted'
                }`}
              >
                <Text
                  className={`text-control font-bold ${
                    proofReady ? 'text-action-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {askingApple
                    ? 'Confirming…'
                    : disableAccount.isPending
                      ? 'Pausing…'
                      : `Pause ${pauseDays} days`}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={confirmDelete}
                disabled={
                  !proofReady ||
                  typedConfirm !== 'DELETE' ||
                  deleteAccount.isPending ||
                  askingApple
                }
                accessibilityRole="button"
                accessibilityState={{
                  disabled:
                    !proofReady || typedConfirm !== 'DELETE' || deleteAccount.isPending || askingApple,
                }}
                className="flex-1 rounded-2xl py-3.5 items-center active:scale-[0.97]"
                style={{
                  backgroundColor:
                    proofReady && typedConfirm === 'DELETE' ? palette.destructiveSolid : undefined,
                }}
              >
                <Text
                  className={`text-control font-bold ${
                    proofReady && typedConfirm === 'DELETE'
                      ? 'text-destructive-foreground'
                      : 'text-muted-foreground'
                  }`}
                >
                  {askingApple
                    ? 'Confirming…'
                    : deleteAccount.isPending
                      ? 'Deleting…'
                      : 'Delete forever'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </BottomSheet>
    </SafeAreaView>
  );
}
