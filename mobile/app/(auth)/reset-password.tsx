import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError, authApi } from '@/src/api';
import { CircleAlertIcon } from 'lucide-react-native';
import { errorLine } from '@/src/lib/say-error';
import { Button, TextButton } from '@/components/Button';
import { FormField, FormNotice } from '@/components/Form';
import { AuthFooter, AuthFrame, AuthTitle } from '@/components/auth/AuthFrame';
import { PasswordInput } from '@/components/auth/AuthFields';

/** Whether it was the link the server refused (used, or too old) and not the password. */
const isDeadLink = (err: unknown) => err instanceof ApiError && err.status === 400 && /\b(link|token)\b/i.test(err.message);

/**
 * Completes a password reset.
 *
 * Reached from the emailed link. The app registers the `virgo` scheme, so
 * `virgo://reset-password?token=…` opens here directly; the same link on the
 * web opens the browser version. Either way the token comes in as a query
 * param and is redeemed by the same endpoint.
 */
export default function ResetPasswordScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();

  const [password, setPassword] = useState('');
  // What is wrong with the password as typed, as opposed to what the server
  // refused: the first sits under the field, the second above the button.
  const [fieldError, setFieldError] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const reset = useMutation({
    mutationFn: () => authApi.resetPassword(token as string, password),
    onError: (err) => setErrorMsg(errorLine(err)),
  });

  // One field, with an eye. It was typed twice so a typo could be caught;
  // looking at it catches the same typo.
  const submit = () => {
    if (reset.isPending) return;
    setErrorMsg('');
    setFieldError('');
    if (password.length < 8) {
      setFieldError('Use at least 8 characters.');
      return;
    }
    reset.mutate();
  };

  // No token means the link was truncated, or somebody opened this screen
  // directly.
  if (!token) {
    return (
      <AuthFrame
        onBack={() => router.replace('/(auth)/sign-in')}
        footer={
          <AuthFooter>
            <Button size="lg" label="Request a new link" onPress={() => router.replace('/(auth)/forgot-password')} />
          </AuthFooter>
        }
      >
        <AuthTitle title="Link is incomplete">
          That link is missing its token. Open the whole link from the email, including everything after the
          question mark.
        </AuthTitle>
      </AuthFrame>
    );
  }

  // Nothing typed here can mend it, so the way on is a new one (board 388). It
  // was a notice over a button that failed the same way every time.
  if (isDeadLink(reset.error)) {
    return (
      <AuthFrame
        onBack={() => router.replace('/(auth)/sign-in')}
        footer={
          <AuthFooter>
            <Button size="lg" label="Request a new link" onPress={() => router.replace('/(auth)/forgot-password')} />
            <TextButton tone="quiet" label="Back to sign in" onPress={() => router.replace('/(auth)/sign-in')} />
          </AuthFooter>
        }
      >
        <AuthTitle title="This link no longer works">
          A reset link works once, and for a short time. Ask for a new one and open it from the newest email.
        </AuthTitle>
      </AuthFrame>
    );
  }

  if (reset.isSuccess) {
    return (
      <AuthFrame
        footer={
          <AuthFooter>
            <Button size="lg" label="Sign in" onPress={() => router.replace('/(auth)/sign-in')} />
          </AuthFooter>
        }
      >
        <AuthTitle title="Password changed">
          You can sign in with it now. Every other device has been signed out.
        </AuthTitle>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame
      onBack={() => router.replace('/(auth)/sign-in')}
      footer={
        <AuthFooter>
          {/* The connection or the server, not what was typed, so it is not
              hung on the field. */}
          {errorMsg ? (
            <FormNotice tone="error" icon={CircleAlertIcon} title="That did not save" body={errorMsg} />
          ) : null}
          <Button
            size="lg"
            label="Set new password"
            onPress={submit}
            disabled={password.length < 8}
            busy={reset.isPending && 'Saving…'}
          />
        </AuthFooter>
      }
    >
      <AuthTitle title="Choose a new password">Make it one you have not used here before.</AuthTitle>

      <FormField
        label="New password"
        hint={fieldError || 'At least 8 characters. Longer is stronger.'}
        wrong={!!fieldError}
      >
        <PasswordInput
          value={password}
          onChangeText={(next) => {
            setPassword(next);
            setFieldError('');
          }}
          placeholder="At least 8 characters"
          wrong={!!fieldError}
          autoFocus
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      </FormField>
    </AuthFrame>
  );
}
