import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useAuth } from '@/src/hooks';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { Button, TextButton } from '@/components/Button';
import { FormField, FormHint, FormInput } from '@/components/Form';
import { goBackOr } from '@/components/ScreenHeader';
import { AuthFooter, AuthFooterLine, AuthFrame, AuthTitle } from '@/components/auth/AuthFrame';
import { clock, CodeBoxes, useCountdown } from '@/components/auth/AuthFields';
import { authErrorLine } from '@/components/auth/auth-error';

/** How long before another code can be asked for. One was sent on the way here. */
const RESEND_WAIT = 30;

export default function TwoFactorChallengeScreen() {
  // A code fetched from email, or a form half filled: see useHoldUpdates.
  useHoldUpdates();
  const params = useLocalSearchParams<{ challenge?: string; email?: string }>();
  const { completeTwoFactorSignIn, resendTwoFactorCode } = useAuth();
  const [code, setCode] = useState('');
  const [usingRecovery, setUsingRecovery] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // Asking again the second the screen opens sends two codes, and the first
  // to arrive is then the one that no longer works.
  const [wait, restartWait] = useCountdown(RESEND_WAIT, true);

  const normalized = code.trim();
  const canSubmit = usingRecovery
    ? normalized.replace(/[^A-Za-z2-7]/g, '').length >= 10
    : /^\d{6}$/.test(normalized);

  const submit = () => {
    // Go pressed twice used the code twice: the second attempt failed and
    // could burn the emailed code before the first answer arrived.
    if (!params.challenge || !canSubmit || completeTwoFactorSignIn.isPending) return;
    setError('');
    setNotice('');
    completeTwoFactorSignIn.mutate(
      { challengeToken: params.challenge, code: normalized },
      {
        onSuccess: () => router.replace('/(app)/(tabs)'),
        onError: (err) => setError(authErrorLine(err)),
      },
    );
  };

  const resend = () => {
    if (!params.challenge || wait > 0) return;
    setError('');
    setNotice('');
    resendTwoFactorCode.mutate(params.challenge, {
      onSuccess: () => {
        setNotice('A fresh code is on its way.');
        restartWait();
      },
      onError: (err) => setError(authErrorLine(err)),
    });
  };

  const onChangeCode = (value: string) => {
    setCode(
      usingRecovery
        ? value.toUpperCase()
        : value.replace(/\D/g, '').slice(0, 6),
    );
    setError('');
    setNotice('');
  };

  return (
    <AuthFrame
      // Back to where you came from (Apple, Google or the password form), with
      // what you typed still there; a fresh sign-in only when there is no way back.
      onBack={() => goBackOr('/sign-in')}
      backLabel="Return to sign in"
      footer={
        <AuthFooter>
          <Button
            size="lg"
            label="Verify"
            onPress={submit}
            disabled={!canSubmit || !params.challenge}
            busy={completeTwoFactorSignIn.isPending && 'Checking…'}
          />
          <AuthFooterLine lead="Not you?" action="Use another account" onPress={() => router.replace('/sign-in')} />
        </AuthFooter>
      }
    >
      <AuthTitle title={usingRecovery ? 'Use a recovery code' : 'Enter the code'}>
        {usingRecovery
          ? 'Enter one of the single-use codes you saved when you enabled two-factor authentication.'
          : `We emailed a 6-digit code${params.email ? ` to ${params.email}` : ' to your account email'}. It is good for ten minutes.`}
      </AuthTitle>

      {usingRecovery ? (
        <FormField label="Recovery code" hint={error || undefined} wrong={!!error}>
          <FormInput
            value={code}
            onChangeText={onChangeCode}
            onSubmitEditing={submit}
            placeholder="XXXX-XXXX-XXXX"
            keyboardType="default"
            autoCapitalize="characters"
            autoCorrect={false}
            textContentType="oneTimeCode"
            wrong={!!error}
          />
        </FormField>
      ) : (
        <View className="gap-2">
          <CodeBoxes
            value={code}
            onChangeText={onChangeCode}
            onSubmitEditing={submit}
            wrong={!!error}
            accessibilityLabel="Six-digit email code"
            autoFocus
          />
          {error ? <FormHint wrong>{error}</FormHint> : notice ? <FormHint>{notice}</FormHint> : null}
        </View>
      )}

      <View className="-mt-2">
        {!usingRecovery ? (
          <View className="flex-row items-center justify-between">
            <Text className="text-muted-foreground text-meta">Nothing arrived?</Text>
            <TextButton
              small
              label={wait > 0 ? `Send it again in ${clock(wait)}` : 'Send a new code'}
              onPress={resend}
              disabled={!params.challenge || wait > 0}
              busy={resendTwoFactorCode.isPending && 'Sending…'}
            />
          </View>
        ) : null}

        <TextButton
          label={usingRecovery ? 'Use an email code instead' : 'Use a recovery code'}
          onPress={() => {
            setUsingRecovery((value) => !value);
            setCode('');
            setError('');
            setNotice('');
          }}
          className="self-start"
        />
      </View>
    </AuthFrame>
  );
}
