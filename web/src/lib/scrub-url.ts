/**
 * A URL with its credentials taken out, for anything that leaves the browser.
 *
 * Several pages here are opened from an emailed link whose query string is a
 * bearer credential: /reset-password?token=… signs whoever holds it into the
 * account, and verify-email, confirm-email and not-me work the same way. The
 * Apple and Google return pages carry a code in the fragment. Analytics records
 * the URL of every page it sees, so without this a live reset token sat in a
 * third party's event store for as long as it stayed unspent.
 *
 * Values are replaced, not keys dropped, so a funnel can still tell a reset
 * page opened from a link from one opened without. The fragment always goes:
 * nothing reads analytics from it, and it is where the sign-in returns put
 * their code.
 */

/** Query keys whose values are, or may be, a credential. */
const SECRET_KEY = /token|code|secret|state|attempt|signature|sig|otp|password|key/i;

export const REDACTED = 'redacted';

export function scrubUrl(url: string): string {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // Not absolute (or not a URL at all): keep the path, lose the rest.
    return url.split(/[?#]/)[0];
  }
  parsed.hash = '';
  for (const key of new Set(parsed.searchParams.keys())) {
    if (SECRET_KEY.test(key)) parsed.searchParams.set(key, REDACTED);
  }
  return parsed.toString();
}

/** Property names PostHog fills with a URL, on events and on the person. */
export const URL_PROPERTIES = [
  '$current_url',
  '$referrer',
  '$initial_current_url',
  '$initial_referrer',
  '$session_entry_url',
  '$session_entry_referrer',
  '$exception_source',
] as const;

/** Scrubs every URL-valued property in `bag`, in place. */
export function scrubUrlProperties(bag: Record<string, unknown> | undefined | null): void {
  if (!bag) return;
  for (const name of URL_PROPERTIES) {
    const value = bag[name];
    if (typeof value === 'string') bag[name] = scrubUrl(value);
  }
}
