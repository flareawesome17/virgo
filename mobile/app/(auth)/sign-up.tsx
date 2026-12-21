import { Text, Pressable, type TextInput } from 'react-native';
import { useAuth } from '@/src/hooks';
import { Redirect, router } from 'expo-router';
import { useRef, useState, type RefObject } from 'react';
import { holdSignupCredentials } from '@/src/lib/signup-credentials';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { FormField, FormInput, FormNotice } from '@/components/Form';
import { AuthButton, AuthFooter, AuthFooterLine, AuthFrame, AuthTitle } from '@/components/auth/AuthFrame';
import { PasswordInput } from '@/components/auth/AuthFields';

/**
 * Signing up with email: one screen (Round 6, board 306).
 *
 * It was three — you, what you do on a shoot, where you are — and that is a
 * lot to ask before somebody has seen a single screen of the app. Now it is a
 * name, an email and a password, and that is the account. What they do and
 * where they work are asked once they are in, by the Finish setting up banner
 * on Home (setup-left.ts), and where they are needed: Nearby asks for the
 * city, applying for a job asks for a role.
 *
 * The invite code hides behind a link: most people do not have one, and those
 * who do are holding it and will look for it.
 *
 * The email is still confirmed before the first sign-in, and the link in it
 * signs them in (check-inbox, confirm-email).
 *
 * Mirrors `web/src/components/sign-up-wizard.tsx`.
 */
export default function SignUpScreen() {
  // A code fetched from email, or a form half filled: see useHoldUpdates.
  useHoldUpdates();
  const { signUp, user } = useAuth();

  const [errorMsg, setErrorMsg] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [referralCode, setReferralCode] = useState('');

  // Return moves on to the next field, as a form on paper reads.
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const inviteRef = useRef<TextInput>(null);
  // The kit's FormInput hands its props to the TextInput, and React 19 passes
  // a ref along as one; its props do not name `ref`, hence the plain object.
  const refTo = (r: RefObject<TextInput | null>): object => ({ ref: r });
  const next = (r: RefObject<TextInput | null>) => ({
    returnKeyType: 'next' as const,
    submitBehavior: 'submit' as const,
    onSubmitEditing: () => r.current?.focus(),
  });

  // <Redirect> rather than router.replace(): navigating during render mutates
  // the navigation container mid-render.
  if (process.env.EXPO_PUBLIC_RAPIDNATIVE_MODE !== 'designer' && user) {
    return <Redirect href="/(app)/(tabs)" />;
  }

  /**
   * What is still missing, named rather than implied: a greyed-out button
   * with no reason is the worst version of a required field.
   */
  const missing = [
    !name.trim() && 'your name',
    !email.trim() && 'an email address',
    password.length < 8 && 'a password of at least 8 characters',
  ].filter(Boolean) as string[];
  const ready = missing.length === 0;

  const submit = () => {
    // The button and a keyboard's Go both land here.
    if (!ready || signUp.isPending) return;
    setErrorMsg('');
    signUp.mutate(
      {
        email: email.trim(),
        password,
        displayName: name.trim(),
        referralCode: referralCode.trim() || undefined,
      },
      {
        // There is no session after signing up, so the next screen has
        // nothing to name unless it is passed the address. The password is
        // held in memory for "I have confirmed, sign me in" on the next
        // screen (signup-credentials.ts): never stored.
        onSuccess: () => {
          holdSignupCredentials(email.trim(), password);
          router.push(`/check-inbox?email=${encodeURIComponent(email.trim())}`);
        },
        onError: (err: any) =>
          setErrorMsg(err?.reason || err?.message || 'Sign up failed. Please try again.'),
      },
    );
  };

  // One about the email or the password sits under that field; anything else
  // is about no field in particular and goes above the button.
  const emailError = /email/i.test(errorMsg) ? errorMsg : '';
  const passwordError = !emailError && /password/i.test(errorMsg) ? errorMsg : '';
  const generalError = emailError || passwordError ? '' : errorMsg;

  return (
    <AuthFrame
      onBack={() => router.back()}
      footer={
        <AuthFooter note={!ready ? `Still needed: ${missing.join(', ')}.` : null}>
          {generalError ? <FormNotice title="That did not go through" body={generalError} /> : null}
          <AuthButton
            label={signUp.isPending ? 'Creating account…' : 'Create account'}
            onPress={submit}
            disabled={!ready}
            busy={signUp.isPending}
          />
          {/* The same line as the welcome screen's: the account is made here. */}
          <Text className="text-muted-foreground text-meta leading-4 text-center">
            By continuing you agree to the{' '}
            <Text className="text-primary font-semibold" onPress={() => router.push('/legal')}>
              Terms
            </Text>{' '}
            and the{' '}
            <Text className="text-primary font-semibold" onPress={() => router.push('/legal?tab=privacy')}>
              Privacy Policy
            </Text>
            .
          </Text>
          <AuthFooterLine lead="Have an account?" action="Sign in" onPress={() => router.push('/sign-in')} />
        </AuthFooter>
      }
    >
      <AuthTitle title="Make your account">
        Name, email and a password. The rest can wait until you’re in.
      </AuthTitle>

      <FormField label="Your name">
        <FormInput
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          autoCapitalize="words"
          textContentType="name"
          autoComplete="name"
          {...next(emailRef)}
        />
      </FormField>

      <FormField label="Email" hint={emailError || undefined} wrong={!!emailError}>
        <FormInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@studio.com"
          wrong={!!emailError}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="username"
          autoComplete="email"
          {...refTo(emailRef)}
          {...next(passwordRef)}
        />
      </FormField>

      {/* Asked for once, with an eye to read what was typed. */}
      <FormField
        label="Password"
        hint={passwordError || 'At least 8 characters. Longer is stronger.'}
        wrong={!!passwordError}
      >
        <PasswordInput
          inputRef={passwordRef}
          value={password}
          onChangeText={setPassword}
          placeholder="At least 8 characters"
          wrong={!!passwordError}
          textContentType="newPassword"
          autoComplete="new-password"
          passwordRules="minlength: 8;"
          returnKeyType={inviteOpen ? 'next' : 'go'}
          submitBehavior={inviteOpen ? 'submit' : 'blurAndSubmit'}
          onSubmitEditing={() => (inviteOpen ? inviteRef.current?.focus() : submit())}
        />
      </FormField>

      {inviteOpen ? (
        <FormField label="Invite code" optional>
          <FormInput
            value={referralCode}
            onChangeText={(v) => setReferralCode(v.toUpperCase())}
            placeholder="From whoever invited you"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={32}
            autoFocus
            {...refTo(inviteRef)}
            returnKeyType="go"
            submitBehavior="blurAndSubmit"
            onSubmitEditing={submit}
          />
        </FormField>
      ) : (
        <Pressable
          onPress={() => setInviteOpen(true)}
          accessibilityRole="button"
          hitSlop={8}
          className="self-start min-h-[44px] justify-center active:opacity-60"
        >
          <Text className="text-primary text-body font-semibold">Have an invite code?</Text>
        </Pressable>
      )}
    </AuthFrame>
  );
}
