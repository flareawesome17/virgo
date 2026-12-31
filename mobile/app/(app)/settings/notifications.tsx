import { View, Text, ScrollView, AppState, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useState } from 'react';
import {
  Volume2Icon,
  VolumeXIcon,
  MessageCircleIcon,
  CalendarClockIcon,
  BellIcon,
  PlayIcon,
} from 'lucide-react-native';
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
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import type { NotificationSetting } from '@/src/api';
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
} from '@/src/lib/notification-categories';
import { AppSwitch } from '@/components/AppSwitch';
import { FormCard, FormSwitchRow } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { PALETTES } from '@/theme';

/**
 * Which alerts reach you, and whether this phone takes push at all.
 *
 * This row existed on the settings list marked "soon" and went nowhere. It is
 * a real screen now, because a notification sound is the one setting people
 * look for the moment it annoys them — and a dead end at that moment is worse
 * than no row at all.
 */

const SOUNDS: { key: AlertSound; icon: typeof BellIcon; label: string; detail: string }[] = [
  {
    key: 'chat',
    icon: MessageCircleIcon,
    label: 'Messages',
    detail: 'Someone sends you a message',
  },
  {
    key: 'event',
    icon: CalendarClockIcon,
    label: 'Upcoming events',
    detail: 'A reminder for a shoot that is about to start',
  },
  {
    key: 'global',
    icon: BellIcon,
    label: 'Everything else',
    detail: 'Applications, invitations, bookings, replies',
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
 *
 * Only the switch dims, never the words: at half strength they could not be
 * read.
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
    <View style={{ width: CHANNEL_COLUMN, alignItems: 'center' }}>
      {value === null ? (
        <Text className="text-muted-foreground text-meta" accessibilityLabel="Not sent">—</Text>
      ) : row.locked ? (
        <Text className="text-muted-foreground text-meta font-semibold">Always</Text>
      ) : (
        <AppSwitch
          value={value}
          onValueChange={onChange}
          // On iOS, React Native pins a switch to the left of its box
          // (alignSelf: flex-start), so the cell's centring never reached it.
          style={{ alignSelf: 'center', opacity: dimmed ? 0.5 : 1 }}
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
  const { settings, isLoading, loadFailed, refetch } = useNotificationSettings();
  const update = useUpdateNotificationSetting();

  const change = (row: NotificationSetting, channel: 'push' | 'email', next: boolean) =>
    update.mutate(
      { category: row.category, channel, enabled: next },
      { onError: (err) => toastError('Couldn’t save that', err, () => change(row, channel, next)) },
    );

  return (
    <View className="gap-2">
      <SectionHeading>What reaches you</SectionHeading>
      {isLoading ? (
        // The skeleton keeps a page's margin; it is inside one here.
        <View className="-mx-5 -mt-3">
          <CardListSkeleton />
        </View>
      ) : (
        <FormCard>
          {loadFailed ? (
            <LoadFailed what="your settings" onRetry={() => refetch()} compact />
          ) : (
            <>
              <View className="flex-row items-center px-4 pt-3 pb-1">
                <Text className="flex-1 text-muted-foreground text-meta font-semibold">Kind</Text>
                <Text style={{ width: CHANNEL_COLUMN }} className="text-center text-muted-foreground text-meta font-semibold">
                  Push
                </Text>
                <Text style={{ width: CHANNEL_COLUMN }} className="text-center text-muted-foreground text-meta font-semibold">
                  Email
                </Text>
              </View>
              {settings.map((row, index) => (
                <View
                  key={row.category}
                  className={`min-h-[52px] flex-row items-center px-4 py-2.5 ${index > 0 ? 'border-t border-border/40' : ''}`}
                >
                  <View className="flex-1 pr-2">
                    <Text className="text-foreground text-body font-semibold">
                      {CATEGORY_LABELS[row.category]}
                    </Text>
                    <Text className="text-muted-foreground text-meta">
                      {CATEGORY_DESCRIPTIONS[row.category]}
                    </Text>
                  </View>
                  <ChannelCell row={row} channel="push" dimmed={pushOff} onChange={(next) => change(row, 'push', next)} />
                  <ChannelCell row={row} channel="email" onChange={(next) => change(row, 'email', next)} />
                </View>
              ))}
            </>
          )}
        </FormCard>
      )}
      <Text className="text-muted-foreground text-meta">
        Your notification list keeps everything for 90 days, whatever you switch
        off here. Emails about your account and its security are always sent.
      </Text>
    </View>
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
          toast({
            text: `Notifications are off. Turn them on for Virgo in your ${Platform.OS === 'ios' ? 'iOS' : 'Android'} settings, then try again.`,
            icon: 'failed',
          });
          return;
        }
        setAllowed(true);
        const registration = await getPushRegistration();
        if (!registration) {
          toast({
            text: 'Push notifications are not available on this device. Reminders still go off on this phone.',
            icon: 'failed',
          });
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
  const off = push.on === false;
  const state = !push.possible ? 'Not available on this phone' : push.on === null ? 'Checking…' : push.on ? 'On' : 'Off';
  const working = push.possible && (push.on === null || push.busy);
  return (
    <FormCard>
      {push.possible ? (
        <FormSwitchRow
          first
          icon={BellIcon}
          label="Push to this phone"
          hint={state}
          value={!!push.on}
          busy={working}
          onValueChange={(next) => void push.toggle(next)}
        />
      ) : (
        <ListRow first icon={BellIcon} title="Push to this phone" note={state} />
      )}
      {off ? (
        <Text className="text-secondary-foreground text-meta px-4 pb-3.5">
          {push.possible
            ? 'Nothing below reaches this phone until this is on.'
            : 'Push can’t reach this phone, so nothing below arrives here.'}
          {push.allowed ? ' Reminder alarms you set still ring.' : ''}
        </Text>
      ) : null}
    </FormCard>
  );
}

export default function NotificationSettingsScreen() {
  const bottom = usePageBottom();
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
      <ScreenHeader title="Notification settings" />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: bottom,
          gap: SECTION_GAP,
        }}
      >
        <PushCard push={push} />

        <WhatReachesYou pushOff={push.on === false} />

        <View className="gap-2">
          <SectionHeading>Sound</SectionHeading>
          <FormCard>
            <FormSwitchRow
              first
              icon={enabled ? Volume2Icon : VolumeXIcon}
              label="Notification sound"
              hint={enabled ? 'Plays while the app is open.' : 'Notifications arrive silently.'}
              value={enabled}
              onValueChange={toggle}
              disabled={!ready}
            />
          </FormCard>
          {/* Says what the switch does not: the phone's own controls still win,
              and nothing here can talk over them. Worth stating plainly, since
              "why is it silent" is the first thing somebody will ask. */}
          <Text className="text-muted-foreground text-meta">
            Your ringer switch and Do Not Disturb still come first — Virgo will
            not play over them. When the app is closed, notifications use the
            sound your device settings choose.
          </Text>
        </View>

        <View className="gap-2">
          <SectionHeading>The three sounds</SectionHeading>
          <FormCard>
            {SOUNDS.map((item, i) => (
              <ListRow
                key={item.key}
                first={i === 0}
                icon={item.icon}
                title={item.label}
                note={item.detail}
                // Tapping plays it. A list of names for sounds you cannot hear
                // is a list of nothing. With the sound off there is nothing to
                // play, so the row is a plain line, at full strength to read,
                // rather than a button faded to half.
                onPress={enabled ? () => playAlert(item.key) : undefined}
                accessibilityHint="Plays the sound"
                trailing={enabled ? <PlayIcon size={16} color={palette.mutedForeground} /> : undefined}
              />
            ))}
          </FormCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
