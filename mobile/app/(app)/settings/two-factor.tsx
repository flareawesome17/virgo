import { PressableScale } from '@/components/PressableScale';
import {
  Alert,
  Pressable,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { usePreventRemove } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import {
  CheckCircle2Icon,
  CheckIcon,
  ClipboardIcon,
  MailIcon,
  RefreshCwIcon,
  ShareIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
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
import type { TwoFactorSetup } from '@/src/api';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { LoadFailed } from '@/components/LoadFailed';
import { errorLine } from '@/src/lib/say-error';
import { FormFooter, usePlaceholderColor } from '@/components/Form';
import { ScreenHeader } from '@/components/ScreenHeader';
import { NoPasswordNote } from '@/components/NoPasswordNote';
import { PALETTES } from '@/theme';

for (const Icon of [
  CheckCircle2Icon,
  ClipboardIcon,
  MailIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
]) {
  cssInterop(Icon, {
    className: { target: 'style', nativeStyleToProp: { color: true } },
  });
}

type SecurityAction = 'disable' | 'regenerate' | null;

function messageOf(error: unknown): string {
  return errorLine(error);
}

export default function TwoFactorSettingsScreen() {
  // A code fetched from email, or a form half filled: see useHoldUpdates.
  useHoldUpdates();
  const { user } = useAuth();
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
  const [error, setError] = useState('');
  /** "I’ve saved these somewhere safe": Done waits for it. */
  const [codesKept, setCodesKept] = useState(false);
  const showingCodes = recoveryCodes.length > 0;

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
    setError('');
    setNotice('');
    beginSetup.mutate(password, {
      onSuccess: (result) => {
        setSetup(result);
        setPassword('');
      },
      onError: (err) => setError(messageOf(err)),
    });
  };

  const confirm = () => {
    if (!setup || !/^\d{6}$/.test(code)) return;
    setError('');
    setNotice('');
    confirmSetup.mutate(
      { challengeToken: setup.challengeToken, code },
      {
        onSuccess: (result) => {
          showCodes(result.recoveryCodes);
          setCode('');
          setSetup(null);
        },
        onError: (err) => setError(messageOf(err)),
      },
    );
  };

  const resendSetupCode = () => {
    if (!setup) return;
    setError('');
    setNotice('');
    resend.mutate(setup.challengeToken, {
      onSuccess: () => setNotice('A fresh code is on its way.'),
      onError: (err) => setError(messageOf(err)),
    });
  };

  const runSecurityAction = () => {
    if (!action) return;
    setError('');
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
          onError: (err) => setError(messageOf(err)),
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
        onSuccess: () => router.replace('/sign-in'),
        onError: (err) => setError(messageOf(err)),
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
      onError: (err) => setError(messageOf(err)),
    });
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 80 }}
        >
          <ScreenHeader
            title="Two-factor authentication"
            subtitle="Protect sign-in with a code sent to your email"
          />

          <View className="px-5 mt-6">
            {status.isLoading ? (
              <View className="h-40 rounded-3xl bg-secondary" />
            ) : !status.data && (status.isError || status.isPaused) ? (
              // Not the setup screen: offering to turn on two-factor to
              // somebody who already has it, because their status did not
              // load, is how a second setup gets started over the first.
              <LoadFailed what="your two-factor settings" onRetry={() => void status.refetch()} compact />
            ) : showingCodes ? (
              <RecoveryCodes
                codes={recoveryCodes}
                kept={codesKept}
                onKeptChange={setCodesKept}
              />
            ) : setup ? (
              <EmailSetup
                setup={setup}
                code={code}
                onCodeChange={(value) => {
                  setCode(value.replace(/\D/g, '').slice(0, 6));
                  setError('');
                  setNotice('');
                }}
                onConfirm={confirm}
                onResend={resendSetupCode}
                pending={confirmSetup.isPending}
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
                  setError('');
                }}
                onPasswordChange={setPassword}
                onCodeChange={(value) => setCode(value.toUpperCase())}
                onSubmit={runSecurityAction}
                onResend={() => {
                  if (!actionChallenge) return;
                  resend.mutate(actionChallenge.challengeToken, {
                    onSuccess: () => setNotice('A fresh code is on its way.'),
                    onError: (err) => setError(messageOf(err)),
                  });
                }}
                pending={
                  beginSecurityAction.isPending ||
                  disable.isPending ||
                  regenerate.isPending
                }
                resending={resend.isPending}
              />
            ) : (
              <DisabledState
                email={status.data?.email}
                password={password}
                onPasswordChange={setPassword}
                onSubmit={start}
                pending={beginSetup.isPending}
              />
            )}

            {error ? (
              <View className="bg-destructive/10 rounded-xl px-4 py-3 mt-4">
                <Text className="text-destructive text-body">{error}</Text>
              </View>
            ) : null}
            {notice ? (
              <View className="bg-primary/10 rounded-xl px-4 py-3 mt-4">
                <Text className="text-primary text-body">{notice}</Text>
              </View>
            ) : null}
          </View>
        </KeyboardScroll>
        {showingCodes ? (
          <FormFooter
            label="Done"
            disabled={!codesKept}
            note={codesKept ? undefined : 'Tick the box once they’re saved'}
            onPress={() => {
              setRecoveryCodes([]);
              setCodesKept(false);
            }}
          />
        ) : null}
      </KeyboardFrame>
    </SafeAreaView>
  );
}

function DisabledState({
  email,
  password,
  onPasswordChange,
  onSubmit,
  pending,
}: {
  email?: string;
  password: string;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  pending: boolean;
}) {
  const placeholder = usePlaceholderColor();
  return (
    <View>
      <View className="w-14 h-14 rounded-2xl bg-primary/10 items-center justify-center">
        <ShieldCheckIcon size={27} className="text-primary" />
      </View>
      <Text className="text-foreground text-title leading-[30px] font-bold tracking-tight mt-5">
        Add a second sign-in step
      </Text>
      <Text className="text-muted-foreground text-body leading-[22px] mt-2">
        After your password, Virgo will email a one-time code
        {email ? ` to ${email}` : ''}. No separate authenticator app is needed.
      </Text>
      <Text className="text-foreground text-meta font-semibold mt-7 mb-2">
        Confirm your password
      </Text>
      <TextInput
        value={password}
        onChangeText={onPasswordChange}
        onSubmitEditing={onSubmit}
        secureTextEntry
        autoCapitalize="none"
        placeholder="Your Virgo password"
        placeholderTextColor={placeholder}
        className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-control"
      />
      <NoPasswordNote />
      <Pressable
        onPress={onSubmit}
        disabled={!password || pending}
        accessibilityRole="button"
        accessibilityState={{ disabled: !password || pending }}
        className={`min-h-12 rounded-xl py-4 items-center justify-center mt-4 active:scale-[0.98] ${password ? 'bg-action' : 'bg-muted'}`}
      >
        <Text
          className={`text-control font-bold ${password ? 'text-action-foreground' : 'text-muted-foreground'}`}
        >
          {pending ? 'Sending code…' : 'Send verification code'}
        </Text>
      </Pressable>
    </View>
  );
}

function EmailSetup({
  setup,
  code,
  onCodeChange,
  onConfirm,
  onResend,
  pending,
  resending,
}: {
  setup: TwoFactorSetup;
  code: string;
  onCodeChange: (value: string) => void;
  onConfirm: () => void;
  onResend: () => void;
  pending: boolean;
  resending: boolean;
}) {
  const placeholder = usePlaceholderColor();
  const ready = /^\d{6}$/.test(code);
  return (
    <View>
      <View className="w-14 h-14 rounded-2xl bg-primary/10 items-center justify-center">
        <MailIcon size={27} className="text-primary" />
      </View>
      <Text className="text-foreground text-title font-bold tracking-tight mt-5">
        Check your email
      </Text>
      <Text className="text-muted-foreground text-body leading-[22px] mt-2">
        We sent a six-digit code to {setup.email}. Enter it below within ten
        minutes to finish setup.
      </Text>
      <Text className="text-foreground text-meta font-semibold mt-7 mb-2">
        Verification code
      </Text>
      <TextInput
        value={code}
        onChangeText={onCodeChange}
        onSubmitEditing={onConfirm}
        keyboardType="number-pad"
        inputAccessoryViewButtonLabel={KEYBOARD_DONE}
        textContentType="oneTimeCode"
        placeholder="000000"
        placeholderTextColor={placeholder}
        className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-title font-semibold tracking-[8px]"
      />
      <Pressable
        onPress={onResend}
        disabled={resending}
        accessibilityRole="button"
        className="self-start py-3 active:opacity-60"
      >
        <Text className="text-primary text-body font-semibold">
          {resending ? 'Sending…' : 'Send a new code'}
        </Text>
      </Pressable>
      <Pressable
        onPress={onConfirm}
        disabled={!ready || pending}
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready || pending }}
        className={`min-h-12 rounded-xl py-4 items-center justify-center mt-1 active:scale-[0.98] ${ready ? 'bg-action' : 'bg-muted'}`}
      >
        <Text
          className={`text-control font-bold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}
        >
          {pending ? 'Verifying…' : 'Enable two-factor authentication'}
        </Text>
      </Pressable>
    </View>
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
  resending: boolean;
}) {
  const placeholder = usePlaceholderColor();
  // Six digits from the email, or a recovery code; the password before that.
  const blocked =
    (challenge
      ? !(/^\d{6}$/.test(code.trim()) || code.replace(/[^A-Za-z2-7]/gi, '').length >= 10)
      : !password) || pending;
  return (
    <View>
      <View className="rounded-3xl bg-primary/10 p-5 flex-row gap-4">
        <View className="w-11 h-11 rounded-2xl bg-card items-center justify-center">
          <CheckCircle2Icon size={22} className="text-primary" />
        </View>
        <View className="flex-1">
          <Text className="text-foreground text-control font-bold">
            Two-factor authentication is on
          </Text>
          <Text className="text-muted-foreground text-meta leading-[20px] mt-1">
            Sign-in codes go to {email}. {remaining} recovery code
            {remaining === 1 ? '' : 's'} remaining
            {enabledAt
              ? ` · Enabled ${new Date(enabledAt).toLocaleDateString()}`
              : ''}
          </Text>
        </View>
      </View>

      {!action ? (
        <View className="mt-6 gap-3">
          <PressableScale
            onPress={() => onAction('regenerate')}
            accessibilityRole="button"
            className="min-h-14 rounded-2xl bg-secondary px-4 flex-row items-center gap-3"
          >
            <RefreshCwIcon size={18} className="text-primary" />
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">
                Replace recovery codes
              </Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                Invalidates every code you saved before
              </Text>
            </View>
          </PressableScale>
          <PressableScale
            onPress={() => onAction('disable')}
            accessibilityRole="button"
            className="min-h-14 rounded-2xl border border-destructive/30 px-4 flex-row items-center gap-3"
          >
            <ShieldOffIcon size={18} className="text-destructive" />
            <View className="flex-1">
              <Text className="text-destructive text-body font-semibold">
                Turn off two-factor authentication
              </Text>
              <Text className="text-muted-foreground text-meta mt-0.5">
                You will be signed out on every device
              </Text>
            </View>
          </PressableScale>
        </View>
      ) : (
        <View className="mt-7">
          <Text className="text-foreground text-title font-bold tracking-tight">
            {action === 'disable'
              ? 'Turn off protection'
              : 'Replace recovery codes'}
          </Text>
          <Text className="text-muted-foreground text-meta leading-[20px] mt-1 mb-5">
            {challenge
              ? `Enter the six-digit code sent to ${challenge.email}, or use a saved recovery code.`
              : 'Confirm your password first. We’ll email a short-lived verification code.'}
          </Text>
          {challenge ? (
            <>
              <TextInput
                value={code}
                onChangeText={onCodeChange}
                autoCapitalize="characters"
                autoCorrect={false}
                textContentType="oneTimeCode"
                placeholder="Email or recovery code"
                placeholderTextColor={placeholder}
                className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-control"
              />
              <Pressable
                onPress={onResend}
                disabled={resending}
                accessibilityRole="button"
                className="self-start py-3 active:opacity-60"
              >
                <Text className="text-primary text-body font-semibold">
                  {resending ? 'Sending…' : 'Send a new code'}
                </Text>
              </Pressable>
            </>
          ) : (
            <TextInput
              value={password}
              onChangeText={onPasswordChange}
              secureTextEntry
              autoCapitalize="none"
              placeholder="Virgo password"
              placeholderTextColor={placeholder}
              className="min-h-14 bg-card border border-input rounded-xl px-4 text-foreground text-control"
            />
          )}
          <View className="flex-row gap-3 mt-4">
            <Pressable
              onPress={() => onAction(null)}
              accessibilityRole="button"
              className="flex-1 min-h-12 rounded-xl bg-muted items-center justify-center active:opacity-60"
            >
              <Text className="text-foreground text-body font-semibold">Cancel</Text>
            </Pressable>
            <Pressable
              onPress={onSubmit}
              disabled={blocked}
              accessibilityRole="button"
              // It looked ready while it would do nothing; muted until the code
              // or password is in, and said so to a screen reader (board 337).
              accessibilityState={{ disabled: blocked, busy: pending }}
              className={`flex-[2] min-h-12 rounded-xl items-center justify-center ${blocked && !pending ? 'bg-muted' : action === 'disable' ? 'bg-destructive-solid' : 'bg-action'}`}
            >
              <Text
                className={`text-body font-bold ${blocked && !pending ? 'text-muted-foreground' : action === 'disable' ? 'text-destructive-foreground' : 'text-action-foreground'}`}
              >
                {pending
                  ? challenge
                    ? 'Checking…'
                    : 'Sending…'
                  : !challenge
                    ? 'Send verification code'
                    : action === 'disable'
                      ? 'Turn off and sign out'
                      : 'Replace codes'}
              </Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

/** How long "Copied" stays on the button. */
const COPIED_MS = 2000;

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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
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
    <View>
      <View className="bg-card rounded-2xl border border-border/40 p-4 gap-3.5">
        <View>
          <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
            Save your recovery codes
          </Text>
          <Text className="text-muted-foreground text-meta leading-[18px] mt-1">
            Each one signs you in once if you can’t reach your email. You won’t see them again after you leave.
          </Text>
        </View>
        <View className="flex-row flex-wrap" style={{ marginHorizontal: -4 }}>
          {codes.map((value) => (
            <View key={value} style={{ width: '50%', padding: 4 }}>
              <View className="h-10 rounded-[10px] bg-muted items-center justify-center">
                <Text
                  selectable
                  className="text-foreground text-body font-semibold font-mono tracking-[1px]"
                >
                  {value}
                </Text>
              </View>
            </View>
          ))}
        </View>
        <View className="flex-row gap-2">
          <Pressable
            onPress={() => void copyAll()}
            accessibilityRole="button"
            accessibilityLabel={copied ? 'Copied' : 'Copy all codes'}
            className="flex-1 min-h-11 rounded-xl border border-border bg-card flex-row items-center justify-center gap-2 active:opacity-60"
          >
            {copied ? (
              <CheckIcon size={16} color={palette.success} />
            ) : (
              <ClipboardIcon size={16} color={palette.foreground} />
            )}
            <Text className={`text-body font-semibold ${copied ? 'text-success' : 'text-foreground'}`}>
              {copied ? 'Copied' : 'Copy all'}
            </Text>
          </Pressable>
          <Pressable
            onPress={share}
            accessibilityRole="button"
            accessibilityLabel="Share the codes"
            className="flex-1 min-h-11 rounded-xl border border-border bg-card flex-row items-center justify-center gap-2 active:opacity-60"
          >
            <ShareIcon size={16} color={palette.foreground} />
            <Text className="text-foreground text-body font-semibold">Share…</Text>
          </Pressable>
        </View>
      </View>

      <Pressable
        onPress={() => onKeptChange(!kept)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: kept }}
        className="mt-4 min-h-11 flex-row items-center gap-3 active:opacity-60"
      >
        <View
          className={`w-6 h-6 rounded-md items-center justify-center ${kept ? 'bg-action' : 'border-2 border-input'}`}
        >
          {kept ? <CheckIcon size={15} strokeWidth={3} color={palette.actionForeground} /> : null}
        </View>
        <Text className="flex-1 text-foreground text-body">I’ve saved these somewhere safe</Text>
      </Pressable>
    </View>
  );
}
