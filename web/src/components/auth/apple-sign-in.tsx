'use client';

import { useCallback, useEffect, useRef, useState, type SVGProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { authApi, type AppleWebClaim, type TwoFactorLoginRequired } from '@/api';
import { Button } from '@/components/ui/button';
import { useAuth, type AuthError } from '@/hooks/useAuth';

/**
 * "Continue with Apple" on the web and in the desktop app.
 *
 * The phone asks Apple itself. A browser is sent to Apple's page, and Apple
 * answers the API, which sends an answer back here; the trip is described in
 * api/src/auth/apple-web.service.ts.
 *
 *   web      this tab goes to Apple and comes back to /apple-return, which
 *            claims the session with the secret this page left behind
 *   desktop  Apple's page opens in the system browser, and this window asks
 *            the app's own server for the answer until it arrives
 *            (lib/apple-desktop-handoff.ts)
 *
 * Draws nothing until the API says it is set up for this.
 */

const IS_DESKTOP = process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1';
const PENDING_KEY = 'virgo.apple-sign-in';
/** As long as the API keeps a sign-in open. */
const WAIT_MS = 10 * 60_000;
const POLL_MS = 1500;

/** What the web leaves behind before it goes to Apple, for /apple-return. */
export interface PendingAppleSignIn {
  attempt: string;
  secret: string;
  /** Where to go once signed in: a path in this app. */
  next: string;
}

function rememberPending(pending: PendingAppleSignIn): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch {
    // Storage refused: the return page will say the sign-in was lost.
  }
}

/** The sign-in this tab began, if it began one, forgotten as it is read. */
export function takePendingAppleSignIn(): PendingAppleSignIn | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAppleSignIn>;
    if (typeof parsed.attempt !== 'string' || typeof parsed.secret !== 'string') return null;
    const next = typeof parsed.next === 'string' && /^\/(?![/\\])/.test(parsed.next) ? parsed.next : '/';
    return { attempt: parsed.attempt, secret: parsed.secret, next };
  } catch {
    return null;
  }
}

/** The words for each reason the API gives for coming back without a code. */
export function appleFailure(word: string | null | undefined): string {
  switch (word) {
    case 'cancelled':
      return 'Apple sign-in was closed before it finished.';
    case 'expired':
      return 'That sign-in took too long or was already used. Choose Continue with Apple again.';
    case 'no-email':
      return 'Apple did not share an email address, so an account could not be made. Sign up with email, or allow your email in your Apple ID settings and try again.';
    case 'other-apple-id':
      return 'That email already belongs to an account that signs in with a different Apple ID.';
    default:
      return 'Apple could not confirm that sign-in. Try again.';
  }
}

/** Whether this server signs in with Apple from a browser. */
export function useAppleWebAvailable(): boolean {
  const { data } = useQuery({
    queryKey: ['auth', 'apple-web'],
    queryFn: () => authApi.appleWebAvailable(),
    staleTime: 10 * 60_000,
    retry: false,
  });
  return data?.available === true;
}

/** Apple's mark, for the button Apple's guidelines describe. */
export function AppleMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

/**
 * Claims a session for a sign-in Apple has answered, and keeps what the
 * person still has to decide: a code to enter, or a pause to lift.
 */
export function useAppleClaim(onChallenge: (challenge: TwoFactorLoginRequired) => void) {
  const { claimAppleSignIn } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState<{ claim: AppleWebClaim; message: string } | null>(null);

  const claim = useCallback(
    (input: AppleWebClaim) => {
      setError(null);
      setPaused(null);
      claimAppleSignIn.mutate(input, {
        onSuccess: (result) => {
          if ('twoFactorRequired' in result) onChallenge(result);
          // Otherwise the session is set and the page moves on by itself.
        },
        onError: (err: Error) => {
          const authError = err as AuthError;
          if (authError.code === 'ACCOUNT_DISABLED' && !input.unpause) {
            setPaused({ claim: input, message: err.message || 'You paused this account.' });
            return;
          }
          setError(err.message || appleFailure(null));
        },
      });
    },
    [claimAppleSignIn, onChallenge],
  );

  return {
    claim,
    claiming: claimAppleSignIn.isPending,
    error,
    setError,
    paused,
    unpause: () => paused && claim({ ...paused.claim, unpause: true }),
    keepPaused: () => setPaused(null),
  };
}

/** The pause, and the way back from it, as the password form offers it. */
export function PausedNotice({
  message,
  busy,
  onUnpause,
  onDismiss,
}: {
  message: string;
  busy: boolean;
  onUnpause: () => void;
  onDismiss: () => void;
}) {
  return (
    <div role="alert" className="rounded-md border bg-muted/50 p-3 text-left text-sm">
      <p className="font-semibold">This account is paused</p>
      <p className="mt-1 text-muted-foreground">{message} Unpause it now and sign in?</p>
      <div className="mt-3 flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={onUnpause}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Unpause and sign in
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
          Not now
        </Button>
      </div>
    </div>
  );
}

export function AppleSignInButton({
  next,
  onChallenge,
}: {
  next: string;
  onChallenge: (challenge: TwoFactorLoginRequired) => void;
}) {
  const available = useAppleWebAvailable();
  const { claim, claiming, error, setError, paused, unpause, keepPaused } = useAppleClaim(onChallenge);
  const [starting, setStarting] = useState(false);
  /** Desktop only: the sign-in open in the system browser. */
  const [waiting, setWaiting] = useState<{ attempt: string; secret: string; url: string } | null>(null);
  // The latest claim, so a re-render does not start the asking over.
  const claimRef = useRef(claim);
  useEffect(() => {
    claimRef.current = claim;
  });

  // Desktop: ask the app's own server until Apple's answer is there. Asked at
  // once when the window comes back to the front, which is when it matters.
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const until = Date.now() + WAIT_MS;
    const statusUrl = `/apple/return/status?attempt=${encodeURIComponent(waiting.attempt)}`;

    const ask = async () => {
      if (stopped) return;
      clearTimeout(timer);
      if (Date.now() > until) {
        setWaiting(null);
        setError(appleFailure('expired'));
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
          if (answer.error !== 'cancelled') setError(appleFailure(answer.error));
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
      const begun = await authApi.startAppleWeb(IS_DESKTOP ? 'desktop' : 'web');
      if (IS_DESKTOP) {
        // The shell hands this to the system browser; the window stays here.
        window.open(begun.url, '_blank', 'noopener');
        setWaiting({ attempt: begun.attempt, secret: begun.secret, url: begun.url });
        setStarting(false);
        return;
      }
      rememberPending({ attempt: begun.attempt, secret: begun.secret, next });
      // Stays busy while the tab leaves for Apple.
      window.location.assign(begun.url);
    } catch (err) {
      setStarting(false);
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Apple sign-in is not available right now. Try again in a moment.',
      );
    }
  };

  const cancel = () => {
    if (waiting) {
      void fetch(`/apple/return/status?attempt=${encodeURIComponent(waiting.attempt)}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
    setWaiting(null);
  };

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>

      {waiting ? (
        <div className="rounded-lg border bg-muted/40 p-3 text-center text-sm" aria-live="polite">
          <p className="flex items-center justify-center gap-2 font-medium">
            <Loader2 className="size-4 animate-spin" />
            Finish signing in with Apple in your browser
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Virgo carries on here once Apple is done.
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
        // Apple's button: its mark and its words, black on light and white on
        // dark, as Apple's guidelines ask, at the height of the form's own.
        <button
          type="button"
          onClick={start}
          disabled={busy}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-black text-[15px] font-medium text-white transition-opacity outline-none hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-white dark:text-black"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <AppleMark className="size-[17px] -mt-0.5" />}
          Continue with Apple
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
