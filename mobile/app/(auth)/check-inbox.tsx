import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/src/hooks';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CircleAlertIcon, MailIcon } from 'lucide-react-native';
import { authApi } from '@/src/api';
import { BottomSheet } from '@/components/BottomSheet';
import { FormCard, FormField, FormHint, FormInput, FormNotice } from '@/components/Form';
import { announce } from '@/src/lib/announce';
import { errorLine, sayError } from '@/src/lib/say-error';
import {
  forgetSignupCredentials,
  heldSignupCredentials,
  moveHeldSignupEmail,
} from '@/src/lib/signup-credentials';
import { toast } from '@/src/lib/toast';
import { AuthButton, AuthFooter, AuthFrame, AuthTitle } from '@/components/auth/AuthFrame';
import { clock, useCountdown } from '@/components/auth/AuthFields';

/** How long before the link can be sent again. */
const RESEND_WAIT = 60;

/**
 * Only iOS has an address that opens the mail app at its inbox. Android's
 * `mailto:` opens a blank message to nobody, which is not what the button
 * says, so there the button is left out rather than made to lie.
 */
const CAN_OPEN_MAIL = Platform.OS === 'ios';

export default function CheckInboxScreen() {
  // The address comes from the sign-in attempt when verification blocked it;
  // otherwise from the session, for someone who just registered.
  const { email: emailParam, from } = useLocalSearchParams<{ email?: string; from?: string }>();
  const { user, signIn } = useAuth();
  const demoEmail = emailParam ?? user?.email ?? 'your email';
  // What "I have confirmed" found, said above the buttons (boards 275, 276).
  const [notice, setNotice] = useState<'unconfirmed' | { error: unknown } | null>(null);
  const [changing, setChanging] = useState(false);
  // Sent by this screen's own Resend, as opposed to at sign-up.
  const [sent, setSent] = useState(false);
  // Arriving from a blocked sign-in, nothing has just been sent: the link, if
  // any, went out at sign-up. It used to say "we sent a link" all the same.
  const fromSignIn = from === 'sign-in' && !sent;
  // Straight from signing up, a link left a moment ago: wait before offering
  // another. From a refused sign-in nothing did, so it can be asked for at once.
  const [wait, restartWait] = useCountdown(RESEND_WAIT, from !== 'sign-in');

  /**
   * This awaited a 1000ms sleep and claimed success — no email was ever sent.
   * It now calls the public resend, which needs no session: sign-in is blocked
   * until the address is confirmed, so an authenticated resend would be
   * unreachable to exactly the people who need it.
   */
  const resend = useMutation({
    mutationFn: () => authApi.requestVerification(demoEmail),
    onSuccess: () => {
      setSent(true);
      restartWait();
    },
  });
  // Said under the card either way. Resend used to change nothing on screen
  // when it worked and nothing when it failed, so people pressed it until the
  // rate limit stopped them without saying so.
  const resendNote = resend.isError
    ? resend.error instanceof Error && resend.error.message
      ? resend.error.message
      : 'Could not send it. Try again in a moment.'
    : sent
      ? 'Sent. It can take a minute, and it sometimes lands in Spam or Promotions.'
      : null;

  const resending = resend.isPending;
  const handleResend = () => {
    if (!emailParam && !user?.email) return;
    if (wait > 0) return;
    resend.mutate();
  };

  // Back to wherever the address was typed: the sign-in form, or the last
  // step of joining with everything still filled in. There is no screen of
  // its own for changing it, because until it is confirmed there is no
  // session to change it with.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/welcome');
  };

  const resendOff = resending || wait > 0;

  /**
   * Signs straight in with the password typed a minute ago (board 275), held
   * in memory only. With nothing held — the app was closed since — Sign in
   * opens with the address filled in and the cursor in Password. It used to
   * open an empty form either way.
   */
  const confirmed = () => {
    if (signIn.isPending) return;
    const held = heldSignupCredentials(emailParam ?? user?.email);
    if (!held) {
      router.push({ pathname: '/sign-in', params: emailParam ? { email: emailParam } : {} });
      return;
    }
    setNotice(null);
    signIn.mutate(
      { email: held.email, password: held.password },
      {
        onSuccess: (result) => {
          if ('twoFactorRequired' in result) {
            router.push({
              pathname: '/two-factor-challenge',
              params: { challenge: result.challengeToken, email: result.email },
            });
            return;
          }
          forgetSignupCredentials();
          router.replace('/(app)/(tabs)');
        },
        onError: (err: any) => {
          // Not yet: said here, where the mail app and the resend still are.
          if (err?.code === 'EMAIL_NOT_VERIFIED') {
            setNotice('unconfirmed');
            announce('Not confirmed yet. Open the link in the email from Virgo first, then tap again.');
            return;
          }
          setNotice({ error: err });
        },
      },
    );
  };

  // The account itself moves to the address they meant (board 277), checked
  // with the password just typed. Back to the form is what is left without
  // one, as before.
  const changeAddress = () => {
    if (heldSignupCredentials(emailParam ?? user?.email)) setChanging(true);
    else goBack();
  };

  return (
    <AuthFrame
      onBack={goBack}
      footer={
        <AuthFooter>
          {CAN_OPEN_MAIL ? (
            <AuthButton
              label="Open my mail app"
              // Nothing to say if there is no mail app to open: the other
              // button and the link in the email both still work.
              onPress={() => void Linking.openURL('message://').catch(() => {})}
            />
          ) : null}
          <AuthButton
            label={signIn.isPending ? 'Signing you in…' : 'I have confirmed, sign me in'}
            quiet={CAN_OPEN_MAIL}
            busy={signIn.isPending}
            onPress={confirmed}
          />
        </AuthFooter>
      }
    >
      <AuthTitle title={fromSignIn ? 'Confirm your email first' : 'Check your inbox'}>
        {fromSignIn ? 'We emailed a link to ' : 'We sent a link to '}
        <Text className="text-foreground font-semibold">{demoEmail}</Text>
        {fromSignIn
          ? ' when you signed up. Open it on this phone, or send a new one below.'
          : '. Open it on this phone to finish creating your account.'}
      </AuthTitle>

      <View className="gap-3">
        <FormCard>
          <View className="min-h-[52px] flex-row items-center justify-between gap-3 px-4">
            <Text className="text-foreground text-[15px] font-medium">Nothing arrived?</Text>
            <Pressable
              onPress={handleResend}
              disabled={resendOff}
              accessibilityRole="button"
              accessibilityState={{ disabled: resendOff, busy: resending }}
              hitSlop={12}
              className="active:opacity-60"
            >
              <Text className={`text-[15px] font-semibold ${resendOff ? 'text-muted-foreground' : 'text-primary'}`}>
                {resending
                  ? 'Sending…'
                  : wait > 0
                    ? `Send again in ${clock(wait)}`
                    : fromSignIn
                      ? 'Send a new link'
                      : 'Send again'}
              </Text>
            </Pressable>
          </View>
          <View className="min-h-[52px] flex-row items-center justify-between gap-3 px-4 border-t border-border/40">
            <Text className="text-foreground text-[15px] font-medium">Wrong address?</Text>
            <Pressable onPress={changeAddress} accessibilityRole="button" hitSlop={12} className="active:opacity-60">
              <Text className="text-primary text-[15px] font-semibold">Change it</Text>
            </Pressable>
          </View>
        </FormCard>

        {resend.isError ? (
          <FormHint wrong>{resendNote}</FormHint>
        ) : (
          <Text accessibilityLiveRegion="polite" className="text-muted-foreground text-[12px] leading-4">
            {resendNote ?? 'It can take a minute, and it sometimes lands in Spam or Promotions.'}
          </Text>
        )}

        {notice === 'unconfirmed' ? (
          <FormNotice
            icon={MailIcon}
            title="Not confirmed yet"
            body="Open the link in the email from Virgo first, then tap again. It can take a minute to arrive."
          />
        ) : notice ? (
          <FormNotice tone="error" icon={CircleAlertIcon} {...said(notice.error)} />
        ) : null}
      </View>

      <ChangeAddressSheet
        visible={changing}
        current={demoEmail}
        onClose={() => setChanging(false)}
        onMoved={(email) => {
          setChanging(false);
          setNotice(null);
          router.setParams({ email });
          setSent(true);
          restartWait();
          toast(`Link sent to ${email}`);
        }}
      />
    </AuthFrame>
  );
}

const said = (error: unknown) => {
  const { title, message } = sayError(error, 'Couldn’t sign you in');
  return { title, body: message };
};

/**
 * "Wrong address? Change it" (board 277): only the address, in a sheet over
 * this screen. It used to go back two steps to the address step, and saving
 * the form again made a second account beside the first.
 */
function ChangeAddressSheet({
  visible,
  current,
  onClose,
  onMoved,
}: {
  visible: boolean;
  current: string;
  onClose: () => void;
  onMoved: (email: string) => void;
}) {
  const [value, setValue] = useState(current);
  const move = useMutation({
    mutationFn: (next: string) => {
      const held = heldSignupCredentials(current);
      if (!held) throw new Error('Go back and type the address again.');
      return authApi.changeUnconfirmedEmail(held.email, held.password, next);
    },
    onSuccess: (result) => {
      moveHeldSignupEmail(result.email);
      onMoved(result.email);
    },
  });
  const { reset } = move;
  useEffect(() => {
    if (!visible) return;
    setValue(current);
    reset();
  }, [visible, current, reset]);

  const typed = value.trim();
  const looksRight = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed) && typed.toLowerCase() !== current.toLowerCase();
  const send = () => {
    if (looksRight && !move.isPending) move.mutate(typed);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} surface="background" closeLabel="Keep this address">
      <View className="px-6 pt-1 pb-8 gap-4">
        <View>
          <Text accessibilityRole="header" className="text-foreground text-[20px] leading-[26px] font-bold">
            Send it to a different address
          </Text>
          <Text className="text-muted-foreground text-[14px] leading-5 mt-1.5">
            Everything else you filled in stays as it is.
          </Text>
        </View>
        <FormField label="Email" hint={move.isError ? errorLine(move.error) : undefined} wrong={move.isError}>
          <FormInput
            value={value}
            onChangeText={(v) => {
              setValue(v);
              if (move.isError) reset();
            }}
            wrong={move.isError}
            placeholder="you@studio.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            autoComplete="email"
            autoFocus
            returnKeyType="send"
            onSubmitEditing={send}
          />
        </FormField>
        <AuthButton
          label={move.isPending ? 'Sending…' : 'Send the link there'}
          onPress={send}
          disabled={!looksRight}
          busy={move.isPending}
        />
      </View>
    </BottomSheet>
  );
}
