import * as Device from 'expo-device';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import { Alert, Platform } from 'react-native';

/**
 * Device notifications for reminders.
 *
 * Two independent delivery paths, on purpose:
 *
 *   Local  — scheduled on the device for `reminder_time`. Fires with no network
 *            and no server, and is what makes the alarm toggle mean something.
 *            Still works in Expo Go.
 *   Remote — the API pushes at the due time, so a reminder still arrives if the
 *            app was reinstalled or is being used from another device. Requires
 *            a development build; Expo Go dropped remote push in SDK 53.
 *
 * Both carry `data.reminderId`, so a client receiving both for one reminder can
 * tell they are the same event.
 *
 * `expo-notifications` is loaded lazily rather than imported at the top of this
 * file. Importing it runs DevicePushTokenAutoRegistration, which registers a
 * push-token listener and — in Expo Go — logs a console.error about remote push
 * being unavailable. This module is reached from useAuth, so that fired on
 * every app start, before anything had asked for a notification.
 */

type NotificationsModule = typeof import('expo-notifications');

/**
 * The local-notification surface, imported without the package barrel.
 *
 * `expo-notifications/build/index` pulls in DevicePushTokenAutoRegistration,
 * which registers a push-token listener on load and, in Expo Go, logs a
 * console.error saying remote push was removed in SDK 53. None of the
 * submodules below reach that code, so scheduling still works in Expo Go and
 * says nothing — the warning is about remote push, which is genuinely
 * unavailable there and is loaded separately in `getPushRegistration`.
 */
type LocalApi = {
  setNotificationHandler: NotificationsModule['setNotificationHandler'];
  getPermissionsAsync: NotificationsModule['getPermissionsAsync'];
  requestPermissionsAsync: NotificationsModule['requestPermissionsAsync'];
  setNotificationChannelAsync: NotificationsModule['setNotificationChannelAsync'];
  scheduleNotificationAsync: NotificationsModule['scheduleNotificationAsync'];
  getAllScheduledNotificationsAsync: NotificationsModule['getAllScheduledNotificationsAsync'];
  cancelScheduledNotificationAsync: NotificationsModule['cancelScheduledNotificationAsync'];
  // Cancelling only removes something not yet shown. Taking a notification
  // that is already in the drawer back out needs this one, which is what an
  // upload finishing has to do to its own progress line.
  dismissNotificationAsync: NotificationsModule['dismissNotificationAsync'];
  // Optional, as below. Clears the drawer on signing out (forgetMessageActions).
  dismissAllNotificationsAsync?: NotificationsModule['dismissAllNotificationsAsync'];
  addNotificationResponseReceivedListener: NotificationsModule['addNotificationResponseReceivedListener'];
  getLastNotificationResponseAsync: NotificationsModule['getLastNotificationResponseAsync'];
  // The buttons under a message's notification (chat phase 5).
  setNotificationCategoryAsync: NotificationsModule['setNotificationCategoryAsync'];
  // Optional: the barrel fallback below may come from a version without it.
  clearLastNotificationResponse?: NotificationsModule['clearLastNotificationResponse'];
  AndroidImportance: NotificationsModule['AndroidImportance'];
  AndroidNotificationVisibility: NotificationsModule['AndroidNotificationVisibility'];
  SchedulableTriggerInputTypes: NotificationsModule['SchedulableTriggerInputTypes'];
};

let cached: LocalApi | null = null;
let handlerSet = false;

/**
 * Decides, for a notification arriving while the app is open, whether it
 * shows a banner and makes a sound; null for the defaults (both). Set by the
 * realtime hook, which knows which chat is on screen and which are muted.
 */
type ForegroundRule = (data: NotificationPayload | null) => { banner: boolean; sound: boolean } | null;
let foregroundRule: ForegroundRule | null = null;
export function setForegroundNotificationRule(rule: ForegroundRule | null): void {
  foregroundRule = rule;
}

/* eslint-disable @typescript-eslint/no-require-imports */
function loadNotifications(): LocalApi | null {
  if (cached) return cached;
  try {
    const perms = require('expo-notifications/build/NotificationPermissions');
    const channels = require('expo-notifications/build/setNotificationChannelAsync');
    const schedule = require('expo-notifications/build/scheduleNotificationAsync');
    const getAll = require('expo-notifications/build/getAllScheduledNotificationsAsync');
    const cancel = require('expo-notifications/build/cancelScheduledNotificationAsync');
    const dismiss = require('expo-notifications/build/dismissNotificationAsync');
    const dismissAll = require('expo-notifications/build/dismissAllNotificationsAsync');
    const handler = require('expo-notifications/build/NotificationsHandler');
    const types = require('expo-notifications/build/Notifications.types');
    const channelTypes = require('expo-notifications/build/NotificationChannelManager.types');
    // Taps only. This module imports the emitter and nothing token-related, so
    // it stays clear of DevicePushTokenAutoRegistration like the rest.
    const emitter = require('expo-notifications/build/NotificationsEmitter');
    const categories = require('expo-notifications/build/setNotificationCategoryAsync');

    cached = {
      setNotificationHandler: handler.setNotificationHandler,
      getPermissionsAsync: perms.getPermissionsAsync,
      requestPermissionsAsync: perms.requestPermissionsAsync,
      setNotificationChannelAsync: channels.default,
      scheduleNotificationAsync: schedule.default,
      getAllScheduledNotificationsAsync: getAll.default,
      cancelScheduledNotificationAsync: cancel.default,
      dismissNotificationAsync: dismiss.default,
      dismissAllNotificationsAsync: dismissAll.default,
      addNotificationResponseReceivedListener:
        emitter.addNotificationResponseReceivedListener,
      getLastNotificationResponseAsync: emitter.getLastNotificationResponseAsync,
      setNotificationCategoryAsync: categories.default,
      clearLastNotificationResponse: emitter.clearLastNotificationResponse,
      AndroidImportance: channelTypes.AndroidImportance,
      AndroidNotificationVisibility: channelTypes.AndroidNotificationVisibility,
      SchedulableTriggerInputTypes: types.SchedulableTriggerInputTypes,
    };
  } catch {
    // Deep imports are internal paths and could move between SDK versions, so
    // fall back to the barrel rather than losing notifications entirely. The
    // Expo Go warning is the cost, and only in that case.
    try {
      cached = require('expo-notifications') as unknown as LocalApi;
    } catch {
      return null;
    }
  }

  if (cached && !handlerSet) {
    handlerSet = true;
    // Shows the notification even while the app is in the foreground.
    cached.setNotificationHandler({
      handleNotification: async (notification) => {
        let decided: { banner: boolean; sound: boolean } | null = null;
        try {
          decided = foregroundRule?.(payloadOf({ notification })) ?? null;
        } catch {
          // The defaults are the safe answer: showing it.
        }
        return {
          shouldShowBanner: decided?.banner ?? true,
          shouldShowList: true,
          shouldPlaySound: decided?.sound ?? true,
          shouldSetBadge: false,
        };
      },
    });
  }

  return cached;
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** Marks our own scheduled notifications so a sync never touches others'. */
const VIRGO_TAG = 'virgo.reminder';

export interface SchedulableReminder {
  id: string;
  title: string;
  description: string | null;
  /** ISO timestamp. */
  reminder_time: string;
  is_alarm_enabled: boolean;
  has_push_notification: boolean;
  is_completed: boolean;
}

/**
 * How many to schedule at once. iOS keeps 64 pending local notifications and
 * silently drops the rest; a few are left for anything else the app schedules.
 */
const MAX_SCHEDULED = 60;

/** What a sync did: how many it scheduled, and how far ahead that reaches. */
export interface ReminderSync {
  scheduled: number;
  /** Null when every reminder it was given is scheduled. */
  coveredUntil: string | null;
}

/**
 * Android delivers nothing without a channel, and importance is fixed at
 * creation time — an existing channel cannot be made louder later, which is why
 * the alarm and the quiet reminder are separate channels rather than one.
 */
export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const N = loadNotifications();
  if (!N) return;

  await N.setNotificationChannelAsync('alarms', {
    name: 'Alarms',
    importance: N.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#B66A40',
    lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
  });

  await N.setNotificationChannelAsync('reminders', {
    name: 'Reminders',
    importance: N.AndroidImportance.DEFAULT,
    sound: null,
    lightColor: '#B66A40',
  });

  // Separate from 'reminders', which is deliberately silent and still. A chat
  // message should buzz, and importance cannot be raised on a channel that
  // already exists.
  await N.setNotificationChannelAsync('messages', {
    name: 'Messages',
    importance: N.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 120, 90, 120],
    lightColor: '#B66A40',
    // PRIVATE, not PUBLIC: the body is someone's message, and it should not be
    // readable over a shoulder on a locked screen.
    lockscreenVisibility: N.AndroidNotificationVisibility.PRIVATE,
  });

  // Invitations — to an event, a workspace, or a friendship — were going out
  // on 'reminders', which is silent by design. They arrived with no sound and
  // no buzz, so an invitation waiting on an answer looked like no notification
  // at all. They need to interrupt: somebody is waiting on a reply.
  await N.setNotificationChannelAsync('invitations', {
    name: 'Invitations',
    importance: N.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 150, 100, 150],
    lightColor: '#B66A40',
    lockscreenVisibility: N.AndroidNotificationVisibility.PRIVATE,
  });

  // Deliberately the quietest channel in the app. This one rewrites itself
  // every few percent while an upload runs, and a sound or a buzz on each of
  // those would be unbearable. LOW keeps it in the drawer without it ever
  // appearing as a banner over what someone is doing.
  await N.setNotificationChannelAsync('uploads', {
    name: 'Uploads',
    importance: N.AndroidImportance.LOW,
    sound: null,
    vibrationPattern: null,
    lightColor: '#B66A40',
  });

  // News about the app itself. Its own channel so it can be muted without
  // muting anything a person is waiting on, and quiet like 'reminders': an
  // update is worth knowing about, not worth a buzz. Created with every
  // registration (see getPushRegistration), because the server only pushes
  // announcements to devices that registered — so no announcement can arrive
  // on a phone that has not made this channel, which Android would not show.
  await N.setNotificationChannelAsync('updates', {
    name: 'App updates',
    importance: N.AndroidImportance.DEFAULT,
    sound: null,
    vibrationPattern: null,
    lightColor: '#B66A40',
  });
}

/** The one notification the upload queue owns, replaced rather than stacked. */
const UPLOAD_NOTIFICATION_ID = 'virgo-upload-progress';

/**
 * Writes the upload queue's line in the notification drawer.
 *
 * Re-scheduling under the same identifier replaces the previous one, so this
 * reads as a single line that keeps changing rather than one notification per
 * percent. The caller decides how often to call it; the channel above is what
 * makes a rewrite silent.
 *
 * Failure is swallowed. An upload should not stop because the drawer could not
 * be written to — the in-app progress is the real surface, and this is the copy
 * of it for when the app is not on screen.
 */
export async function showUploadProgress(
  title: string,
  body: string,
): Promise<void> {
  const N = loadNotifications();
  if (!N) return;

  // Neither of these was done, and both are required for anything to appear.
  // Without permission nothing posts at all; without the channel Android
  // accepts the call and drops the notification, silently — which is exactly
  // what "no indicator, even in the drawer" looked like.
  //
  // Asks nothing: these post while the app is in the background, and a
  // question about notifications appearing on the way back, out of nowhere,
  // is not the moment to ask it. Permission comes from the explainer or Privacy.
  if (!(await hasNotificationPermission())) return;
  await ensureChannels();

  try {
    await N.scheduleNotificationAsync({
      identifier: UPLOAD_NOTIFICATION_ID,
      content: {
        title,
        body,
        sound: null,
        // Android only. Keeps it out of the way of a swipe-to-dismiss while
        // the transfer is still going, the way a file manager's does.
        sticky: true,
        ...(Platform.OS === 'android' ? { channelId: 'uploads' } : {}),
      },
      trigger: null,
    });
  } catch {
    // See above.
  }
}

/** Takes the upload line back out of the drawer. */
export async function clearUploadProgress(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  try {
    // Both: one for a notification already shown, one for a scheduled write
    // that has not landed yet. Either alone leaves the line behind in a race.
    await N.dismissNotificationAsync(UPLOAD_NOTIFICATION_ID);
    await N.cancelScheduledNotificationAsync(UPLOAD_NOTIFICATION_ID);
  } catch {
    // See above.
  }
}

/**
 * Says how a finished batch went, once, after the progress line is gone.
 *
 * Its own identifier rather than the progress one: this should survive in the
 * drawer after the upload line is dismissed, which is the whole point of it.
 */
export async function showUploadFinished(
  title: string,
  body: string,
): Promise<void> {
  const N = loadNotifications();
  if (!N) return;

  // Neither of these was done, and both are required for anything to appear.
  // Without permission nothing posts at all; without the channel Android
  // accepts the call and drops the notification, silently — which is exactly
  // what "no indicator, even in the drawer" looked like.
  //
  // Asks nothing: these post while the app is in the background, and a
  // question about notifications appearing on the way back, out of nowhere,
  // is not the moment to ask it. Permission comes from the explainer or Privacy.
  if (!(await hasNotificationPermission())) return;
  await ensureChannels();

  try {
    await N.scheduleNotificationAsync({
      content: {
        title,
        body,
        ...(Platform.OS === 'android' ? { channelId: 'uploads' } : {}),
      },
      trigger: null,
    });
  } catch {
    // See above.
  }
}

/** When "Not now" was last chosen in the explainer below. */
const EXPLAINED_KEY = 'virgo.notifications.notNowAt';
/** How long "Not now" holds before the explainer may ask again. */
const NOT_NOW_MS = 7 * 24 * 60 * 60 * 1000;
let explaining: Promise<boolean> | null = null;

/**
 * Says what notifications are for before the system asks.
 *
 * The system prompt came up on first launch, over whatever was loading,
 * with nothing to say why — and on iOS it is asked once: a reflexive "Don't
 * Allow" there means no message, reminder or booking alert until somebody
 * finds the switch in Settings. This asks first, in the app's own words; the
 * system prompt only follows a yes, and "Not now" holds for a week.
 */
async function explainFirst(): Promise<boolean> {
  try {
    const at = Number(await AsyncStorage.getItem(EXPLAINED_KEY)) || 0;
    if (Date.now() - at < NOT_NOW_MS) return false;
  } catch {
    // Unreadable: ask.
  }
  explaining ??= new Promise<boolean>((resolve) => {
    Alert.alert(
      'Turn on notifications?',
      'Virgo uses them for new messages, reminders you set, bookings and replies from support. You can change this any time in Settings.',
      [
        {
          text: 'Not now',
          style: 'cancel',
          onPress: () => {
            void AsyncStorage.setItem(EXPLAINED_KEY, String(Date.now())).catch(() => {});
            resolve(false);
          },
        },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: false },
    );
  }).finally(() => {
    explaining = null;
  });
  return explaining;
}

/**
 * Requests permission, returning whether it was granted.
 *
 * Never re-prompts once the user has answered: iOS only shows the system
 * dialog once, so asking again is a silent no. Unless `explain` is false —
 * for a switch the person just turned on themselves — the system prompt is
 * preceded by explainFirst.
 */
export async function ensurePermissions({ explain = true }: { explain?: boolean } = {}): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;

  const existing = await N.getPermissionsAsync();
  if (existing.granted) return true;
  if (!existing.canAskAgain) return false;
  if (explain && !(await explainFirst())) return false;

  const asked = await N.requestPermissionsAsync({ ios: IOS_PERMISSIONS });
  return asked.granted;
}

/**
 * What the app asks iOS for.
 *
 * Badge included. It was asked for without, and iOS then ignores every badge
 * — the number a push carries and setBadgeCountAsync alike — so the icon could
 * never say anything was waiting, whatever the server or the app sent.
 */
const IOS_PERMISSIONS = { allowAlert: true, allowSound: true, allowBadge: true } as const;

let badgeAsked = false;

/**
 * Asks for the badge on a phone that allowed notifications without it.
 *
 * Every install before IOS_PERMISSIONS included the badge said yes to alerts
 * and sounds only. Asking again only ever adds the badge to what is already
 * allowed. Whether iOS grants it silently or leaves the Badges switch in
 * Settings for the person to turn on is iOS's decision; either way it never
 * asks about notifications a second time. Once per launch, and only for a
 * permission that is already granted — never the first prompt, which keeps
 * its explanation (ensurePermissions).
 */
export async function ensureBadgePermission(): Promise<void> {
  if (Platform.OS !== 'ios' || badgeAsked) return;
  badgeAsked = true;
  const N = loadNotifications();
  if (!N) return;
  try {
    const existing = await N.getPermissionsAsync();
    if (!existing.granted || existing.ios?.allowsBadge === true) return;
    await N.requestPermissionsAsync({ ios: IOS_PERMISSIONS });
  } catch {
    // The badge is a nicety; nothing else depends on it.
  }
}

type SetBadgeCount = NotificationsModule['setBadgeCountAsync'];
let setBadgeCountFn: SetBadgeCount | null | undefined;

/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * setBadgeCountAsync without the package barrel, for the same Expo Go reason
 * as loadNotifications. Its native half (ExpoBadgeModule) ships inside
 * expo-notifications, which every build already has: nothing new is native.
 */
function loadSetBadgeCount(): SetBadgeCount | null {
  if (setBadgeCountFn !== undefined) return setBadgeCountFn;
  try {
    setBadgeCountFn = require('expo-notifications/build/setBadgeCountAsync').default as SetBadgeCount;
  } catch {
    try {
      setBadgeCountFn = (require('expo-notifications') as NotificationsModule).setBadgeCountAsync;
    } catch {
      setBadgeCountFn = null;
    }
  }
  return setBadgeCountFn ?? null;
}
/* eslint-enable @typescript-eslint/no-require-imports */

/**
 * Puts a number on the app's home-screen icon; 0 takes it off.
 *
 * iOS only. Android is left exactly as it was: what a launcher does with a
 * badge varies by maker, and Android's own dot comes from the notifications
 * in the drawer. Never throws — without the badge permission iOS just says no.
 */
export async function setAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const set = loadSetBadgeCount();
  if (!set) return;
  try {
    await set(Math.max(0, Math.floor(count)));
  } catch {
    // Unavailable or refused: the in-app badges still say it.
  }
}

/**
 * Whether notifications are allowed, without asking.
 *
 * For showing state. ensurePermissions prompts, and a settings screen that
 * pops the system dialog just by being opened has asked at the worst moment.
 */
export async function hasNotificationPermission(): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    return (await N.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * "Push to this device" switched off, remembered on this device for this
 * account.
 *
 * The server forgets the token when push is turned off, but every launch
 * registers again, so without this the switch was back on by the next open.
 * Per account: whoever signs in on this phone next did not ask for silence.
 */
const pushOffKey = (userId: string) => `virgo.push.off.${userId}`;

export async function isPushTurnedOff(userId: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(pushOffKey(userId))) === '1';
  } catch {
    return false;
  }
}

export async function setPushTurnedOff(userId: string, off: boolean): Promise<void> {
  if (off) await AsyncStorage.setItem(pushOffKey(userId), '1');
  else await AsyncStorage.removeItem(pushOffKey(userId));
}

function isSchedulable(reminder: SchedulableReminder): boolean {
  if (reminder.is_completed) return false;
  // "Alarm" plays a sound and "Push notification" sends one; with both off the
  // reminder is not meant to interrupt at all. It was scheduled regardless.
  if (!reminder.is_alarm_enabled && !reminder.has_push_notification) return false;
  const when = new Date(reminder.reminder_time).getTime();
  // A trigger in the past fires immediately, which would ambush the user with
  // every overdue reminder the moment the app opens.
  return Number.isFinite(when) && when > Date.now();
}

/**
 * Makes the device's scheduled notifications match the given reminders.
 *
 * Reconciles rather than tracking notification ids: create, edit, complete and
 * delete all reduce to "the list changed", and a stored id would go stale on
 * reinstall or on a second device. Only notifications this app scheduled are
 * cancelled.
 *
 * Returns how many are now scheduled.
 */
export async function syncReminderNotifications(
  reminders: SchedulableReminder[],
  /**
   * The latest reminder_time the list reaches, when the list stopped at its
   * limit — nothing after it was given, so nothing after it is covered.
   */
  listThrough: string | null = null,
): Promise<ReminderSync | null> {
  const N = loadNotifications();
  if (!N) return null;
  // Asked only when there is something to alert for. The sync runs at
  // launch, and it put the explainer up on first launch for people with no
  // reminders at all.
  const alerting = reminders.some(
    (r) =>
      !r.is_completed &&
      (r.is_alarm_enabled || r.has_push_notification) &&
      Date.parse(r.reminder_time) > Date.now(),
  );
  if (!alerting && !(await hasNotificationPermission())) return null;
  if (!(await ensurePermissions())) return null;
  await ensureChannels();

  const scheduled = await N.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => (n.content.data as { tag?: string } | null)?.tag === VIRGO_TAG)
      .map((n) => N.cancelScheduledNotificationAsync(n.identifier)),
  );

  const due = reminders
    .filter(isSchedulable)
    .sort((a, b) => Date.parse(a.reminder_time) - Date.parse(b.reminder_time));
  const upcoming = due.slice(0, MAX_SCHEDULED);
  const capped = due.length > upcoming.length ? upcoming[upcoming.length - 1].reminder_time : null;
  const coveredUntil =
    capped && listThrough
      ? Date.parse(capped) < Date.parse(listThrough)
        ? capped
        : listThrough
      : (capped ?? listThrough);

  await Promise.all(
    upcoming.map((reminder) =>
      N.scheduleNotificationAsync({
        content: {
          title: reminder.title,
          body: reminder.description ?? 'Reminder',
          sound: reminder.is_alarm_enabled ? 'default' : undefined,
          data: { tag: VIRGO_TAG, reminderId: reminder.id, type: 'reminder' },
        },
        trigger: {
          type: N.SchedulableTriggerInputTypes.DATE,
          date: new Date(reminder.reminder_time),
          channelId: reminder.is_alarm_enabled ? 'alarms' : 'reminders',
        },
      }),
    ),
  );

  return { scheduled: upcoming.length, coveredUntil };
}

/**
 * Drops every reminder notification this app scheduled — used on sign-out.
 *
 * Never rejects. It is fired and forgotten on every way out of a session, so a
 * failure here was an unhandled rejection in the middle of signing out — and
 * on web, which cannot list scheduled notifications at all, it was every time.
 */
export async function clearReminderNotifications(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;

  try {
    const scheduled = await N.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .filter((n) => (n.content.data as { tag?: string } | null)?.tag === VIRGO_TAG)
        .map((n) => N.cancelScheduledNotificationAsync(n.identifier)),
    );
  } catch {
    // Nothing to do about it on the way out; the next sign-in reconciles.
  }
}

export interface PushRegistration {
  token: string;
  platform: 'ios' | 'android' | 'web';
  /**
   * This binary's version, so an update announcement is pushed only to the
   * phones it applies to — an OTA reaches exactly one version.
   */
  appVersion?: string;
}

/**
 * The last token this session obtained. Asked for on every reminder sync, and
 * each fresh request is a round trip to Expo; a token changes only on reinstall
 * or a permission reset, both of which start a new session.
 */
let lastRegistration: PushRegistration | null = null;

/**
 * Obtains an Expo push token for server-side delivery.
 *
 * Returns null rather than throwing whenever remote push is unavailable — on a
 * simulator, without an EAS project id, and in Expo Go, which dropped remote
 * push in SDK 53. The Expo Go check comes first and short-circuits before the
 * native module is even loaded, so the unavailable path costs nothing and logs
 * nothing. Local notifications are unaffected in all of those cases.
 */
export async function getPushRegistration(): Promise<PushRegistration | null> {
  if (lastRegistration) return lastRegistration;
  const registration = await requestPushRegistration();
  if (registration) lastRegistration = registration;
  return registration;
}

/**
 * This phone's push token, if it has one, without asking for anything.
 *
 * For signing out. A phone that never granted permission has no token on the
 * server to remove, and a permission prompt on the way out would be absurd.
 */
export async function knownPushToken(): Promise<string | null> {
  if (lastRegistration) return lastRegistration.token;
  if (!(await hasNotificationPermission())) return null;
  return (await getPushRegistration())?.token ?? null;
}

async function requestPushRegistration(): Promise<PushRegistration | null> {
  if (isRunningInExpoGo()) return null;
  if (!Device.isDevice) return null;

  // getExpoPushTokenAsync needs the EAS project id; without one it throws.
  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;
  if (!projectId) return null;

  if (!(await ensurePermissions())) return null;

  try {
    // The barrel, not the local-only surface: this is the one call that needs
    // the push machinery. Reached only outside Expo Go, where loading it is
    // silent and remote push actually works.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const N = require('expo-notifications') as NotificationsModule;
    const { data } = await N.getExpoPushTokenAsync({ projectId });
    // Before the token is handed over, not after: the server pushes update
    // announcements on the 'updates' channel, and only to devices that
    // registered with a version. Creating the channels here is what makes
    // "reported a version" imply "has the channel".
    //
    // If that fails, the device still registers — just without a version, so
    // messages and reminders keep arriving and only the announcements it could
    // not display are withheld. Failing the whole registration instead would
    // have cost every other push for the sake of one channel.
    const channelsReady = await ensureChannels().then(
      () => true,
      () => false,
    );
    // Reply, Mark as read and Mute under a message. Best effort: without
    // them a message's notification still arrives, just without buttons.
    await ensureMessageCategory().catch(() => undefined);
    const appVersion = channelsReady ? Constants.expoConfig?.version : undefined;
    return {
      token: data,
      platform:
        Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
      ...(appVersion ? { appVersion } : {}),
    };
  } catch {
    return null;
  }
}

/** True when remote push cannot work here, so the UI can say why. */
export function isRemotePushAvailable(): boolean {
  return !isRunningInExpoGo() && Device.isDevice;
}

/** What a notification's `data` carries, for routing a tap. */
export interface NotificationPayload {
  type?:
    | 'message'
    | 'reminder'
    | 'friend_request'
    | 'friend_accepted'
    | 'collaborator_invite'
    | 'collaborator_response'
    | 'event_invite'
    | 'event_response'
    | 'event_updated'
    | 'hire_enquiry'
    | 'hire_response'
    | 'job_application'
    | 'job_response'
    | 'client_picks'
    /** An update announcement for this app. */
    | 'app-update'
    /** News from Virgo, broadcast from the console. */
    | 'announcement'
    | 'booking'
    | 'support_reply'
    | 'billing'
    | 'retention'
    | string;
  conversationId?: string;
  /** For 'message': the message itself. */
  messageId?: string;
  albumId?: string;
  reminderId?: string;
  eventId?: string;
  workspaceId?: string;
  fromUserId?: string;
  bookingId?: string;
  /** For 'money': the package a payment due or late is toward. */
  packageId?: string;
  /** For 'money': the month a recap is for, YYYY-MM; it opens Insights there. */
  recap?: string;
  /** For 'money': a way clients pay was added, changed or removed; it opens them. */
  payMethods?: boolean;
  /** For 'job_application': the post it is on, opened with its applicants. */
  postId?: string;
  /** The stored notification this push is, to mark read when it is opened. */
  notificationId?: string;
  /** For 'support_reply': the request that was answered. */
  ticketId?: string;
  /** A reward; sent with no type at all. */
  promoId?: string;
  /** For 'app-update': the announcement, and what to open from it. */
  updateId?: string;
  /** For 'announcement': the broadcast it came from. */
  broadcastId?: string;
  url?: string;
}

// ─── Buttons under a message (chat phase 5) ─────────────────────────────────

/**
 * The category the server sends a message's push under. The same string is
 * MESSAGE_PUSH_CATEGORY in api/src/messages/messages.service.ts. An app that
 * never registered it shows the notification without buttons.
 */
export const MESSAGE_CATEGORY = 'chat-message';

export const MESSAGE_ACTIONS = {
  reply: 'chat-reply',
  read: 'chat-read',
  mute: 'chat-mute-hour',
} as const;

export type MessageActionKind = keyof typeof MESSAGE_ACTIONS;

/** A button under a message's notification, pressed. */
export interface MessageAction {
  kind: MessageActionKind;
  conversationId: string;
  messageId: string | null;
  /** What was typed into Reply. Empty for the other two. */
  text: string;
  /** The notification, to take it away once done. */
  notificationId: string | null;
}

/**
 * Registers Reply, Mark as read and Mute for 1 hour.
 *
 * Reply sends from the notification without opening the app, as the board
 * draws it. On iPhone the app is woken in the background to send it. The
 * Android builds people have cannot run any of the app's code for a button
 * while the app is closed, so a reply typed there would be lost: on Android,
 * Reply opens the app to send it, and the chat with it. Mark as read and
 * Mute stay in the background on both; if the app is closed on Android they
 * do nothing and the notification stays, which says so.
 *
 * Nothing asks to unlock: as with Messages, iOS's own setting decides
 * whether replies can be typed on the lock screen.
 */
export async function ensureMessageCategory(): Promise<void> {
  const N = loadNotifications();
  if (!N || Platform.OS === 'web') return;
  await N.setNotificationCategoryAsync(MESSAGE_CATEGORY, [
    {
      identifier: MESSAGE_ACTIONS.reply,
      buttonTitle: 'Reply',
      textInput: { submitButtonTitle: 'Send', placeholder: 'Reply' },
      options: { opensAppToForeground: Platform.OS === 'android' },
    },
    {
      identifier: MESSAGE_ACTIONS.read,
      buttonTitle: 'Mark as read',
      options: { opensAppToForeground: false },
    },
    {
      identifier: MESSAGE_ACTIONS.mute,
      buttonTitle: 'Mute for 1 hour',
      options: { opensAppToForeground: false },
    },
  ]);
}

/** Takes a notification out of the drawer once its button has been acted on. */
export async function dismissNotification(id: string | null): Promise<void> {
  if (!id) return;
  try {
    await loadNotifications()?.dismissNotificationAsync(id);
  } catch {
    // Already gone.
  }
}

/** A button pressed before anyone was listening (a cold start), waiting for them. */
const pendingActions: MessageAction[] = [];
let actionHandler: ((action: MessageAction) => void) | null = null;

/**
 * For signing out: the account's notifications leave the drawer, and a button
 * pressed under one that is still waiting is dropped.
 *
 * Reply, Mark as read and Mute run as whoever is signed in when they are
 * handled. Left in the drawer, a message to the last account could be replied
 * to or muted as the next one. Never rejects.
 */
export function forgetMessageActions(): void {
  pendingActions.length = 0;
  const N = loadNotifications();
  if (!N || Platform.OS === 'web') return;
  try {
    void N.dismissAllNotificationsAsync?.().catch(() => {});
  } catch {
    // Nothing to do about it on the way out.
  }
}

/**
 * Calls back for each button pressed under a message's notification,
 * including ones pressed before this was set up. Returns an unsubscribe.
 */
export function onMessageAction(handle: (action: MessageAction) => void): () => void {
  actionHandler = handle;
  for (const action of pendingActions.splice(0)) handle(action);
  return () => {
    if (actionHandler === handle) actionHandler = null;
  };
}

function messageActionOf(response: unknown): MessageAction | null {
  const r = response as {
    actionIdentifier?: string;
    userText?: string;
    notification?: { request?: { identifier?: string } };
  };
  const kind = (Object.keys(MESSAGE_ACTIONS) as MessageActionKind[]).find(
    (k) => MESSAGE_ACTIONS[k] === r?.actionIdentifier,
  );
  if (!kind) return null;
  const payload = payloadOf(response);
  if (!payload?.conversationId) return null;
  return {
    kind,
    conversationId: payload.conversationId,
    messageId: typeof payload.messageId === 'string' ? payload.messageId : null,
    text: typeof r.userText === 'string' ? r.userText : '',
    notificationId: r.notification?.request?.identifier ?? null,
  };
}

/**
 * Taps already acted on, by notification id.
 *
 * getLastNotificationResponseAsync keeps answering with the same tap for as
 * long as the process lives. The listener below is set up each time the
 * signed-in layout mounts — after signing out and back in, after the "can't
 * reach the server" screen — and each time it opened the last notification
 * tapped again, hours later, for whichever account was now signed in.
 */
const handledTaps = new Set<string>();

function tapId(response: unknown): string | null {
  const r = response as {
    actionIdentifier?: string;
    notification?: { request?: { identifier?: string } };
  };
  const id = r?.notification?.request?.identifier;
  return id ? `${id}:${r.actionIdentifier ?? ''}` : null;
}

function payloadOf(response: unknown): NotificationPayload | null {
  const data = (
    response as {
      notification?: { request?: { content?: { data?: NotificationPayload } } };
    }
  )?.notification?.request?.content?.data;
  return data ?? null;
}

/**
 * Calls back when a notification is tapped, including the one that launched
 * the app from cold.
 *
 * The cold-start case is separate because the listener is registered after the
 * tap already happened — without `getLastNotificationResponseAsync` the app
 * would open on the home screen having ignored what the user actually tapped.
 *
 * Returns an unsubscribe function.
 */
export function onNotificationTap(
  handle: (payload: NotificationPayload) => void,
): () => void {
  const N = loadNotifications();
  if (!N) return () => {};

  let cancelled = false;

  const act = (response: unknown) => {
    const id = tapId(response);
    if (id) {
      if (handledTaps.has(id)) return;
      handledTaps.add(id);
    }
    // Belt and braces for the set, which a new process starts without.
    try {
      N.clearLastNotificationResponse?.();
    } catch {
      // Not every platform keeps one.
    }
    // A button under a message is not a tap on it: Mark as read must not
    // open the chat it marked.
    const action = messageActionOf(response);
    if (action) {
      if (actionHandler) actionHandler(action);
      else pendingActions.push(action);
      return;
    }
    const payload = payloadOf(response);
    if (payload) handle(payload);
  };

  void N.getLastNotificationResponseAsync()
    .then((last) => {
      if (cancelled || !last) return;
      act(last);
    })
    .catch(() => {
      // A missing launch response is normal; nothing to recover from.
    });

  const sub = N.addNotificationResponseReceivedListener(act);

  return () => {
    cancelled = true;
    sub.remove();
  };
}

/**
 * A short buzz for a message that arrived while the app is open.
 *
 * The notification channel covers the background case, but a foreground
 * message never reaches it — polling puts the message on screen with no
 * system notification at all, so the feedback has to be triggered here.
 *
 * Haptics is loaded lazily and failures are swallowed: a device without a
 * vibrator, or web, should cost nothing and break nothing.
 */
export async function buzzForMessage(): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Haptics = require('expo-haptics') as typeof import('expo-haptics');
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // No vibrator, no permission, or web — silence is an acceptable fallback.
  }
}
