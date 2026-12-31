import { Alert, Platform, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useNavigation } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePreventRemove } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  ClipboardIcon,
  RefreshCwIcon,
  ShareIcon,
  ShieldOffIcon,
} from 'lucide-react-native';
import {
  useAuth,
  useBeginTwoFactorSecurityAction,
  useBeginTwoFactorSetup,
  useConfirmTwoFactorSetup,
  useDisableTwoFactor,
  useRegenerateTwoFactorRecoveryCodes,
  useResendTwoFactorCode,
  useTwoFactorStatus,
  useTheme,
} from '@/src/hooks';
import { ApiError, type TwoFactorSetup } from '@/src/api';
import { Button, TextButton } from '@/components/Button';
import { FormCard, FormField, FormFooter, FormInput, FormNotice } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { NoPasswordNote } from '@/components/NoPasswordNote';
import { PickRow } from '@/components/PickRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { PasswordInput } from '@/components/auth/AuthFields';
import { shortDate } from '@/src/lib/dates';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { errorLine } from '@/src/lib/say-error';
import { PALETTES } from '@/theme';

type SecurityAction = 'disable' | 'regenerate' | null;

/** What was refused, and why, for the notice that says it. */
interface Failure {
  title: string;
  body: string;
}

/**
 * True when the emailed code can no longer be used at all: its ten minutes
 * are up, or it was spent. Asking for another says so with a 401, which
 * everywhere else means the session has ended.
 */
function codeIsOver(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  const code = (err.body as { code?: unknown } | undefined)?.code;
  return code === 'CODE_EXPIRED' || code === 'CODE_USED' || (err.status === 401 && /expired\. start again/i.test(err.message));
}

export default function TwoFactorSettingsScreen() {
  // A code fetched from email, or a form half filled: see useHoldUpdates.
  useHoldUpdates();
  const { user } = useAuth();
  const pageBottom = usePageBottom();
  const status = useTwoFactorStatus(!!user);
  const beginSetup = useBeginTwoFactorSetup();
  const confirmSetup = useConfirmTwoFactorSetup();
  const resend = useResendTwoFactorCode();
  const beginSecurityAction = useBeginTwoFactorSecurityAction();
  const disable = useDisableTwoFactor();
  const regenerate = useRegenerateTwoFactorRecoveryCodes();

  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [action, setAction] = useState<SecurityAction>(null);
  const [actionChallenge, setActionChallenge] =
    useState<TwoFactorSetup | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  /** "I’ve saved these somewhere safe": Done waits for it. */
  const [codesKept, setCodesKept] = useState(false);
  const showingCodes = recoveryCodes.length > 0;

  /** An onError that says `title` over the reason. */
  const failed = (title: string) => (err: unknown) => setError({ title, body: errorLine(err) });

  /**
   * The same, for what is sent with an emailed code. One that has run out
   * cannot be sent again or tried again: only the password gets another, so
   * it goes back to that step. It stayed on the code, and said you had been
   * signed out.
   */
  const codeFailed = (title: string) => (err: unknown) => {
    if (!codeIsOver(err)) return failed(title)(err);
    setSetup(null);
    setActionChallenge(null);
    setCode('');
    setNotice('');
    setError({ title: 'That code expired', body: 'Enter your password to get a new one.' });
  };

  // New codes are shown once. The back arrow, Android's back and the swipe
  // all used to drop them without a word, and they could not be shown again.
  const navigation = useNavigation();
  usePreventRemove(showingCodes, ({ data }) => {
    Alert.alert('Leave without saving your codes?', 'You won’t see them again.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  const showCodes = (codes: string[]) => {
    setCodesKept(false);
    setRecoveryCodes(codes);
  };

  const start = () => {
    if (!password) return;
    setError(null);
    setNotice('');
    beginSetup.mutate(password, {
      onSuccess: (result) => {
        setSetup(result);
        setPassword('');
      },
      onError: failed('Couldn’t send the code'),
    });
  };

  const confirm = () => {
    if (!setup || !/^\d{6}$/.test(code)) return;
    setError(null);
    setNotice('');
    confirmSetup.mutate(
      { challengeToken: setup.challengeToken, code },
      {
        onSuccess: (result) => {
          showCodes(result.recoveryCodes);
          setCode('');
          setSetup(null);
        },
        onError: codeFailed('Couldn’t turn it on'),
      },
    );
  };

  const resendCode = (challengeToken: string | undefined) => {
    if (!challengeToken) return;
    setError(null);
    setNotice('');
    resend.mutate(challengeToken, {
      onSuccess: () => setNotice('A fresh code is on its way.'),
      onError: codeFailed('Couldn’t send a new code'),
    });
  };

  const runSecurityAction = () => {
    if (!action) return;
    setError(null);
    setNotice('');
    if (!actionChallenge) {
      if (!password) return;
      beginSecurityAction.mutate(
        {
          password,
          action: action === 'disable' ? 'disable' : 'recovery',
        },
        {
          onSuccess: (challenge) => {
            setActionChallenge(challenge);
            setPassword('');
          },
          onError: failed('Couldn’t send the code'),
        },
      );
      return;
    }
    const normalized = code.trim();
    const valid =
      /^\d{6}$/.test(normalized) ||
      normalized.replace(/[^A-Za-z2-7]/gi, '').length >= 10;
    if (!valid) return;
    const input = {
      challengeToken: actionChallenge.challengeToken,
      code: normalized,
    };
    if (action === 'disable') {
      disable.mutate(input, {
        // Signed out everywhere: Welcome, as every other way out lands on.
        onSuccess: () => router.replace('/(auth)/welcome'),
        onError: codeFailed('Couldn’t turn it off'),
      });
      return;
    }
    regenerate.mutate(input, {
      onSuccess: (result) => {
        showCodes(result.recoveryCodes);
        setAction(null);
        setActionChallenge(null);
        setPassword('');
        setCode('');
      },
      onError: codeFailed('Couldn’t replace the codes'),
    });
  };

  // On already: what can be done about it is on the page (EnabledState), not in a footer.
  const isOn = !showingCodes && !setup && !!status.data?.enabled;
  const failure = error ? (
    <FormNotice tone="error" icon={CircleAlertIcon} title={error.title} body={error.body} />
  ) : null;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title="Two-factor authentication"
        subtitle="Protect sign-in with a code sent to your email"
      />

      {status.isLoading ? (
        <CardListSkeleton count={1} />
      ) : !status.data && (status.isError || status.isPaused) ? (
        // Not the setup screen: offering to turn on two-factor to
        // somebody who already has it, because their status did not
        // load, is how a second setup gets started over the first.
        <LoadFailed what="your two-factor settings" onRetry={() => void status.refetch()} />
      ) : (
        <KeyboardFrame>
          <KeyboardScroll
            className="flex-1"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: PAGE_MARGIN,
              paddingTop: 12,
              paddingBottom: isOn ? pageBottom : 32,
              gap: SECTION_GAP,
            }}
          >
            {showingCodes ? (
              <RecoveryCodes codes={recoveryCodes} kept={codesKept} onKeptChange={setCodesKept} />
            ) : setup ? (
              <EmailSetup
                setup={setup}
                code={code}
                onCodeChange={(value) => {
                  setCode(value.replace(/\D/g, '').slice(0, 6));
                  setError(null);
                  setNotice('');
                }}
                onConfirm={confirm}
                onResend={() => resendCode(setup.challengeToken)}
                notice={notice}
                resending={resend.isPending}
              />
            ) : status.data?.enabled ? (
              <EnabledState
                email={status.data.email}
                remaining={status.data.recoveryCodesRemaining}
                enabledAt={status.data.enabledAt}
                action={action}
                challenge={actionChallenge}
                password={password}
                code={code}
                onAction={(next) => {
                  setAction(next);
                  setActionChallenge(null);
                  setPassword('');
                  setCode('');
                  setError(null);
                }}
                onPasswordChange={setPassword}
                onCodeChange={(value) => setCode(value.toUpperCase())}
                onSubmit={runSecurityAction}
                onResend={() => resendCode(actionChallenge?.challengeToken)}
                pending={
                  beginSecurityAction.isPending ||
                  disable.isPending ||
                  regenerate.isPending
                }
                notice={notice}
                failure={failure}
                resending={resend.isPending}
              />
            ) : (
              <DisabledState
                email={status.data?.email}
                password={password}
                onPasswordChange={setPassword}
                onSubmit={start}
              />
            )}
          </KeyboardScroll>

          {showingCodes ? (
            <FormFooter
              label="Done"
              disabled={!codesKept}
              note={codesKept ? undefined : 'Tick “I’ve saved these” first'}
              notice={failure}
              onPress={() => {
                setRecoveryCodes([]);
                setCodesKept(false);
              }}
            />
          ) : setup ? (
            <FormFooter
              label={confirmSetup.isPending ? 'Verifying…' : 'Enable two-factor authentication'}
              onPress={confirm}
              disabled={!/^\d{6}$/.test(code)}
              busy={confirmSetup.isPending}
              notice={failure}
            />
          ) : isOn ? null : (
            <FormFooter
              label={beginSetup.isPending ? 'Sending code…' : 'Send verification code'}
              onPress={start}
              disabled={!password}
              busy={beginSetup.isPending}
              notice={failure}
            />
          )}
        </KeyboardFrame>
      )}
    </SafeAreaView>
  );
}

/** What this step is, and the sentence that says what to do. */
function StepTitle({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
        {title}
      </Text>
      <Text className="text-muted-foreground text-body">{children}</Text>
    </View>
  );
}

function DisabledState({
  email,
  password,
  onPasswordChange,
  onSubmit,
}: {
  email?: string;
  password: string;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <>
      <StepTitle title="Add a second sign-in step">
        After your password, Virgo will email a one-time code
        {email ? ` to ${email}` : ''}. No separate authenticator app is needed.
      </StepTitle>
      <FormField label="Confirm your password">
        <PasswordInput
          value={password}
          onChangeText={onPasswordChange}
          onSubmitEditing={onSubmit}
          placeholder="Your Virgo password"
        />
        <NoPasswordNote />
      </FormField>
    </>
  );
}

function EmailSetup({
  setup,
  code,
  onCodeChange,
  onConfirm,
  onResend,
  notice,
  resending,
}: {
  setup: TwoFactorSetup;
  code: string;
  onCodeChange: (value: string) => void;
  onConfirm: () => void;
  onResend: () => void;
  notice: string;
  resending: boolean;
}) {
  return (
    <>
      <StepTitle title="Check your email">
        We sent a six-digit code to {setup.email}. Enter it below within ten
        minutes to finish setup.
      </StepTitle>
      <View>
        <FormField label="Verification code" hint={notice || undefined}>
          <FormInput
            value={code}
            onChangeText={onCodeChange}
            onSubmitEditing={onConfirm}
            keyboardType="number-pad"
            inputAccessoryViewButtonLabel={KEYBOARD_DONE}
            textContentType="oneTimeCode"
            placeholder="000000"
          />
        </FormField>
        <TextButton
          label="Send a new code"
          onPress={onResend}
          busy={resending && 'Sending…'}
          className="self-start"
        />
      </View>
    </>
  );
}

function EnabledState({
  email,
  remaining,
  enabledAt,
  action,
  challenge,
  password,
  code,
  onAction,
  onPasswordChange,
  onCodeChange,
  onSubmit,
  onResend,
  pending,
  notice,
  failure,
  resending,
}: {
  email: string;
  remaining: number;
  enabledAt: string | null;
  action: SecurityAction;
  challenge: TwoFactorSetup | null;
  password: string;
  code: string;
  onAction: (value: SecurityAction) => void;
  onPasswordChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  onResend: () => void;
  pending: boolean;
  notice: string;
  failure: ReactNode;
  resending: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  // Six digits from the email, or a recovery code; the password before that.
  const missing = challenge
    ? !(/^\d{6}$/.test(code.trim()) || code.replace(/[^A-Za-z2-7]/gi, '').length >= 10)
    : !password;
  return (
    <>
      <FormCard>
        <ListRow
          first
          lines={2}
          lead={<CheckCircle2Icon size={20} color={palette.success} />}
          title="Two-factor authentication is on"
          note={`Sign-in codes go to ${email}. ${remaining} recovery code${remaining === 1 ? '' : 's'} remaining${
            enabledAt ? ` · Enabled ${shortDate(enabledAt)}` : ''
          }`}
        />
        {!action ? (
          <ListRow
            icon={RefreshCwIcon}
            title="Replace recovery codes"
            note="Invalidates every code you saved before"
            onPress={() => onAction('regenerate')}
          />
        ) : null}
      </FormCard>

      {!action ? (
        <>
          {/* A refusal that arrived after Cancel. */}
          {failure}
          <View>
            <TextButton
              tone="danger"
              icon={ShieldOffIcon}
              label="Turn off two-factor authentication"
              onPress={() => onAction('disable')}
            />
            <Text className="text-muted-foreground text-meta text-center">
              You will be signed out on every device
            </Text>
          </View>
        </>
      ) : (
        <>
          <StepTitle title={action === 'disable' ? 'Turn off protection' : 'Replace recovery codes'}>
            {challenge
              ? `Enter the six-digit code sent to ${challenge.email}, or use a saved recovery code.`
              : 'Confirm your password first. We’ll email a short-lived verification code.'}
          </StepTitle>
          {challenge ? (
            <View>
              <FormField label="Verification code" hint={notice || undefined}>
                <FormInput
                  value={code}
                  onChangeText={onCodeChange}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  textContentType="oneTimeCode"
                  placeholder="Email or recovery code"
                />
              </FormField>
              <TextButton
                label="Send a new code"
                onPress={onResend}
                busy={resending && 'Sending…'}
                className="self-start"
              />
            </View>
          ) : (
            <FormField label="Confirm your password">
              <PasswordInput
                value={password}
                onChangeText={onPasswordChange}
                placeholder="Your Virgo password"
              />
            </FormField>
          )}
          {failure}
          <View className="flex-row gap-3">
            <Button size="lg" tone="quiet" label="Cancel" onPress={() => onAction(null)} className="flex-1" />
            <Button
              size="lg"
              // Red only for the press that turns it off, not for asking for the code.
              tone={challenge && action === 'disable' ? 'danger' : 'main'}
              label={
                !challenge
                  ? 'Send verification code'
                  : action === 'disable'
                    ? 'Turn off and sign out'
                    : 'Replace codes'
              }
              busy={pending && (challenge ? 'Checking…' : 'Sending…')}
              // It looked ready while it would do nothing; muted until the code
              // or password is in, and said so to a screen reader (board 337).
              disabled={missing}
              onPress={onSubmit}
              className="flex-[2]"
            />
          </View>
        </>
      )}
    </>
  );
}

/** How long "Copied" stays on the button. */
const COPIED_MS = 2000;

/** The phone's own fixed-width font: codes line up in it, and 0 and O differ. */
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * New recovery codes, shown once (board 304): Copy all says "Copied" for two
 * seconds, Share… hands them to a password manager or Notes, and the box
 * under them is what the screen's Done waits for.
 */
function RecoveryCodes({
  codes,
  kept,
  onKeptChange,
}: {
  codes: string[];
  kept: boolean;
  onKeptChange: (next: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const copyAll = async () => {
    try {
      await Clipboard.setStringAsync(codes.join('\n'));
    } catch {
      return;
    }
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };

  const share = () => {
    void Share.share({ message: `Virgo recovery codes\n\n${codes.join('\n')}` }).catch(() => undefined);
  };

  return (
    <>
      <FormCard>
        <View className="p-4 gap-4">
          <SectionHeading note="Each one signs you in once if you can’t reach your email. You won’t see them again after you leave.">
            Save your recovery codes
          </SectionHeading>
          <View className="flex-row flex-wrap" style={{ margin: -4 }}>
            {codes.map((value) => (
              <View key={value} style={{ width: '50%', padding: 4 }}>
                <View className="min-h-[40px] px-1 rounded-[14px] bg-muted items-center justify-center">
                  <Text
                    selectable
                    className="text-foreground text-body font-semibold text-center"
                    style={{ fontFamily: MONO }}
                  >
                    {value}
                  </Text>
                </View>
              </View>
            ))}
          </View>
          <View className="flex-row gap-3">
            <Button
              tone="quiet"
              icon={copied ? CheckIcon : ClipboardIcon}
              label={copied ? 'Copied' : 'Copy all'}
              accessibilityLabel={copied ? 'Copied' : 'Copy all codes'}
              onPress={() => void copyAll()}
              className="flex-1"
            />
            <Button
              tone="quiet"
              icon={ShareIcon}
              label="Share…"
              accessibilityLabel="Share the codes"
              onPress={share}
              className="flex-1"
            />
          </View>
        </View>
      </FormCard>

      <PickRow
        many
        bare
        title="I’ve saved these somewhere safe"
        on={kept}
        onPress={() => onKeptChange(!kept)}
      />
    </>
  );
}
