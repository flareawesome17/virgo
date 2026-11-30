'use client';

import { useCallback, useEffect, useRef, useState, type SVGProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { authApi, type GoogleSignInClaim, type TwoFactorLoginRequired } from '@/api';
import { Button } from '@/components/ui/button';
import { PausedNotice } from '@/components/auth/apple-sign-in';
import { useAuth, type AuthError } from '@/hooks/useAuth';

/**
 * "Continue with Google" on the web and in the desktop app.
 *
 * Google's page answers the API, which sends an answer back here; the trip is
 * described in api/src/auth/google-sign-in.service.ts. As with Apple:
 *
 *   web      this tab goes to Google and comes back to /google-return, which
 *            claims the session with the secret this page left behind
 *   desktop  Google's page opens in the system browser, and this window asks
 *            the app's own server for the answer until it arrives
 *            (lib/apple-desktop-handoff.ts, which both share)
 *
 * Draws nothing until the API says it is set up for this.
 */

const IS_DESKTOP = process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1';
const PENDING_KEY = 'virgo.google-sign-in';
/** As long as the API keeps a sign-in open. */
const WAIT_MS = 10 * 60_000;
const POLL_MS = 1500;

/** What the web leaves behind before it goes to Google, for /google-return. */
export interface PendingGoogleSignIn {
  attempt: string;
  secret: string;
  /** Where to go once signed in: a path in this app. */
  next: string;
}

function rememberPending(pending: PendingGoogleSignIn): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Storage refused: the return page will say the sign-in was lost.
  }
}

/** The sign-in this tab began, if it began one, forgotten as it is read. */
export function takePendingGoogleSignIn(): PendingGoogleSignIn | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingGoogleSignIn>;
    if (typeof parsed.attempt !== 'string' || typeof parsed.secret !== 'string') return null;
    const next = typeof parsed.next === 'string' && /^\/(?![/\\])/.test(parsed.next) ? parsed.next : '/';
    return { attempt: parsed.attempt, secret: parsed.secret, next };
  } catch {
    return null;
  }
}

/** The words for each reason the API gives for coming back without a code. */
export function googleFailure(word: string | null | undefined): string {
  switch (word) {
    case 'cancelled':
      return 'Google sign-in was closed before it finished.';
    case 'expired':
      return 'That sign-in took too long or was already used. Choose Continue with Google again.';
    case 'no-email':
      return 'Google did not share a confirmed email address, so an account could not be made. Sign up with email instead.';
    case 'other-google-account':
      return 'That email already belongs to an account that signs in with a different Google account.';
    case 'email-in-use':
      return 'That email already has a Virgo account. Sign in with your email and password instead.';
    default:
      return 'Google could not confirm that sign-in. Try again.';
  }
}

/** Whether this server signs in with Google. */
export function useGoogleAvailable(): boolean {
  const { data } = useQuery({
    queryKey: ['auth', 'google'],
    queryFn: () => authApi.googleAvailable(),
    staleTime: 10 * 60_000,
    retry: false,
  });
  return data?.available === true;
}

/** Google's "G", in its own four colours, as its branding guidelines ask. */
export function GoogleMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden {...props}>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * Claims a session for a sign-in Google has answered, and keeps what the
 * person still has to decide: a code to enter, or a pause to lift.
 */
export function useGoogleClaim(onChallenge: (challenge: TwoFactorLoginRequired) => void) {
  const { claimGoogleSignIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState<{ claim: GoogleSignInClaim; message: string } | null>(null);
  const [claiming, setClaiming] = useState(false);

  // The mutation's own promise, and busy kept here, rather than mutate's
  // callbacks and isPending: those reach only a component that stayed
  // subscribed throughout, and the return page claims from an effect, which
  // React may run, undo and run again.
  const { mutateAsync } = claimGoogleSignIn;
  const claim = useCallback(
    (input: GoogleSignInClaim) => {
      setError(null);
      setPaused(null);
      setClaiming(true);
      mutateAsync(input).then(
        (result) => {
          setClaiming(false);
          if ('twoFactorRequired' in result) onChallenge(result);
          // Otherwise the session is set and the page moves on by itself.
        },
        (err: Error) => {
          setClaiming(false);
          const authError = err as AuthError;
          if (authError.code === 'ACCOUNT_DISABLED' && !input.unpause) {
            setPaused({ claim: input, message: err.message || 'You paused this account.' });
            return;
          }
          setError(err.message || googleFailure(null));
        },
      );
    },
    [mutateAsync, onChallenge],
  );

  return {
    claim,
    claiming,
    error,
    setError,
    paused,
    unpause: () => paused && claim({ ...paused.claim, unpause: true }),
    keepPaused: () => setPaused(null),
  };
}

export function GoogleSignInButton({
  next,
  onChallenge,
}: {
  next: string;
  onChallenge: (challenge: TwoFactorLoginRequired) => void;
}) {
  const available = useGoogleAvailable();
  const { claim, claiming, error, setError, paused, unpause, keepPaused } = useGoogleClaim(onChallenge);
  const [starting, setStarting] = useState(false);
  /** Desktop only: the sign-in open in the system browser. */
  const [waiting, setWaiting] = useState<{ attempt: string; secret: string; url: string } | null>(null);
  // The latest claim, so a re-render does not start the asking over.
  const claimRef = useRef(claim);
  useEffect(() => {
    claimRef.current = claim;
  });

  // Desktop: ask the app's own server until Google's answer is there. Asked
  // at once when the window comes back to the front, which is when it matters.
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + WAIT_MS;
    const statusUrl = `/google/return/status?attempt=${encodeURIComponent(waiting.attempt)}`;

    const ask = async () => {
      if (stopped) return;
      clearTimeout(timer);
      if (Date.now() > until) {
        setWaiting(null);
        setError(googleFailure('expired'));
        return;
      }
      try {
        const response = await fetch(statusUrl, { cache: 'no-store' });
        const answer = response.ok ? ((await response.json()) as { code?: string; error?: string }) : null;
        if (stopped) return;
        if (answer?.code) {
          stopped = true;
          setWaiting(null);
          claimRef.current({ attempt: waiting.attempt, secret: waiting.secret, code: answer.code });
          return;
        }
        if (answer?.error) {
          stopped = true;
          setWaiting(null);
          if (answer.error !== 'cancelled') setError(googleFailure(answer.error));
          return;
        }
      } catch {
        // The app's own server, on this computer: asked again shortly.
      }
      if (!stopped) timer = setTimeout(ask, POLL_MS);
    };

    const onFront = () => {
      if (document.visibilityState === 'visible') void ask();
    };
    void ask();
    window.addEventListener('focus', onFront);
    document.addEventListener('visibilitychange', onFront);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', onFront);
      document.removeEventListener('visibilitychange', onFront);
    };
  }, [waiting, setError]);

  if (!available) return null;

  const busy = starting || claiming;

  const start = async () => {
    if (busy || waiting) return;
    setError(null);
    keepPaused();
    setStarting(true);
    try {
      const begun = await authApi.startGoogle(IS_DESKTOP ? 'desktop' : 'web');
      if (IS_DESKTOP) {
        // The shell hands this to the system browser; the window stays here.
        window.open(begun.url, '_blank', 'noopener');
        setWaiting({ attempt: begun.attempt, secret: begun.secret, url: begun.url });
        setStarting(false);
        return;
      }
      rememberPending({ attempt: begun.attempt, secret: begun.secret, next });
      // Stays busy while the tab leaves for Google.
      window.location.assign(begun.url);
    } catch (err) {
      setStarting(false);
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Google sign-in is not available right now. Try again in a moment.',
      );
    }
  };

  const cancel = () => {
    if (waiting) {
      void fetch(`/google/return/status?attempt=${encodeURIComponent(waiting.attempt)}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
    setWaiting(null);
  };

  return (
    <div className="grid gap-3">
      {waiting ? (
        <div className="rounded-lg border bg-muted/40 p-3 text-center text-sm" aria-live="polite">
          <p className="flex items-center justify-center gap-2 font-medium">
            <Loader2 className="size-4 animate-spin" />
            Finish signing in with Google in your browser
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Virgo carries on here once Google is done.
          </p>
          <div className="mt-3 flex justify-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => window.open(waiting.url, '_blank', 'noopener')}
            >
              Open it again
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        // Google's button: its "G" and its words, on white with a grey edge in
        // the light and on near-black in the dark, as its guidelines describe,
        // at the height of the form's own.
        <button
          type="button"
          onClick={start}
          disabled={busy}
          className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-[#747775] bg-white text-[15px] font-medium text-[#1f1f1f] transition-colors outline-none hover:bg-[#f7f8f8] focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:border-[#8e918f] dark:bg-[#131314] dark:text-[#e3e3e3] dark:hover:bg-[#1c1c1d]"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <GoogleMark className="size-[18px]" />}
          Continue with Google
        </button>
      )}

      {paused && (
        <PausedNotice message={paused.message} busy={claiming} onUnpause={unpause} onDismiss={keepPaused} />
      )}

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
