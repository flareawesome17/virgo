import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Token storage.
 *
 * AsyncStorage rather than SecureStore because the app already depends on it
 * and the web build has no SecureStore equivalent. Note this is unencrypted —
 * on a rooted or jailbroken device the refresh token is readable. That is the
 * same exposure the previous backend client had, so this migration does not make it
 * worse, but expo-secure-store on native is the upgrade path if it matters.
 */
const ACCESS_KEY = 'virgo.auth.accessToken';
const REFRESH_KEY = 'virgo.auth.refreshToken';

/**
 * Cached in memory so the request path does not await AsyncStorage on every
 * call. Storage stays the source of truth across app restarts.
 */
let accessToken: string | null = null;
let refreshToken: string | null = null;
let hydrated = false;

/**
 * Which session the tokens in hand belong to. Bumped by every sign-in
 * (setTokens) and every sign-out (clearTokens); a refresh rotates the pair
 * within the same session and leaves it alone.
 *
 * A refresh is a round trip, and a session can end or begin while one is out.
 * Its answer used to be written regardless: signing out mid-refresh had the
 * new pair land after the tokens were cleared, signing the account straight
 * back in, and if someone else had signed in meanwhile, their tokens were
 * overwritten with the last person's. A refresh notes the generation it began
 * under and stores its answer only if that is still the one (setRefreshedTokens).
 */
let generation = 0;

export function getTokenGeneration(): number {
  return generation;
}

export async function hydrateTokens(): Promise<void> {
  if (hydrated) return;
  const started = generation;
  try {
    const pairs = await AsyncStorage.multiGet([ACCESS_KEY, REFRESH_KEY]);
    // A sign-in or sign-out that landed during the read is newer than what
    // was read, and wins.
    if (started === generation) {
      accessToken = pairs.find(([k]) => k === ACCESS_KEY)?.[1] ?? null;
      refreshToken = pairs.find(([k]) => k === REFRESH_KEY)?.[1] ?? null;
    }
  } catch {
    if (started === generation) {
      accessToken = null;
      refreshToken = null;
    }
  }
  hydrated = true;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

/** A new session's pair: a sign-in, or a change that issues a fresh session. */
export async function setTokens(
  access: string,
  refresh: string,
): Promise<void> {
  generation += 1;
  await storeTokens(access, refresh);
}

/**
 * A refreshed pair, stored only if the session it was refreshed for is still
 * the one in hand. False when it was not, and nothing was written.
 *
 * The check and the in-memory write happen in one synchronous step, so no
 * sign-out or sign-in can slip between them.
 */
export async function setRefreshedTokens(
  access: string,
  refresh: string,
  forGeneration: number,
): Promise<boolean> {
  if (forGeneration !== generation) return false;
  await storeTokens(access, refresh);
  return true;
}

async function storeTokens(access: string, refresh: string): Promise<void> {
  accessToken = access;
  refreshToken = refresh;
  await AsyncStorage.multiSet([
    [ACCESS_KEY, access],
    [REFRESH_KEY, refresh],
  ]);
}

export async function clearTokens(): Promise<void> {
  generation += 1;
  accessToken = null;
  refreshToken = null;
  await AsyncStorage.multiRemove([ACCESS_KEY, REFRESH_KEY]);
}
