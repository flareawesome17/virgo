'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail, MailCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';
import { authApi, ApiError, queryKeys, sessionsApi } from '@/api';

function message(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** The shared frame: logo, heading, card. */
function AuthShell({
  heading,
  intro,
  children,
  footer,
}: {
  heading: string;
  intro: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm">
          <div className="mb-8 text-center">
            <Image
              src="/logo.png"
              alt="Virgo"
              width={72}
              height={72}
              className="mx-auto size-18 object-contain"
              priority
            />
            <h1 className="mt-5 text-2xl font-bold tracking-tight">{heading}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">{intro}</p>
          </div>
          <Card>
            <CardContent className="pt-6">{children}</CardContent>
          </Card>
          {footer}
        </div>
      </div>
    </div>
  );
}

/**
 * Asks for a reset link.
 *
 * The confirmation is deliberately the same whether or not the address has an
 * account — the API answers identically, and a UI that said "no such account"
 * would undo that.
 */
/**
 * Under a "Your Virgo password" field (board 315): an account Apple or Google
 * made has a password nobody was ever told. This says so and sends the reset
 * email, which is how a password is made. Only where the server says the
 * account never chose one; an older server leaves hasPassword out and nothing
 * shows. Making it signs every device out, as any reset does.
 */
export function NoPasswordNote() {
  const { profile } = useAuth();
  const send = useMutation({
    mutationFn: (address: string) => authApi.forgotPassword(address),
    onSuccess: (_r, address) => toast.success(`Link sent to ${address}.`),
    onError: () => toast.error("Couldn't send the link. Try again."),
  });
  if (!profile || profile.hasPassword !== false) return null;
  const via = profile.signsInWithApple ? 'Apple' : profile.signsInWithGoogle ? 'Google' : null;
  if (!via) return null;
  return (
    <div className="mt-3 grid gap-2.5 rounded-xl border bg-card p-3.5">
      <div className="flex gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <KeyRound className="size-4" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold">You sign in with {via}</p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            So you don&rsquo;t have a Virgo password yet. We&rsquo;ll email you a link to make one.
            Making it signs you out everywhere, so sign back in with {via}, then come back here.
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant="secondary"
        disabled={send.isPending}
        onClick={() => send.mutate(profile.email)}
      >
        {send.isPending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
        Email me a link
      </Button>
    </div>
  );
}

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  const request = useMutation({
    mutationFn: (address: string) => authApi.forgotPassword(address),
    onSuccess: () => setSent(true),
  });

  if (sent) {
    return (
      <AuthShell
        heading="Check your inbox"
        intro="If that address has an account, a reset link is on its way."
        footer={
          <p className="mt-6 text-center text-sm text-muted-foreground">
            <Link href="/sign-in" className="font-semibold text-primary hover:underline">
              Back to sign in
            </Link>
          </p>
        }
      >
        <div className="py-2 text-center">
          <MailCheck className="mx-auto size-9 text-primary" />
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            The link lasts an hour and can be used once. If nothing arrives,
            check your spam folder, then try again.
          </p>
          <Button
            variant="outline"
            className="mt-5 w-full"
            onClick={() => setSent(false)}
          >
            Use a different address
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      heading="Reset your password"
      intro="We will email you a link to choose a new one."
      footer={
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link href="/sign-in" className="font-semibold text-primary hover:underline">
            <ArrowLeft className="mr-1 inline size-3" />
            Back to sign in
          </Link>
        </p>
      }
    >
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          request.mutate(email.trim());
        }}
        className="flex flex-col gap-4"
      >
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            required
            autoFocus
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@studio.com"
          />
        </div>

        {request.isError && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {message(request.error, 'Could not send the email. Please try again.')}
          </p>
        )}

        <Button type="submit" disabled={request.isPending || !email.trim()}>
          {request.isPending && <Loader2 className="size-4 animate-spin" />}
          Send reset link
        </Button>
      </form>
    </AuthShell>
  );
}

/** Consumes a reset link and sets the new password. */
export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useMutation({
    mutationFn: () => authApi.resetPassword(token, password),
  });

  if (!token) {
    return (
      <AuthShell
        heading="Link is incomplete"
        intro="That link is missing its token."
        footer={
          <p className="mt-6 text-center text-sm text-muted-foreground">
            <Link href="/forgot-password" className="font-semibold text-primary hover:underline">
              Request a new link
            </Link>
          </p>
        }
      >
        <div className="py-2 text-center">
          <XCircle className="mx-auto size-9 text-destructive" />
          <p className="mt-4 text-sm text-muted-foreground">
            Copy the whole link out of the email, including everything after
            the question mark.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (reset.isSuccess) {
    return (
      <AuthShell heading="Password changed" intro="You can sign in with it now.">
        <div className="py-2 text-center">
          <CheckCircle2 className="mx-auto size-9 text-success" />
          <p className="mt-4 text-sm text-muted-foreground">
            Every other device has been signed out.
          </p>
          <Button className="mt-5 w-full" onClick={() => router.replace('/sign-in')}>
            Sign in
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell heading="Choose a new password" intro="Make it one you have not used here before.">
      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          setError(null);
          if (password.length < 8) {
            setError('Use at least 8 characters.');
            return;
          }
          // Checked here rather than only on the server: retyping is the whole
          // point of the second field, and a round trip to learn they differ
          // is a slower way to say so.
          if (password !== confirm) {
            setError('Those two passwords do not match.');
            return;
          }
          reset.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <div className="grid gap-2">
          <Label htmlFor="password">New password</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              required
              autoFocus
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              tabIndex={-1}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input
            id="confirm"
            // Follows the same toggle: the two must match, so revealing one and
            // masking the other helps nobody.
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Type it again"
          />
        </div>

        {(error || reset.isError) && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error ?? message(reset.error, 'Could not reset the password.')}
          </p>
        )}

        <Button type="submit" disabled={reset.isPending}>
          {reset.isPending && <Loader2 className="size-4 animate-spin" />}
          Set new password
        </Button>
      </form>
    </AuthShell>
  );
}

/** Consumes a verification link. Runs on load — the click was the consent. */
export function VerifyEmailView() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const verify = useMutation({ mutationFn: () => authApi.verifyEmail(token) });
  const { mutate } = verify;

  useEffect(() => {
    if (token) mutate();
  }, [token, mutate]);

  const heading = !token
    ? 'Link is incomplete'
    : verify.isPending
      ? 'Confirming…'
      : verify.isSuccess
        ? 'Email confirmed'
        : verify.isError
          ? 'That link did not work'
          : 'Confirming…';

  return (
    <AuthShell
      heading={heading}
      intro={
        verify.isSuccess
          ? 'Thanks — your address is verified.'
          : 'One moment while we check the link.'
      }
      footer={
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link href="/" className="font-semibold text-primary hover:underline">
            Go to Virgo
          </Link>
        </p>
      }
    >
      <div className="py-2 text-center">
        {!token || verify.isError ? (
          <>
            <XCircle className="mx-auto size-9 text-destructive" />
            <p className="mt-4 text-sm text-muted-foreground">
              {!token
                ? 'That link is missing its token. Copy the whole thing out of the email.'
                : message(verify.error, 'The link may have expired or already been used.')}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              Sign in and ask for a new link from Settings.
            </p>
          </>
        ) : verify.isSuccess ? (
          <>
            <CheckCircle2 className="mx-auto size-9 text-success" />
            <p className="mt-4 text-sm text-muted-foreground">
              Nothing else to do — carry on where you left off.
            </p>
          </>
        ) : (
          <Loader2 className="mx-auto size-9 animate-spin text-primary" />
        )}
      </div>
    </AuthShell>
  );
}

/**
 * Consumes an email-change link, sent to the new address from the app's
 * account settings. Runs on load — the click was the consent.
 */
export function ConfirmEmailChangeView() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const queryClient = useQueryClient();

  const confirm = useMutation({
    mutationFn: () => authApi.confirmEmailChange(token),
    // A tab signed in to this account is still showing the old address.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.auth.session }),
  });
  const { mutate } = confirm;

  // Once. The link is single-use, so a second call — a dev double effect, a
  // re-render with the same token — would overwrite the success with "no
  // longer valid".
  const sent = useRef(false);
  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    mutate();
  }, [token, mutate]);

  const heading = !token
    ? 'Link is incomplete'
    : confirm.isSuccess
      ? 'Email changed'
      : confirm.isError
        ? 'That link did not work'
        : 'Confirming…';

  return (
    <AuthShell
      heading={heading}
      intro={
        confirm.isSuccess
          ? 'Your account uses its new address from now on.'
          : 'One moment while we check the link.'
      }
      footer={
        <p className="mt-6 text-center text-sm text-muted-foreground">
          <Link href="/" className="font-semibold text-primary hover:underline">
            Go to Virgo
          </Link>
        </p>
      }
    >
      <div className="py-2 text-center">
        {!token || confirm.isError ? (
          <>
            <XCircle className="mx-auto size-9 text-destructive" />
            <p className="mt-4 text-sm text-muted-foreground">
              {!token
                ? 'That link is missing its token. Copy the whole thing out of the email.'
                : message(confirm.error, 'The link may have expired or already been used.')}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              Your account still uses its old address. Ask for a new link in{' '}
              <Link href="/settings/account" className="font-semibold text-primary hover:underline">
                Settings › Account & security
              </Link>
              .
            </p>
          </>
        ) : confirm.isSuccess ? (
          <>
            <CheckCircle2 className="mx-auto size-9 text-success" />
            <p className="mt-4 text-sm text-muted-foreground">
              Sign in with <span className="font-semibold text-foreground">{confirm.data.email}</span>{' '}
              from now on. Your password has not changed.
            </p>
          </>
        ) : (
          <Loader2 className="mx-auto size-9 animate-spin text-primary" />
        )}
      </div>
    </AuthShell>
  );
}

function signedInWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Where the "This wasn't me" button in a new-sign-in email lands.
 *
 * It asks before it acts. Mail scanners open every link in an email to check
 * it, so a page that signed the device out on load would do it the moment the
 * email arrived, for whoever's scanner it was. Looking it up changes nothing;
 * only the button does.
 */
export function SignInReportView() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const lookup = useMutation({ mutationFn: () => sessionsApi.lookupSignInAlert(token) });
  const report = useMutation({ mutationFn: () => sessionsApi.reportSignInAlert(token) });
  const { mutate: look } = lookup;

  useEffect(() => {
    if (token) look();
  }, [token, look]);

  const footer = (
    <p className="mt-6 text-center text-sm text-muted-foreground">
      <Link href="/sign-in" className="font-semibold text-primary hover:underline">
        Sign in to Virgo
      </Link>
    </p>
  );

  if (!token || lookup.isError) {
    return (
      <AuthShell
        heading={!token ? 'Link is incomplete' : 'That link did not work'}
        intro="If you think someone else is signed in, change your password."
        footer={
          <p className="mt-6 text-center text-sm text-muted-foreground">
            <Link href="/forgot-password" className="font-semibold text-primary hover:underline">
              Choose a new password
            </Link>
          </p>
        }
      >
        <div className="py-2 text-center">
          <XCircle className="mx-auto size-9 text-destructive" />
          <p className="mt-4 text-sm text-muted-foreground">
            {!token
              ? 'That link is missing its token. Copy the whole thing out of the email.'
              : message(lookup.error, 'The link may have expired.')}
          </p>
        </div>
      </AuthShell>
    );
  }

  if (report.isSuccess) {
    return (
      <AuthShell heading="Signed out" intro={`${report.data.app} on ${report.data.device} is signed out.`} footer={footer}>
        <div className="py-2 text-center">
          <MailCheck className="mx-auto size-9 text-success" />
          <p className="mt-4 text-sm text-muted-foreground">
            We have emailed you a link to choose a new password. Use it now: whoever signed in knows
            the old one, and a new password signs out every device.
          </p>
          <p className="mt-3 text-xs text-muted-foreground">
            Then turn on two-factor authentication in Settings → Account &amp; security.
          </p>
        </div>
      </AuthShell>
    );
  }

  const alert = lookup.data;
  if (!alert) {
    return (
      <AuthShell heading="Checking the link…" intro="One moment.">
        <div className="py-2 text-center">
          <Loader2 className="mx-auto size-9 animate-spin text-primary" />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      heading={alert.signedOut ? 'Already signed out' : 'Wasn’t you?'}
      intro={`${alert.app} on ${alert.device}, signed in ${signedInWhen(alert.signedInAt)}.`}
      footer={footer}
    >
      <div className="py-2 text-center">
        <p className="text-sm text-muted-foreground">
          {alert.signedOut
            ? 'That device can no longer use your account. If you have not yet, choose a new password: whoever signed in knows the old one.'
            : 'Sign that device out now. We will also email you a link to choose a new password, which signs out every device.'}
        </p>
        {report.isError && (
          <p className="mt-3 text-sm text-destructive">
            {message(report.error, 'That did not go through. Try again.')}
          </p>
        )}
        {alert.signedOut ? (
          <Button asChild className="mt-5 w-full">
            <Link href="/forgot-password">Choose a new password</Link>
          </Button>
        ) : (
          <Button
            className="mt-5 w-full"
            variant="destructive"
            disabled={report.isPending}
            onClick={() => report.mutate()}
          >
            {report.isPending && <Loader2 className="size-4 animate-spin" />}
            Sign it out
          </Button>
        )}
      </div>
    </AuthShell>
  );
}
