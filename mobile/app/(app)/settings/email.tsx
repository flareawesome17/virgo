import { Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRef, useState } from 'react';
import { useAuth } from '@/src/hooks';
import { FormField, FormFooter, FormInput, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { NoPasswordNote } from '@/components/NoPasswordNote';
import { goBackOr } from '@/components/ScreenHeader';
import { PasswordInput } from '@/components/auth/AuthFields';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';

/** Where the form closes to when nothing is behind it. */
const ACCOUNT = '/settings/account';

/** Enough to catch a slip of the thumb. The server has the final say. */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Moving the account to a new email address.
 *
 * Nothing changes here: the new address is sent a link, and the account moves
 * when it is opened. The old address is told, so a stranger holding the phone
 * cannot quietly take the account's inbox.
 */
export default function ChangeEmailScreen() {
  const { user, requestEmailChange } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const passwordRef = useRef<TextInput>(null);

  const trimmed = email.trim();
  const same = !!user && trimmed.toLowerCase() === user.email.toLowerCase();
  const problem = !trimmed
    ? null
    : same
      ? 'That is already your email address.'
      : !LOOKS_LIKE_EMAIL.test(trimmed)
        ? 'Check the address for a typo.'
        : null;
  const ready = !!trimmed && !!password && !problem;

  const submit = () => {
    if (!ready || requestEmailChange.isPending) return;
    setError(null);
    requestEmailChange.mutate(
      { password, newEmail: trimmed },
      {
        onSuccess: (result) => {
          setSentTo(result.pendingEmail);
          setPassword('');
        },
        onError: setError,
      },
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <FormHeader title="Change email" onClose={() => goBackOr(ACCOUNT)} />
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          {sentTo ? (
            <View className="gap-3">
              <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
                Check your new inbox
              </Text>
              <Text className="text-muted-foreground text-body">
                We sent a link to <Text className="text-foreground font-semibold">{sentTo}</Text>.
                Your account moves to that address when you open it. Until then, keep signing in
                with {user?.email ?? 'your current address'}.
              </Text>
              <Text className="text-muted-foreground text-meta">
                The link lasts a day. Nothing there? Check spam, or go back and send it again.
              </Text>
            </View>
          ) : (
            <>
              <Text className="text-muted-foreground text-body">
                You sign in with{' '}
                <Text className="text-foreground font-semibold">{user?.email ?? '—'}</Text>. We will
                send a link to the new address, and let the current one know.
              </Text>

              <FormField label="New email address" hint={problem ?? undefined} wrong={!!problem}>
                <FormInput
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    setError(null);
                  }}
                  wrong={!!problem}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="emailAddress"
                  autoComplete="email"
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  placeholder="you@example.com"
                  maxLength={255}
                />
              </FormField>

              <FormField label="Confirm your password">
                <PasswordInput
                  inputRef={passwordRef}
                  value={password}
                  onChangeText={(text) => {
                    setPassword(text);
                    setError(null);
                  }}
                  autoCorrect={false}
                  textContentType="password"
                  autoComplete="current-password"
                  returnKeyType="send"
                  onSubmitEditing={submit}
                  placeholder="Your Virgo password"
                  maxLength={72}
                />
                <NoPasswordNote />
              </FormField>
            </>
          )}
        </KeyboardScroll>

        {sentTo ? (
          <FormFooter label="Done" onPress={() => goBackOr(ACCOUNT)} />
        ) : (
          <FormFooter
            label={requestEmailChange.isPending ? 'Sending link…' : 'Send confirmation link'}
            onPress={submit}
            disabled={!ready}
            busy={requestEmailChange.isPending}
            notice={error ? <FormSaveError error={error} title="Couldn’t send the link" unsure /> : null}
          />
        )}
      </KeyboardFrame>
    </SafeAreaView>
  );
}
