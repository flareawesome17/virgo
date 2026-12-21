'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import type { TwoFactorLoginRequired } from '@/api';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TwoFactorChallenge } from '@/components/two-factor-challenge';
import { AppleSignInButton, useAppleWebAvailable } from '@/components/auth/apple-sign-in';
import { GoogleSignInButton, useGoogleAvailable } from '@/components/auth/google-sign-in';
import { safeNextPath } from '@/lib/safe-next';

/**
 * Signing up: one card (Round 6, board 308).
 *
 * It was three steps — you, what you do, where you are — with a street
 * address on the last. Now Google and Apple come first, then a name, an email
 * and a password, and that is the account. What somebody does and where they
 * work are asked once they are in, by the Finish setting up banner on the
 * dashboard (finish-setup.tsx), the same as on the phone.
 *
 * The email is still confirmed before the first sign-in (check-inbox). The
 * invite code hides behind a link: most people have none.
 *
 * Mirrors `mobile/app/(auth)/sign-up.tsx`. The file keeps its name so the
 * page and anything linking to it stay as they are.
 */
export function SignUpWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signUp, isAuthenticated } = useAuth();
  const google = useGoogleAvailable();
  const apple = useAppleWebAvailable();

  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  // Google or Apple can sign an existing account in from here too, and one
  // with two-step sign-in is asked its code.
  const [challenge, setChallenge] = useState<TwoFactorLoginRequired | null>(null);

  // A path in this app only, as on sign-in.
  const next = safeNextPath(searchParams.get('next'));
  useEffect(() => {
    if (isAuthenticated) router.replace(next);
  }, [isAuthenticated, next, router]);

  // Named rather than implied: a greyed-out button with no reason is the worst
  // version of a required field.
  const missing = [
    !displayName.trim() && 'your name',
    !email.trim() && 'an email address',
    password.length < 8 && 'a password of at least 8 characters',
  ].filter(Boolean as unknown as (v: unknown) => v is string);
  const ready = missing.length === 0;

  const submit = () => {
    // Enter submits whatever state the button is in; a second press while the
    // first request was out used to register twice.
    if (!ready || signUp.isPending) return;
    setError(null);
    signUp.mutate(
      {
        email: email.trim(),
        password,
        displayName: displayName.trim(),
        referralCode: referralCode.trim() || undefined,
      },
      {
        // Not into the app: registering does not sign anybody in. The address
        // goes along so the next screen can name it and resend the link.
        onSuccess: () => router.replace(`/check-inbox?email=${encodeURIComponent(email.trim())}`),
        onError: (err: Error) => setError(err.message),
      },
    );
  };

  if (challenge) {
    return (
      <div className="mx-auto w-full max-w-md px-6 py-8">
        <TwoFactorChallenge
          challengeToken={challenge.challengeToken}
          email={challenge.email}
          onSuccess={() => router.replace(next)}
          onCancel={() => setChallenge(null)}
        />
      </div>
    );
  }

  const emailError = error && /email/i.test(error) ? error : null;
  const passwordError = error && !emailError && /password/i.test(error) ? error : null;
  const generalError = emailError || passwordError ? null : error;

  return (
    <div className="mx-auto w-full max-w-md px-6 py-8">
      <form
        className="space-y-4 rounded-xl border bg-card p-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <h1 className="text-xl font-bold tracking-tight">Make your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Name, email and a password. The rest can wait until you&rsquo;re in.
          </p>
        </div>

        {google || apple ? (
          <>
            <div className="grid gap-3">
              <GoogleSignInButton next={next} onChallenge={setChallenge} />
              <AppleSignInButton next={next} onChallenge={setChallenge} />
            </div>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or with email
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        ) : null}

        <Field label="Your name">
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your name"
            autoComplete="name"
            maxLength={120}
            required
          />
        </Field>

        <Field label="Email" error={emailError ?? undefined}>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@studio.com"
            autoComplete="email"
            aria-invalid={!!emailError}
            required
          />
        </Field>

        {/* Asked for once, with an eye to read what was typed. */}
        <Field label="Password" hint="At least 8 characters. Longer is stronger." error={passwordError ?? undefined}>
          <div className="relative">
            <Input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              className="pr-10"
              aria-invalid={!!passwordError}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>

        {inviteOpen ? (
          <Field label="Invite code (optional)">
            <Input
              value={referralCode}
              onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
              placeholder="From whoever invited you"
              autoCapitalize="characters"
              maxLength={32}
              className="font-mono tracking-widest"
              autoFocus
            />
          </Field>
        ) : (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="text-sm font-semibold text-primary hover:underline"
          >
            Have an invite code?
          </button>
        )}

        {generalError ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {generalError}
          </p>
        ) : null}

        <Button type="submit" className="w-full" disabled={!ready || signUp.isPending}>
          {signUp.isPending && <Loader2 className="size-4 animate-spin" />}
          Create account
        </Button>

        {!ready ? (
          <p className="text-center text-xs text-muted-foreground">Still needed: {missing.join(', ')}.</p>
        ) : null}

        <p className="text-center text-xs leading-relaxed text-muted-foreground">
          By continuing you agree to Virgo&rsquo;s{' '}
          <Link href="/legal" className="text-primary hover:underline">
            Terms
          </Link>{' '}
          and{' '}
          <Link href="/legal?tab=privacy" className="text-primary hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link href="/sign-in" className="font-semibold text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
