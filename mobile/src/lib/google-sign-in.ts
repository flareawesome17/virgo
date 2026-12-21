import * as WebBrowser from 'expo-web-browser';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authApi, type GoogleSignInClaim } from '@/src/api';

/**
 * Sign in with Google, the phone's half.
 *
 * No Google SDK and no new native module: Google's page opens in the system's
 * own sign-in sheet (expo-web-browser's auth session: an
 * ASWebAuthenticationSession on iPhone, a Custom Tab on Android), which is
 * what Google asks apps to use instead of a web view. Google sends that sheet
 * to the API, which checks Google's answer, finds or makes the account, and
 * sends the sheet on to this app's own address with a one-time code. The
 * sheet hands that address to the app and closes. The code is worth nothing
 * without the secret the app was given when it started, which never leaves
 * the app, so an address caught by anything else signs nobody in. The whole
 * trip is in api/src/auth/google-sign-in.service.ts.
 */

/** Where the API sends the sheet when Google is done. The app's own scheme (app.json). */
export const GOOGLE_RETURN = 'virgo://google-return';

/** Whether an address is Google sign-in's answer coming back to the app. */
export function isGoogleReturn(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/google-return(?:[/?#]|$)/i.test(url);
}

/** A sign-in that came back without a code, with the API's word for why. */
export class GoogleSignInError extends Error {
  constructor(readonly word: string) {
    super(googleFailure(word));
  }
}

/** The words for each reason the API gives for coming back without a code. */
export function googleFailure(word: string | null | undefined): string {
  switch (word) {
    case 'expired':
      return 'That sign-in took too long or was already used. Try Continue with Google again.';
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

const LAST_ANSWER = 'virgo.googleSignIn.available';

/** Whether this server signs in with Google. False when it cannot be asked. */
export async function googleSignInAvailable(): Promise<boolean> {
  try {
    const yes = (await authApi.googleAvailable()).available === true;
    AsyncStorage.setItem(LAST_ANSWER, yes ? '1' : '0').catch(() => undefined);
    return yes;
  } catch {
    return false;
  }
}

/**
 * The answer last time, read from the phone at once, so the button's room can
 * be kept while the server is asked (board 281): Sign in jumped up and down
 * as the buttons under it arrived. Null the first time.
 */
export async function lastGoogleAnswer(): Promise<boolean | null> {
  try {
    const saved = await AsyncStorage.getItem(LAST_ANSWER);
    return saved === null ? null : saved === '1';
  } catch {
    return null;
  }
}

/**
 * Sends the person to Google in the system's sheet, and brings back what the
 * session is claimed with. Null when they closed the sheet or chose Cancel,
 * which is a change of mind and not an error.
 */
export async function askGoogle(): Promise<GoogleSignInClaim | null> {
  const begun = await authApi.startGoogle('phone');
  const result = await WebBrowser.openAuthSessionAsync(begun.url, GOOGLE_RETURN);
  if (result.type !== 'success') return null;

  const query = result.url.includes('?') ? result.url.slice(result.url.indexOf('?') + 1) : '';
  const answer = new URLSearchParams(query.split('#')[0]);
  const word = answer.get('error');
  if (word === 'cancelled') return null;
  if (word) throw new GoogleSignInError(word);

  const attempt = answer.get('attempt');
  const code = answer.get('code');
  // Only this sign-in's answer: anything else is a stale or foreign address.
  if (!code || attempt !== begun.attempt) throw new GoogleSignInError('expired');
  return { attempt, secret: begun.secret, code };
}
