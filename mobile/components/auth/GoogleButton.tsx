import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { CircleAlertIcon } from 'lucide-react-native';
import type { GoogleSignInClaim } from '@/src/api';
import { useAuth, useTheme } from '@/src/hooks';
import { FormNotice } from '@/components/Form';
import { authErrorLine } from '@/components/auth/auth-error';
import { askGoogle, googleSignInAvailable, lastGoogleAnswer } from '@/src/lib/google-sign-in';

/** Google's "G", in its own four colours, as its branding guidelines ask. */
function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

/**
 * "Continue with Google".
 *
 * Google's button as its guidelines draw it: the "G" and its words, on white
 * with a grey edge in the light and on near-black in the dark. Sized to sit
 * with Apple's in the footer, 52 high with the same corner.
 *
 * Draws nothing until the API says it signs in with Google, so the screens
 * that hold it need no condition. See src/lib/google-sign-in.ts for the trip.
 */
export function GoogleButton() {
  const { signInWithGoogle } = useAuth();
  const { isDark } = useTheme();
  // Null while the server is asked; its room is kept meanwhile unless the
  // last answer was no, so Sign in does not jump when it comes (board 281).
  const [available, setAvailable] = useState<boolean | null>(null);
  const [guess, setGuess] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    void lastGoogleAnswer().then((last) => {
      if (alive) setGuess(last);
    });
    googleSignInAvailable().then((yes) => {
      if (alive) setAvailable(yes);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (available === null) return guess === false ? null : <View style={{ height: 52 }} />;
  if (!available) return null;

  const busy = asking || signInWithGoogle.isPending;

  /** The session for an answered sign-in; a pause is offered back, as a password's is. */
  const claim = async (input: GoogleSignInClaim) => {
    try {
      const result = await signInWithGoogle.mutateAsync(input);
      if ('twoFactorRequired' in result) {
        router.push({
          pathname: '/two-factor-challenge',
          params: { challenge: result.challengeToken, email: result.email },
        });
      }
      // Otherwise the session is set and the signed-out screens redirect on
      // their own; a new account is sent on to "Almost there" by the layout.
    } catch (err: any) {
      if (err?.code === 'ACCOUNT_DISABLED' && !input.unpause) {
        Alert.alert(
          'This account is paused',
          `${err?.reason || 'You paused this account.'} Unpause it now and sign in?`,
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Unpause and sign in', onPress: () => void claim({ ...input, unpause: true }) },
          ],
        );
        return;
      }
      setError(authErrorLine(err));
    }
  };

  const press = async () => {
    if (busy) return;
    setError('');
    setAsking(true);
    try {
      const answered = await askGoogle();
      // Closed Google's sheet: nothing to say.
      if (!answered) return;
      await claim(answered);
    } catch (err) {
      setError(authErrorLine(err));
    } finally {
      setAsking(false);
    }
  };

  return (
    <View className="gap-3">
      {error ? (
        <FormNotice tone="error" icon={CircleAlertIcon} title="That did not go through" body={error} />
      ) : null}
      <Pressable
        onPress={press}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        accessibilityState={{ busy, disabled: busy }}
        // Classes for the shape, the app's Button's: this Pressable takes a
        // plain style, not a function of the press.
        className="h-[52px] w-full rounded-[14px] border flex-row items-center justify-center gap-2.5 active:opacity-60"
        style={{
          borderColor: isDark ? '#8E918F' : '#747775',
          backgroundColor: isDark ? '#131314' : '#FFFFFF',
          opacity: busy ? 0.6 : undefined,
        }}
      >
        {busy ? (
          <ActivityIndicator size="small" color={isDark ? '#E3E3E3' : '#1F1F1F'} />
        ) : (
          <GoogleMark />
        )}
        <Text style={{ fontSize: 17, fontWeight: '500', color: isDark ? '#E3E3E3' : '#1F1F1F' }}>
          Continue with Google
        </Text>
      </Pressable>
    </View>
  );
}
