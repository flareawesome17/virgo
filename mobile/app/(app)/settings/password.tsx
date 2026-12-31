import { Text, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useRef, useState, type RefObject } from 'react';
import { useAuth } from '@/src/hooks';
import { PasswordInput } from '@/components/auth/AuthFields';
import { TextButton } from '@/components/Button';
import { FormField, FormFooter, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { goBackOr } from '@/components/ScreenHeader';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';

/** Where the form closes to when nothing is behind it. */
const ACCOUNT = '/settings/account';

/** The same floor and bcrypt ceiling the API enforces. */
const MIN_LENGTH = 8;
const MAX_LENGTH = 72;

/**
 * Changing the password of a signed-in account.
 *
 * The server signs every other device out and hands this one a fresh session,
 * so nobody is bounced to the sign-in screen for doing the right thing.
 */
export default function ChangePasswordScreen() {
  const { changePassword } = useAuth();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const nextRef = useRef<TextInput>(null);
  const confirmRef = useRef<TextInput>(null);

  // Said before the button is pressed, so the only errors left for the server
  // are the ones it alone can know: a wrong current password, or a reused one.
  const lengthProblem = !next
    ? null
    : next.length < MIN_LENGTH
      ? `At least ${MIN_LENGTH} characters.`
      : next.length > MAX_LENGTH
        ? `At most ${MAX_LENGTH} characters.`
        : null;
  // Not while the second copy is still a correct start of the first.
  const matchProblem =
    next && !lengthProblem && confirm && !next.startsWith(confirm)
      ? 'The two new passwords do not match.'
      : null;
  const ready = !!current && !!next && confirm === next && !lengthProblem && !matchProblem;

  const submit = () => {
    if (!ready || changePassword.isPending) return;
    setError(null);
    changePassword.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          goBackOr(ACCOUNT);
          toast('Password changed. Any other phone or browser signed in to your account has been signed out.');
        },
        onError: setError,
      },
    );
  };

  const field = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: {
      ref?: RefObject<TextInput | null>;
      placeholder: string;
      problem?: string | null;
      current?: boolean;
      onSubmit: () => void;
      last?: boolean;
    },
  ) => (
    <FormField label={label} hint={options.problem ?? undefined} wrong={!!options.problem}>
      <PasswordInput
        inputRef={options.ref}
        value={value}
        onChangeText={(text) => {
          onChange(text);
          setError(null);
        }}
        wrong={!!options.problem}
        autoCorrect={false}
        // Tells password managers which field is which: fill the saved one
        // into "current", offer to generate and save into "new".
        textContentType={options.current ? 'password' : 'newPassword'}
        autoComplete={options.current ? 'current-password' : 'new-password'}
        returnKeyType={options.last ? 'done' : 'next'}
        onSubmitEditing={options.onSubmit}
        submitBehavior={options.last ? 'blurAndSubmit' : 'submit'}
        placeholder={options.placeholder}
        maxLength={MAX_LENGTH + 1}
      />
    </FormField>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <FormHeader title="Change password" onClose={() => goBackOr(ACCOUNT)} />
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <Text className="text-muted-foreground text-body">
            Other phones and browsers signed in to your account will be signed out. This one
            stays signed in.
          </Text>

          {field('Current password', current, setCurrent, {
            placeholder: 'The password you use now',
            current: true,
            onSubmit: () => nextRef.current?.focus(),
          })}
          {field('New password', next, setNext, {
            ref: nextRef,
            placeholder: `At least ${MIN_LENGTH} characters`,
            problem: lengthProblem,
            onSubmit: () => confirmRef.current?.focus(),
          })}
          {field('Confirm new password', confirm, setConfirm, {
            ref: confirmRef,
            placeholder: 'Type it again',
            problem: matchProblem,
            onSubmit: submit,
            last: true,
          })}

          <TextButton
            label="Forgot your current password?"
            onPress={() => router.push('/(auth)/forgot-password')}
          />
        </KeyboardScroll>

        <FormFooter
          label={changePassword.isPending ? 'Changing…' : 'Change password'}
          onPress={submit}
          disabled={!ready}
          busy={changePassword.isPending}
          notice={error ? <FormSaveError error={error} title="Couldn’t change your password" unsure /> : null}
        />
      </KeyboardFrame>
    </SafeAreaView>
  );
}
