import { errorLine, isDeveloperText } from '@/src/lib/say-error';

/**
 * Why a sign-in or a sign-up was refused, in one line.
 *
 * Not errorLine alone: everywhere else a 401 means the session has ended, and
 * it says "Sign in again to carry on". Here a 401 is the answer itself, and
 * the server's own words say it: "Invalid email or password".
 */
export function authErrorLine(err: unknown): string {
  const reason = err && typeof err === 'object' ? (err as { reason?: unknown }).reason : undefined;
  return typeof reason === 'string' && !isDeveloperText(reason) ? reason : errorLine(err);
}
