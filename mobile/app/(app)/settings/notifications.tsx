import { View, Text, ScrollView, Pressable, ActivityIndicator, Alert, AppState, Platform } from 'react-native';
import { AppSwitch } from '@/components/AppSwitch';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallback, useEffect, useState } from 'react';
import {
  Volume2Icon,
  VolumeXIcon,
  MessageCircleIcon,
  CalendarClockIcon,
  BellIcon,
  PlayIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  loadSoundPreference,
  playAlert,
  setSoundEnabled,
  type AlertSound,
} from '@/src/lib/sounds';
import {
  useAuth,
  useNotificationSettings,
  useTheme,
  useUpdateNotificationSetting,
} from '@/src/hooks';
import { api } from '@/src/api/client';
import {
  ensurePermissions,
  getPushRegistration,
  hasNotificationPermission,
  isPushTurnedOff,
  isRemotePushAvailable,
  setPushTurnedOff,
} from '@/src/lib/notifications';
import { toastError } from '@/src/lib/toast';
import type { NotificationSetting } from '@/src/api';
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
} from '@/src/lib/notification-categories';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES, type Palette } from '@/theme';

for (const Icon of [
  Volume2Icon, VolumeXIcon, MessageCircleIcon,
  CalendarClockIcon, BellIcon, PlayIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Which alerts reach you, and whether this phone takes push at all.
 *
 * This row existed on the settings list marked "soon" and went nowhere. It is
 * a real screen now, because a notification sound is the one setting people
 * look for the moment it annoys them — and a dead end at that moment is worse
 * than no row at all.
 */

const SOUNDS: { key: AlertSound; icon: typeof BellIcon; label: string; detail: string; tone: keyof Palette }[] = [
  {
    key: 'chat',
    icon: MessageCircleIcon,
    label: 'Messages',
    detail: 'Someone sends you a message',
    tone: 'info',
  },
  {
    key: 'event',
    icon: CalendarClockIcon,
    label: 'Upcoming events',
    detail: 'A reminder for a shoot that is about to start',
    tone: 'success',
  },
  {
    key: 'global',
    icon: BellIcon,
    label: 'Everything else',
    detail: 'Applications, invitations, bookings, replies',
    tone: 'primary',
  },
];

/**
 * How wide the Push and Email columns are. The headings, the switches and the
 * dashes all use it, so they line up.
 *
 * React Native sizes an iOS switch from the phone's own. That's 53pt before
 * iOS 26 and 65pt for iOS 26's glass switch. At 56, two glass switches in
 * one row overlapped. 72 fits the wide switch with a few points of air on
 * each side.
 */
const CHANNEL_COLUMN = 72;

/**
 * One cell of the table: a switch, "Always" where it cannot be turned off, or
 * a dash where that kind never travels on that channel — a switch there would
 * do nothing, and one that does nothing is a lie.
 */
function ChannelCell({
  row,
  channel,
  onChange,
  dimmed = false,
}: {
  row: NotificationSetting;
  channel: 'push' | 'email';
  onChange: (enabled: boolean) => void;
  /** Push while this phone takes none: still a setting, but nothing arrives. */
  dimmed?: boolean;
}) {
  const value = row[channel];
  return (
    <View style={{ width: CHANNEL_COLUMN, alignItems: 'center', opacity: dimmed ? 0.45 : 1 }}>
      {value === null ? (
        <Text className="text-muted-foreground text-meta" accessibilityLabel="Not sent">—</Text>
      ) : row.locked ? (
        <Text className="text-muted-foreground text-eyebrow font-semibold">Always</Text>
      ) : (
        <AppSwitch
          value={value}
          onValueChange={onChange}
          // On iOS, React Native pins a switch to the left of its box
          // (alignSelf: flex-start), so the cell's centring never reached it.
          style={{ alignSelf: 'center' }}
          accessibilityLabel={`${CATEGORY_LABELS[row.category]} by ${channel === 'push' ? 'push' : 'email'}`}
        />
      )}
    </View>
  );
}

/**
 * Which kinds of notification reach this phone and your inbox. Stored on the
 * account, so the web app's settings show the same switches.
 */
function WhatReachesYou({ pushOff }: { pushOff: boolean }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { settings, isLoading, loadFailed, refetch } = useNotificationSettings();
  const update = useUpdateNotificationSetting();

  const change = (row: NotificationSetting, channel: 'push' | 'email', next: boolean) =>
    update.mutate(
      { category: row.category, channel, enabled: next },
      { onError: () => Alert.alert('Couldn’t save that', 'Check your connection and try again.') },
    );

  return (
    <>
      <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mt-6 mb-2 ml-6">
        What reaches you
      </Text>
      <View className="px-5">
        <View
          className="bg-card rounded-2xl overflow-hidden"
          style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
        >
          {isLoading ? (
            <ActivityIndicator color={palette.primary} style={{ paddingVertical: 24 }} />
          ) : loadFailed ? (
            <Pressable onPress={() => refetch()} accessibilityRole="button" className="px-4 py-5 active:opacity-60">
              <Text className="text-foreground text-body font-semibold">Couldn’t load your settings</Text>
              <Text className="text-muted-foreground text-meta mt-0.5">Tap to try again.</Text>
            </Pressable>
          ) : (
            <>
              <View className="flex-row items-center px-4 pt-3 pb-1">
                <Text className="flex-1 text-muted-foreground text-eyebrow font-bold uppercase tracking-[1px]">
                  Kind
                </Text>
                <Text
                  style={{ width: CHANNEL_COLUMN, opacity: pushOff ? 0.45 : 1 }}
                  className="text-center text-muted-foreground text-eyebrow font-bold uppercase tracking-[1px]"
                >
                  Push
                </Text>
                <Text style={{ width: CHANNEL_COLUMN }} className="text-center text-muted-foreground text-eyebrow font-bold uppercase tracking-[1px]">
                  Email
                </Text>
              </View>
              {settings.map((row, index) => (
                <View
                  key={row.category}
                  className="flex-row items-center px-4 py-2.5"
                  style={index > 0 ? { borderTopWidth: 1, borderTopColor: `${palette.border}33` } : undefined}
                >
                  <View className="flex-1 pr-2">
                    <Text className="text-foreground text-body font-semibold">
                      {CATEGORY_LABELS[row.category]}
                    </Text>
                    <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                      {CATEGORY_DESCRIPTIONS[row.category]}
                    </Text>
                  </View>
                  <ChannelCell row={row} channel="push" dimmed={pushOff} onChange={(next) => change(row, 'push', next)} />
                  <ChannelCell row={row} channel="email" onChange={(next) => change(row, 'email', next)} />
                </View>
              ))}
            </>
          )}
        </View>
        <Text className="text-muted-foreground text-meta mt-3 ml-1 leading-5">
          Your notification list keeps everything for 90 days, whatever you switch
          off here. Only invitations, applications and enquiries are ever emailed.
        </Text>
      </View>
    </>
  );
}

/**
 * Whether this phone gets push for this account: allowed by the system, and
 * not switched off here. Read without asking for anything, and read again on
 * the way back from the phone's own settings.
 */
function usePushToThisPhone() {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const possible = isRemotePushAvailable();
  const [on, setOn] = useState<boolean | null>(null);
  /** Notifications allowed at all: without it the reminder alarms are silent too. */
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    const permitted = await hasNotificationPermission();
    setAllowed(permitted);
    if (!possible || !userId) {
      setOn(false);
      return;
    }
    setOn(!(await isPushTurnedOff(userId)) && permitted);
  }, [possible, userId]);

  useEffect(() => {
    void read();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void read();
    });
    return () => sub.remove();
  }, [read]);

  const toggle = async (next: boolean) => {
    if (!userId) return;
    setBusy(true);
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
        setAllowed(true);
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
        setOn(true);
        return;
      }

      // Without permission there is no token to forget, and asking for one
      // just to switch push off would be backwards.
      const registration = (await hasNotificationPermission()) ? await getPushRegistration() : null;
      if (registration) {
        await api.delete('/notifications/token', { body: { token: registration.token } });
      }
      // Only once the server has let go of the token: remembered first, a
      // failed delete would show Off while push kept arriving.
      await setPushTurnedOff(userId, true);
      setOn(false);
    } catch (err) {
      toastError('Couldn’t change notifications', err, () => void toggle(next));
    } finally {
      setBusy(false);
    }
  };

  return { possible, on, allowed, busy, toggle };
}

/**
 * "Push to this phone", first on the screen (board 302). It was a switch in
 * Privacy, so every switch here could be on while nothing arrived, and
 * nothing said so. While it is off the Push column is dimmed and this says
 * why. The reminder line only where notifications are allowed: reminders are
 * scheduled on the phone and ring with push off, but not without permission.
 */
function PushCard({ push }: { push: ReturnType<typeof usePushToThisPhone> }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const off = push.on === false;
  const state = !push.possible ? 'Not available on this phone' : push.on === null ? 'Checking…' : push.on ? 'On' : 'Off';
  return (
    <View className="px-5 mt-2">
      <View
        className={`bg-card rounded-2xl px-4 py-3.5 gap-2.5 ${off ? 'border-[1.5px] border-primary/40' : 'border border-border/40'}`}
      >
        <View className="flex-row items-center gap-3">
          <View className="w-9 h-9 rounded-xl bg-primary/10 items-center justify-center">
            <BellIcon size={17} color={palette.primary} />
          </View>
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-bold">Push to this phone</Text>
            <Text className="text-muted-foreground text-meta mt-0.5">{state}</Text>
          </View>
          {push.possible ? (
            push.on === null || push.busy ? (
              <View className="w-11 h-11 items-center justify-center">
                <ActivityIndicator size="small" color={palette.primary} />
              </View>
            ) : (
              <AppSwitch
                value={push.on}
                onValueChange={(next) => void push.toggle(next)}
                accessibilityLabel="Push to this phone"
              />
            )
          ) : null}
        </View>
        {off ? (
          <Text className="text-secondary-foreground text-meta leading-[18px]">
            {push.possible
              ? 'Nothing below reaches this phone until this is on.'
              : 'Push can’t reach this phone, so nothing below arrives here.'}
            {push.allowed ? ' Reminder alarms you set still ring.' : ''}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export default function NotificationSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [enabled, setEnabled] = useState(true);
  const [ready, setReady] = useState(false);
  const push = usePushToThisPhone();

  useEffect(() => {
    void loadSoundPreference().then((on) => {
      setEnabled(on);
      setReady(true);
    });
  }, []);

  const toggle = (next: boolean) => {
    setEnabled(next);
    void setSoundEnabled(next);
    // Plays the sound being switched on, because the only way to judge a
    // notification tone is to hear it. Nothing on switching off, which would
    // be a joke at the user's expense.
    if (next) playAlert('global');
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: Math.max(48, insets.bottom + 32) }}
      >
        <ScreenHeader title="Notification settings" />

        <PushCard push={push} />

        <WhatReachesYou pushOff={push.on === false} />

        <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mt-8 mb-2 ml-6">
          Sound
        </Text>

        <View className="px-5">
          <View
            className="bg-card rounded-2xl px-4 py-4 flex-row items-center gap-3"
            style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            <View
              style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: `${palette.primary}18`, alignItems: 'center', justifyContent: 'center' }}
            >
              {enabled ? (
                <Volume2Icon size={17} color={palette.primary} />
              ) : (
                <VolumeXIcon size={17} color={palette.primary} />
              )}
            </View>
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">Notification sound</Text>
              <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                {enabled
                  ? 'Plays while the app is open.'
                  : 'Notifications arrive silently.'}
              </Text>
            </View>
            <AppSwitch
              value={enabled}
              onValueChange={toggle}
              disabled={!ready}
            />
          </View>

          {/* Says what the switch does not: the phone's own controls still win,
              and nothing here can talk over them. Worth stating plainly, since
              "why is it silent" is the first thing somebody will ask. */}
          <Text className="text-muted-foreground text-meta mt-3 ml-1 leading-5">
            Your ringer switch and Do Not Disturb still come first — Virgo will
            not play over them. When the app is closed, notifications use the
            sound your device settings choose.
          </Text>
        </View>

        <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mt-8 mb-2 ml-6">
          The three sounds
        </Text>
        <View className="px-5 gap-3">
          {SOUNDS.map((item) => {
            const Icon = item.icon;
            const color = palette[item.tone];
            return (
              <Pressable
                key={item.key}
                // Tapping plays it. A list of names for sounds you cannot hear
                // is a list of nothing.
                onPress={() => playAlert(item.key)}
                disabled={!enabled}
                accessibilityRole="button"
                accessibilityHint="Plays the sound"
                accessibilityState={{ disabled: !enabled }}
                className={`bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3 active:scale-[0.98] ${enabled ? '' : 'opacity-50'}`}
                style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              >
                <View
                  style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: `${color}18`, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon size={15} color={color} />
                </View>
                <View className="flex-1">
                  <Text className="text-foreground text-body font-semibold">{item.label}</Text>
                  <Text className="text-muted-foreground text-meta mt-0.5 leading-4">
                    {item.detail}
                  </Text>
                </View>
                <PlayIcon size={15} className="text-muted-foreground" />
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
