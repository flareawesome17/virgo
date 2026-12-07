/**
 * Where a phone keeps the session tokens, and how they leave the old place.
 *
 * They used to sit in AsyncStorage, a plain file inside the app's data. Both
 * platforms copy that file: an iPhone backup or transfer to a new phone, and
 * Android's auto backup to Google Drive. Restore one and the new phone comes
 * up signed in to the same session. So on a phone the tokens now live in the
 * keychain (iOS) or the Keystore (Android), with an accessibility that keeps
 * them out of every backup. The web build has neither and keeps localStorage.
 *
 * Pure logic, with storage handed in, so it can be tested without a device.
 * tokens.ts wires in the real modules.
 */

export const ACCESS_KEY = 'virgo.auth.accessToken';
export const REFRESH_KEY = 'virgo.auth.refreshToken';

/**
 * Set in AsyncStorage the first time this install puts tokens in the
 * keychain.
 *
 * The iOS keychain outlives the app: delete Virgo, install it again, and the
 * last session's tokens are still there. Without a marker that reinstall
 * would open signed in, which it never did before. AsyncStorage goes with the
 * app, so no marker means a fresh install, and anything in the keychain is
 * left over from an old one and is wiped.
 */
export const MARKER_KEY = 'virgo.auth.keychain';

export type StoredTokens = {
  access: string | null;
  refresh: string | null;
};

/** The keychain or Keystore. Null on the web, which has neither. */
export type SecureStorage = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

/** AsyncStorage, or the part of it used here. */
export type PlainStorage = {
  multiGet(keys: string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiSet(pairs: [string, string][]): Promise<void>;
  multiRemove(keys: string[]): Promise<void>;
};

export type LoadedTokens = {
  tokens: StoredTokens;
  /**
   * True when storage is not yet the way save() leaves it: tokens still in
   * AsyncStorage from an older version, or keychain leftovers from a deleted
   * install. Saving what was loaded puts it right.
   */
  rewrite: boolean;
};

const NO_TOKENS: StoredTokens = { access: null, refresh: null };

export function createTokenVault(secure: SecureStorage | null, plain: PlainStorage) {
  async function readPlain(keys: string[]): Promise<Map<string, string | null>> {
    return new Map(await plain.multiGet(keys));
  }

  async function load(): Promise<LoadedTokens> {
    const found = await readPlain([ACCESS_KEY, REFRESH_KEY, MARKER_KEY]);
    const legacy: StoredTokens = {
      access: found.get(ACCESS_KEY) ?? null,
      refresh: found.get(REFRESH_KEY) ?? null,
    };
    if (!secure) return { tokens: legacy, rewrite: false };

    // Tokens from before the move. They are the session in use, so they win
    // over anything in the keychain, and the rewrite moves them across.
    if (legacy.access !== null || legacy.refresh !== null) {
      return { tokens: legacy, rewrite: true };
    }
    if (found.get(MARKER_KEY) == null) {
      return { tokens: NO_TOKENS, rewrite: true };
    }
    const [access, refresh] = await Promise.all([
      secure.get(ACCESS_KEY),
      secure.get(REFRESH_KEY),
    ]);
    return { tokens: { access, refresh }, rewrite: false };
  }

  async function save(tokens: StoredTokens): Promise<void> {
    if (!secure) {
      if (tokens.access !== null && tokens.refresh !== null) {
        await plain.multiSet([
          [ACCESS_KEY, tokens.access],
          [REFRESH_KEY, tokens.refresh],
        ]);
      } else {
        await plain.multiRemove([ACCESS_KEY, REFRESH_KEY]);
      }
      return;
    }

    // The marker goes down before the keychain is written, so a keychain
    // entry is never without one. Stopped partway, the worst outcome is a
    // signed-out launch.
    if (tokens.access !== null || tokens.refresh !== null) {
      await plain.multiSet([[MARKER_KEY, '1']]);
    }
    await writeSecure(secure, ACCESS_KEY, tokens.access);
    await writeSecure(secure, REFRESH_KEY, tokens.refresh);
    // Last, so a keychain that refused the write leaves the old copy in place
    // to be moved on the next launch rather than losing the session.
    await plain.multiRemove([ACCESS_KEY, REFRESH_KEY]);
  }

  return { load, save };
}

async function writeSecure(
  store: SecureStorage,
  key: string,
  value: string | null,
): Promise<void> {
  if (value === null) await store.remove(key);
  else await store.set(key, value);
}

export type TokenVault = ReturnType<typeof createTokenVault>;
