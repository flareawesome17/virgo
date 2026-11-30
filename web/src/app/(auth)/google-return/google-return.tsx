'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import type { TwoFactorLoginRequired } from '@/api';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { TwoFactorChallenge } from '@/components/two-factor-challenge';
import { useAuth } from '@/hooks/useAuth';
import { PausedNotice } from '@/components/auth/apple-sign-in';
import {
  googleFailure,
  takePendingGoogleSignIn,
  useGoogleClaim,
} from '@/components/auth/google-sign-in';

/**
 * Where the web comes back to from Google.
 *
 * The API sends the browser here with the sign-in and its one-time code after
 * a `#`, which the browser keeps to itself. This page clears it from the
 * address, then claims the session with the secret the sign-in page left in
 * this tab before it went. The code without the secret is no use, so a link
 * to this page with somebody else's code signs nobody in.
 */
export function GoogleReturn() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  /** Where the sign-in page was headed. Only read once signed in, so no state. */
  const next = useRef('/');
  const [failure, setFailure] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<TwoFactorLoginRequired | null>(null);
  const onChallenge = useCallback((c: TwoFactorLoginRequired) => setChallenge(c), []);
  const { claim, claiming, error, paused, unpause, keepPaused } = useGoogleClaim(onChallenge);
  const begun = useRef(false);

  // The address and this tab's storage are read after mount, so the server and
  // the browser render alike; and once, because a second claim would find the
  // first had spent it.
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;

    const answer = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState(null, '', window.location.pathname);
    const pending = takePendingGoogleSignIn();
    if (pending) next.current = pending.next;

    const word = answer.get('error');
    if (word === 'cancelled') {
      // Closing Google's page was a change of mind, not a problem.
      router.replace(pending && pending.next !== '/' ? `/sign-in?next=${encodeURIComponent(pending.next)}` : '/sign-in');
      return;
    }
    const attempt = answer.get('attempt');
    const code = answer.get('code');
    const problem = word
      ? googleFailure(word)
      : !pending || !attempt || !code || pending.attempt !== attempt
        ? 'This sign-in was started in another tab or browser, or has already been used. Choose Continue with Google again.'
        : null;
    if (problem || !pending || !attempt || !code) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailure(problem ?? googleFailure(null));
      return;
    }
    claim({ attempt, secret: pending.secret, code });
  }, [claim, router]);

  useEffect(() => {
    if (isAuthenticated) router.replace(next.current);
  }, [isAuthenticated, router]);

  if (challenge) {
    return (
      <TwoFactorChallenge
        challengeToken={challenge.challengeToken}
        email={challenge.email}
        onSuccess={() => router.replace(next.current)}
        onCancel={() => router.replace('/sign-in')}
      />
    );
  }

  const problem = failure ?? error;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-sm text-center">
          {problem ? (
            <>
              <TriangleAlert className="mx-auto size-10 text-warning" />
              <h1 className="mt-5 text-2xl font-bold tracking-tight">Google sign-in did not finish</h1>
              <p role="alert" className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {problem}
              </p>
              <Button className="mt-6 w-full" asChild>
                <Link href="/sign-in">Back to sign in</Link>
              </Button>
            </>
          ) : paused ? (
            <>
              <h1 className="mb-4 text-2xl font-bold tracking-tight">Welcome back</h1>
              <PausedNotice
                message={paused.message}
                busy={claiming}
                onUnpause={unpause}
                onDismiss={() => {
                  keepPaused();
                  router.replace('/sign-in');
                }}
              />
            </>
          ) : (
            <>
              <Loader2 className="mx-auto size-8 animate-spin text-muted-foreground" />
              <h1 className="mt-5 text-xl font-semibold tracking-tight">Signing you in…</h1>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
