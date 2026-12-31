import { useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Redirect, Stack, router, type ErrorBoundaryProps } from 'expo-router';
import { CloudOffIcon, RotateCwIcon } from 'lucide-react-native';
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
  Button,
  FinishSetupSheets,
  TextButton,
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
 * The forms that make or change something — everything the Create sheet opens,
 * and the settings of what it made. They rise from the bottom as modals and close with an X (FormHeader): making a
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
  'workspaces/[id]/edit',
  'workspaces/[id]/invite',
  'workspaces/[id]/member/[memberId]',
  'albums/create',
  'albums/upload',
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
  'chat/[id]/share-album',
  'chat/new',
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
    //
    // It looks as LoadFailed does, by hand: that one has no way to say it is
    // trying, nor a second way out.
    return (
      <View className="flex-1 items-center justify-center bg-background px-10">
        <CloudOffIcon size={30} color={palette.mutedForeground} />
        <Text accessibilityRole="header" className="text-foreground text-heading font-bold mt-3 text-center">
          Can’t reach the server
        </Text>
        <Text className="text-muted-foreground text-meta text-center mt-1.5">
          Check your connection and try again. You are still signed in.
        </Text>
        <Button
          tone="quiet"
          icon={RotateCwIcon}
          label="Try again"
          onPress={() => retrySession()}
          busy={isCheckingSession && 'Trying again…'}
          disabled={busy}
          className="mt-5"
        />
        <TextButton
          tone="quiet"
          label="Sign out"
          onPress={() => signOut.mutate()}
          busy={signOut.isPending && 'Signing out…'}
          disabled={busy}
          className="mt-2 px-3"
        />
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
      {/* Finish setting up (Round 6): one set of sheets for the whole signed-in
          app, opened by the Home banner, the pinned notification, Nearby and
          Apply. Nothing opens it by itself: an account missing a role or a
          city is asked, never stopped. */}
      <FinishSetupSheets />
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
                {/* "Your 2026": the clip, over whatever it was opened from. */}
                <Stack.Screen name="year" options={PHOTO_VIEWER_OPTIONS} />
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
