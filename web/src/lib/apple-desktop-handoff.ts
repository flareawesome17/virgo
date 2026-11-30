/**
 * The desktop app's half of signing in with Apple: how Apple's answer gets
 * from the system browser back into the app's window.
 *
 * The app cannot show Apple's page itself (the shell sends every other site to
 * the system browser, and Apple will not send anybody back to a 127.0.0.1
 * page it was not opened from), so the sign-in happens in the browser. When
 * Apple has answered, the API sends that browser to this app's own server, on
 * this computer, with the one-time code. The window has been asking that same
 * server for its sign-in all along, and picks the code up from here.
 *
 * Only a sign-in the window is waiting for is taken: a code for anything else
 * is turned away, so nothing a web page sends the browser to can fill this up
 * or answer a sign-in the window did not start. And the code is no use alone:
 * the claim needs the secret only the window holds.
 *
 * Kept on globalThis, not in this module, so the two route handlers share one
 * map however Next bundles them. It only ever runs in the desktop app's own
 * server, which serves one person.
 *
 * Sign in with Google comes back the same way, to /google/return, and shares
 * this store: attempts are random ids from different tables, so they never
 * meet.
 */

export const IS_DESKTOP_SERVER = process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1';

/** As long as the API keeps a sign-in open. */
const WAIT_MS = 10 * 60_000;
/** More than one person could start by hand, so far fewer than anything could fill. */
const MAX_WAITING = 20;

/** The failure words the API sends; anything else is read as 'failed'. */
const FAILURES = new Set([
  'cancelled',
  'expired',
  'no-email',
  'other-apple-id',
  'other-google-account',
  'email-in-use',
  'failed',
]);
/** The shape of an attempt id and a code: URL-safe base64. */
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

interface Waiting {
  since: number;
  code?: string;
  error?: string;
}

const store = globalThis as typeof globalThis & {
  __virgoAppleHandoff?: Map<string, Waiting>;
};

function waiting(): Map<string, Waiting> {
  store.__virgoAppleHandoff ??= new Map();
  const map = store.__virgoAppleHandoff;
  const now = Date.now();
  for (const [attempt, entry] of map) {
    if (now - entry.since > WAIT_MS) map.delete(attempt);
  }
  return map;
}

export function isAttemptId(value: string | null): value is string {
  return !!value && TOKEN.test(value);
}

/**
 * What the window learns when it asks: nothing yet, or Apple's answer, which
 * is handed over once and then forgotten. Asking is also how the window says
 * it is waiting.
 */
export function collect(attempt: string): { code: string } | { error: string } | { waiting: true } | null {
  const map = waiting();
  const entry = map.get(attempt);
  if (!entry) {
    if (map.size >= MAX_WAITING) return null;
    map.set(attempt, { since: Date.now() });
    return { waiting: true };
  }
  if (entry.code) {
    map.delete(attempt);
    return { code: entry.code };
  }
  if (entry.error) {
    map.delete(attempt);
    return { error: entry.error };
  }
  return { waiting: true };
}

/**
 * Apple's answer, from the browser. False when the window is not waiting for
 * this sign-in, or already has its answer.
 */
export function deliver(attempt: string, answer: { code?: string | null; error?: string | null }): boolean {
  const entry = waiting().get(attempt);
  if (!entry || entry.code || entry.error) return false;
  if (answer.code && TOKEN.test(answer.code)) {
    entry.code = answer.code;
    return true;
  }
  entry.error = answer.error && FAILURES.has(answer.error) ? answer.error : 'failed';
  return true;
}

/** The window gave up waiting: Cancel, or the screen closed. */
export function forget(attempt: string): void {
  waiting().delete(attempt);
}
