import { Text } from 'react-native';
import { router } from 'expo-router';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { authApi } from '@/src/api';
import { CircleAlertIcon } from 'lucide-react-native';
import { errorLine } from '@/src/lib/say-error';
import { Button, TextButton } from '@/components/Button';
import { FormField, FormInput, FormNotice } from '@/components/Form';
import { goBackOr } from '@/components/ScreenHeader';
import { AuthFooter, AuthFooterLine, AuthFrame, AuthTitle } from '@/components/auth/AuthFrame';

export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  /**
   * This screen used to await a 1500ms sleep and claim success — no email was
   * ever sent. It now calls the real endpoint.
   *
   * The server answers identically whether or not the address has an account,
   * so the confirmation below must not imply one exists.
   */
  const request = useMutation({
    mutationFn: (address: string) => authApi.forgotPassword(address),
    onSuccess: () => setSent(true),
    onError: (err) => setErrorMsg(errorLine(err)),
  });

  const loading = request.isPending;
  const canSend = email.trim().length > 0;

  const handleSend = () => {
    if (!canSend || loading) return;
    setErrorMsg('');
    request.mutate(email.trim());
  };

  const goBack = () => goBackOr('/sign-in');

  const signInLine = (
    <AuthFooterLine lead="Remembered it?" action="Sign in" onPress={() => router.replace('/sign-in')} />
  );

  if (sent) {
    return (
      <AuthFrame onBack={goBack} footer={<AuthFooter>{signInLine}</AuthFooter>}>
        <AuthTitle title="Check your email">
          If an account exists for <Text className="text-foreground font-semibold">{email}</Text>, we’ve sent a
          password reset link.
        </AuthTitle>
        <TextButton
          label="Try a different email"
          onPress={() => { setSent(false); setEmail(''); }}
          className="self-start -my-2"
        />
      </AuthFrame>
    );
  }

  return (
    <AuthFrame
      onBack={goBack}
      footer={
        <AuthFooter>
          {/* Not under the field: the server never says an address is wrong
              (see above), so what fails here is the sending, not the typing. */}
          {errorMsg ? (
            <FormNotice tone="error" icon={CircleAlertIcon} title="That did not send" body={errorMsg} />
          ) : null}
          <Button
            size="lg"
            label="Send the link"
            onPress={handleSend}
            disabled={!canSend}
            busy={loading && 'Sending…'}
          />
          {signInLine}
        </AuthFooter>
      }
    >
      <AuthTitle title="Reset your password">
        Enter the email you signed up with. We will send a link to choose a new one.
      </AuthTitle>

      <FormField label="Email">
        <FormInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@studio.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoFocus
          autoCorrect={false}
          textContentType="username"
          autoComplete="email"
        />
      </FormField>
    </AuthFrame>
  );
}
