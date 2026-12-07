import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { createTokenVault, type SecureStorage } from '@/src/lib/token-vault';

/**
 * Token storage.
 *
 * On a phone the pair lives in the keychain (iOS) or the Keystore (Android);
 * token-vault.ts says why, and moves tokens across from AsyncStorage, where
 * older versions kept them. The web build has no keychain and keeps
 * AsyncStorage, which is localStorage there.
 *
 * AFTER_FIRST_UNLOCK so a background task can still read them while the phone
 * is locked, THIS_DEVICE_ONLY so no backup or transfer carries them to
 * another phone. Android ignores the option: Keystore keys never leave the
 * device, and app.json turns Android backups off besides.
 */
const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const keychain: SecureStorage | null =
  Platform.OS === 'web'
    ? null
    : {
        get: (key) => SecureStore.getItemAsync(key, KEYCHAIN_OPTIONS),
        set: (key, value) => SecureStore.setItemAsync(key, value, KEYCHAIN_OPTIONS),
        remove: (key) => SecureStore.deleteItemAsync(key, KEYCHAIN_OPTIONS),
      };

const vault = createTokenVault(keychain, AsyncStorage);

/**
 * Cached in memory so the request path does not await storage on every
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

/**
 * Writes to storage, one at a time and in order.
 *
 * The keychain has no multiSet: a pair is two writes, a sign-out two deletes,
 * and nothing promises that a sign-out's deletes land after the writes of the
 * sign-in just before it. Each write here waits for the last, then stores the
 * pair as it is in memory when it runs, so storage always ends on the newest
 * pair, whatever order the calls came in.
 */
let writing: Promise<void> = Promise.resolve();

function persist(): Promise<void> {
  const run = writing.then(() =>
    vault.save({ access: accessToken, refresh: refreshToken }),
  );
  writing = run.catch(() => undefined);
  return run;
}

export function getTokenGeneration(): number {
  return generation;
}

export async function hydrateTokens(): Promise<void> {
  if (hydrated) return;
  const started = generation;
  try {
    const { tokens, rewrite } = await vault.load();
    // A sign-in or sign-out that landed during the read is newer than what
    // was read, and wins.
    if (started === generation) {
      accessToken = tokens.access;
      refreshToken = tokens.refresh;
      // Moves an older version's tokens into the keychain, or clears a
      // deleted install's out of it. Not awaited: the session works from
      // memory now, and a move that fails is tried again on the next launch.
      if (rewrite) persist().catch(() => undefined);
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
  await persist();
}

export async function clearTokens(): Promise<void> {
  generation += 1;
  accessToken = null;
  refreshToken = null;
  await persist();
}
