import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useMutation } from '@tanstack/react-query';
import { MailWarningIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useAuth, useTheme } from '@/src/hooks';
import { authApi } from '@/src/api';
import { alertError, toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

cssInterop(MailWarningIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(XIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * Tells an unverified account why nothing will save.
 *
 * The API blocks every write with a 403 the moment verification is enforced.
 * The message it returns is clear, but it only arrives *after* someone has
 * written out a hire enquiry and pressed send — by which point the useful thing
 * is not an explanation, it is the resend button. The web app has had this
 * banner since verification shipped; the phone had nothing, so a blocked write
 * there was an alert with an OK button and no way forward.
 *
 * Dismissable, but it returns on the next launch — the block is still in force,
 * and pretending otherwise would be a lie.
 */
export function VerifyEmailBanner({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [dismissed, setDismissed] = useState(false);

  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(),
    onSuccess: () =>
      toast('Link sent. Check your inbox, and your spam folder.'),
    onError: (err: Error) =>
      alertError('Couldn’t send the link', err),
  });

  // `emailVerified` is absent on responses from an older API; treating that as
  // verified keeps the banner from appearing for everyone during a rollout.
  const showing = !!profile && profile.emailVerified === false && !dismissed;

  // The tree keeps one shape whether the banner shows or not, and the inset
  // object stays the same until it has to change. Returning the children bare
  // when hidden made React rebuild the whole app under it on dismiss.
  const below = useMemo(
    () => (showing ? { ...insets, top: 0 } : insets),
    [showing, insets],
  );

  return (
    <>
    {showing && profile ? (
      <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)}>
        <View
          className="flex-row items-center gap-2.5 pl-4 pr-1 pb-1.5 bg-warning/10"
          style={{ paddingTop: insets.top + 6 }}
        >
          <MailWarningIcon size={16} className="text-warning" />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-meta font-bold">
              Confirm your email to finish setting up
            </Text>
            <Text className="text-muted-foreground text-meta mt-0.5">
              We sent a link to {profile.email}.
            </Text>
          </View>
          {/* The warning token, not amber: white on amber was about 2:1. The ink
              is the background's, because the dark theme's warning is a light
              tone that white does not read on. */}
          <Pressable
            className="rounded-lg px-3 min-h-[36px] justify-center bg-warning active:opacity-60"
            style={{ opacity: resend.isPending ? 0.6 : 1 }}
            disabled={resend.isPending}
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => resend.mutate()}
          >
            {resend.isPending ? (
              <ActivityIndicator size="small" color={palette.background} />
            ) : (
              <Text className="text-background text-meta font-bold">Resend</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={() => setDismissed(true)}
            className="w-11 h-11 items-center justify-center active:opacity-60"
          >
            <XIcon size={16} className="text-muted-foreground" />
          </Pressable>
        </View>
      </Animated.View>
    ) : null}

    {/*
      The banner has already covered the notch, so the screens below must not
      pad for it again. Nearly every screen opens with `SafeAreaView
      edges={['top']}`, which reads its inset from this context — overriding
      `top` to 0 is what stops a second notch-height gap appearing under the
      banner. The other edges are passed through untouched, so the home
      indicator is still cleared at the bottom.
    */}
    <SafeAreaInsetsContext.Provider value={below}>{children}</SafeAreaInsetsContext.Provider>
    </>
  );
}
