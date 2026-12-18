import { useEffect, useState } from 'react';
import { useAppleFinishing } from '@/src/lib/apple-sign-in';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { Redirect, Stack, router, usePathname, type ErrorBoundaryProps } from 'expo-router';
import {
  useAuth,
  useMessageAlerts,
  useRealtime,
  useNotificationRouting,
  usePushRegistration,
  useReminderNotifications,
  useReminders,
  useTheme,
} from '@/src/hooks';
import { PALETTES } from '@/theme';
import {
  RolesRequiredSheet,
  UploadRing,
  VerifyEmailBanner,
  VideoSurface,
} from '@/components';
import { useOutboxSender } from '@/src/hooks/useChat';
import { useChatUploadSender } from '@/src/lib/chat-uploads';
import { useMessageNotificationActions } from '@/src/lib/message-actions';
import { useMoneyOutboxSender } from '@/src/lib/money-outbox';
import { useEditsOutboxSender } from '@/src/lib/photo-edit/offline/edits-outbox';
import { usePendingSavesSender } from '@/src/lib/photo-edit/offline/pending-saves';
import { usePhoneMarksLoader } from '@/src/lib/photo-edit/phone/phone-marks';
import { useKeptAlbumsSync } from '@/src/lib/photo-edit/offline/kept-albums';
import { useComputerShootsSync } from '@/src/lib/photo-edit/offline/computer-shoots';
import { useApplePurchaseSync } from '@/src/lib/apple-purchases';
import { CrashScreen } from '@/components/CrashScreen';
import { AlbumAudioProvider } from '@/src/providers/AlbumAudioProvider';
import { VideoPlayerProvider } from '@/src/providers/VideoPlayerProvider';
import { WindowInsetsProvider } from '@/src/lib/window-insets';
import { AudioDock } from '@/components/AudioDock';
import { useAppIconBadge } from '@/src/lib/app-badge';

export const unstable_settings = {
  initialRouteName: '(tabs)',
};

/**
 * The forms that make something — everything the Create sheet opens. They
 * rise from the bottom as modals and close with an X (FormHeader): making a
 * thing is a task you finish or abandon, not a place you go further into.
 *
 * Full-screen rather than the card-style sheet iOS swipes away. These forms
 * have keyboards and unsaved typing in them: inside a card the keyboard
 * avoidance is measured against the wrong origin, and a stray downward swipe
 * would throw away a half-written job post.
 */
const CREATE_FORMS = [
  'showcase/new',
  'jobs/new',
  'workspaces/create',
  'albums/create',
  'schedule/create',
  'schedule/reminders/create',
  'money/new',
  'money/packages/new',
  'money/savings/new',
  'money/pay-methods/edit',
  'hire/[handle]',
  // A date planned in a chat, from the composer's +.
  'chat/[id]/plan-date',
  // Photos or a file from this phone, checked before they go.
  'chat/[id]/send-files',
  // Not a form, but held up to a client the same way: it rises over
  // whatever you were doing and closes with an X, back to it.
  'money/pay-methods/show',
] as const;

const CREATE_FORM_OPTIONS = {
  presentation: 'fullScreenModal',
  // Android has no modal presentation of its own; this is the same rise.
  animation: 'slide_from_bottom',
} as const;

const PHOTO_VIEWER_OPTIONS = {
  presentation: 'fullScreenModal',
  animation: 'fade',
} as const;

/**
 * Any signed-in screen that fails to draw lands here instead of closing the app.
 *
 * "Go to start" navigates first and retries second: this replaces the layout
 * but not the route, so a retry alone would draw the screen that just failed.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <CrashScreen
      error={error}
      onRetry={() => void retry()}
      onHome={() => {
        router.replace('/(app)/(tabs)');
        void retry();
      }}
    />
  );
}

/**
 * Auth gate for every protected screen.
 *
 * Previously this was a bare <Stack>, so nothing stopped an unauthenticated
 * user from landing on the home screen, and signing out left them sitting on a
 * screen they no longer had access to.
 *
 * Three distinct states, deliberately kept apart:
 *   resolving  -> splash. Rendering children first would flash private UI.
 *   signed out -> redirect. <Redirect>, not router.replace(), because
 *                 navigating during render updates the navigation container
 *                 mid-render.
 *   unreachable-> retry. A dropped connection is NOT proof of being signed
 *                 out; bouncing to login there would log people out whenever
 *                 the network hiccups.
 */
export default function AppLayout() {
  const {
    isAuthenticated,
    isLoading,
    isSessionError,
    isCheckingSession,
    retrySession,
    signOut,
  } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  // A new account made with Apple still owes its roles and address. Wherever
  // signing in landed it, it goes to those steps until they are done.
  const finishing = useAppleFinishing();
  const pathname = usePathname();
  useEffect(() => {
    if (finishing && isAuthenticated && pathname !== '/almost-there') {
      router.replace('/almost-there');
    }
  }, [finishing, isAuthenticated, pathname]);

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" color={palette.primary} />
      </View>
    );
  }

  if (isSessionError && !isAuthenticated) {
    // Retry used to give no sign it had been pressed: the request failed again
    // in a moment and the screen looked exactly as before. And there was no
    // way off this screen at all — someone who wanted a different account, or
    // whose server really was gone for good, could only uninstall.
    const busy = isCheckingSession || signOut.isPending;
    return (
      <View className="flex-1 items-center justify-center bg-background px-10">
        <Text className="text-foreground text-heading font-bold">Can’t reach the server</Text>
        <Text className="text-muted-foreground text-meta text-center mt-2">
          Check your connection and try again. You are still signed in.
        </Text>
        <Pressable
          onPress={() => retrySession()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ busy: isCheckingSession, disabled: busy }}
          className="mt-6 min-w-[140px] items-center bg-action rounded-2xl px-8 py-3.5 active:scale-[0.97]"
          style={{ opacity: signOut.isPending ? 0.5 : 1 }}
        >
          {isCheckingSession ? (
            <ActivityIndicator color={palette.actionForeground} />
          ) : (
            <Text className="text-action-foreground text-control font-bold">Retry</Text>
          )}
        </Pressable>
        <Pressable
          onPress={() => signOut.mutate()}
          disabled={busy}
          accessibilityRole="button"
          hitSlop={8}
          className="mt-4 px-4 py-2"
        >
          <Text className="text-muted-foreground text-meta font-semibold">
            {signOut.isPending ? 'Signing out…' : 'Sign out'}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!isAuthenticated) {
    return <Redirect href="/(auth)/welcome" />;
  }

  return (
    <>
      {/* Mounted here rather than on the schedule tab so alarms stay scheduled
          and messages announce themselves no matter which screen is showing. */}
      <NotificationServices />
      {/* Here rather than on a settings screen, so an account with no roles is
          asked wherever it lands rather than only if it goes looking. */}
      <RolesRequiredSheet />
      {/* Wraps the Stack rather than sitting beside it: when the banner shows
          it takes the top safe area, and it zeroes that inset for the screens
          underneath so they do not pad for the notch a second time. Renders
          its children untouched once the address is confirmed. */}
      <VideoPlayerProvider>
      <AlbumAudioProvider>
      {/* Above the banners: what a <Modal> reads, since it covers them. */}
      <WindowInsetsProvider>
        <VerifyEmailBanner>
          {/* Wraps the navigator, not AppTopBar, which renders on the six tab
              screens only — and nobody uploads from a tab. Every route into
              the upload screen is an album or a workspace, so this is the one
              placement where the indicator is on screen while it runs. It
              floats, so it takes no room from anything underneath. */}
          <UploadRing>
            {/* Inside UploadRing so the ring floats over a docked film too,
                and around the navigator so a film survives going back to the
                album. */}
            <VideoSurface>
              {/* Inside the film's surface, so a recording's strip sits above
                  a docked film rather than under it. */}
              <AudioDock>
              <Stack screenOptions={{ headerShown: false }}>
                {CREATE_FORMS.map((name) => (
                  <Stack.Screen key={name} name={name} options={CREATE_FORM_OPTIONS} />
                ))}
                {/* A chat photo, full screen: it fades up over the thread and back. */}
                <Stack.Screen name="chat/[id]/photo" options={PHOTO_VIEWER_OPTIONS} />
              </Stack>
              </AudioDock>
            </VideoSurface>
          </UploadRing>
        </VerifyEmailBanner>
      </WindowInsetsProvider>
      </AlbumAudioProvider>
      </VideoPlayerProvider>
    </>
  );
}

/**
 * Keeps device alarms in sync, registers for server push, routes notification
 * taps, and buzzes for messages that arrive while the app is open.
 *
 * A component rather than hooks in AppLayout because it must only run once the
 * user is authenticated — AppLayout returns early in three other states, and
 * hooks cannot be called conditionally.
 */
function NotificationServices() {
  const { user } = useAuth();
  // Upcoming and not done, soonest first. This was the 100 oldest, completed
  // and long past included, so from a busy account's hundredth reminder on the
  // new ones were never scheduled. Fixed at mount so the query key is stable;
  // anything that falls due during the session is skipped by the scheduler.
  const [dueFrom] = useState(() => new Date(Date.now() - 60_000).toISOString());
  const upcoming = useReminders({
    is_completed: false,
    due_from: dueFrom,
    orderBy: 'reminder_time',
    direction: 'asc',
    limit: 100,
  });
  const list = upcoming.reminders;

  useReminderNotifications(list, {
    ready: upcoming.isSuccess,
    // More exist than came back: nothing past the last one is known here.
    listThrough: upcoming.total > list.length ? (list[list.length - 1]?.reminder_time ?? null) : null,
  });
  usePushRegistration(user?.id ?? null);
  useNotificationRouting(true);
  useMessageAlerts(true);
  useRealtime(true);
  // The unread total on the home-screen icon, kept to what the app shows.
  useAppIconBadge(!!user?.id);
  // Messages written offline, or left unsent when the app closed, go out
  // whenever there is a connection again.
  useOutboxSender(user?.id);
  // Money entries logged with no signal, the same way.
  useMoneyOutboxSender(user?.id);
  // Photo edits made with no signal, saves that wait for the original, and
  // albums kept for offline editing (phone editor round 2, boards 218–220).
  useEditsOutboxSender(user?.id);
  usePendingSavesSender(user?.id);
  usePhoneMarksLoader(user?.id);
  useKeptAlbumsSync(user?.id);
  useComputerShootsSync(user?.id);
  // Photos and files sent in chats, whose bytes are still on this phone: they
  // carry on when the connection is back, and after the app was closed.
  useChatUploadSender(user?.id);
  // Reply, Mark as read and Mute under a message's notification: after the
  // outbox sender, which a reply goes through.
  useMessageNotificationActions(!!user?.id);
  // App Store purchases, renewals and restores reach the server even when the
  // app closed before it heard of them. Nothing outside iPhone builds with
  // the StoreKit module.
  useApplePurchaseSync(user?.id);

  return null;
}
