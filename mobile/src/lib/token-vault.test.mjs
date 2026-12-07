// Run: node --experimental-strip-types --test src/lib/token-vault.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACCESS_KEY,
  createTokenVault,
  MARKER_KEY,
  REFRESH_KEY,
} from './token-vault.ts';

/** AsyncStorage, as a map. */
function plainStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async multiGet(keys) {
      return keys.map((k) => [k, data.has(k) ? data.get(k) : null]);
    },
    async multiSet(pairs) {
      for (const [k, v] of pairs) data.set(k, v);
    },
    async multiRemove(keys) {
      for (const k of keys) data.delete(k);
    },
  };
}

/** The keychain, as a map. `failWrites` makes every set throw. */
function secureStorage(initial = {}, { failWrites = false } = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(k) {
      return data.has(k) ? data.get(k) : null;
    },
    async set(k, v) {
      if (failWrites) throw new Error('keychain refused');
      data.set(k, v);
    },
    async remove(k) {
      data.delete(k);
    },
  };
}

const PAIR = { access: 'a1', refresh: 'r1' };
const NONE = { access: null, refresh: null };

describe('token vault on a phone', () => {
  it('moves tokens an older version left in AsyncStorage into the keychain', async () => {
    const plain = plainStorage({ [ACCESS_KEY]: 'a1', [REFRESH_KEY]: 'r1' });
    const secure = secureStorage();
    const vault = createTokenVault(secure, plain);

    const loaded = await vault.load();
    assert.deepEqual(loaded, { tokens: PAIR, rewrite: true });

    await vault.save(loaded.tokens);
    assert.equal(secure.data.get(ACCESS_KEY), 'a1');
    assert.equal(secure.data.get(REFRESH_KEY), 'r1');
    assert.equal(plain.data.has(ACCESS_KEY), false);
    assert.equal(plain.data.has(REFRESH_KEY), false);
    assert.equal(plain.data.get(MARKER_KEY), '1');

    assert.deepEqual(await vault.load(), { tokens: PAIR, rewrite: false });
  });

  it('moves a lone refresh token too', async () => {
    const plain = plainStorage({ [REFRESH_KEY]: 'r1' });
    const secure = secureStorage();
    const vault = createTokenVault(secure, plain);

    const loaded = await vault.load();
    assert.deepEqual(loaded, { tokens: { access: null, refresh: 'r1' }, rewrite: true });
    await vault.save(loaded.tokens);
    assert.equal(secure.data.get(REFRESH_KEY), 'r1');
    assert.equal(secure.data.has(ACCESS_KEY), false);
    assert.equal(plain.data.has(REFRESH_KEY), false);
  });

  it('prefers the AsyncStorage copy while one is still there', async () => {
    const plain = plainStorage({ [ACCESS_KEY]: 'a2', [REFRESH_KEY]: 'r2', [MARKER_KEY]: '1' });
    const secure = secureStorage({ [ACCESS_KEY]: 'a1', [REFRESH_KEY]: 'r1' });
    const vault = createTokenVault(secure, plain);

    assert.deepEqual(await vault.load(), {
      tokens: { access: 'a2', refresh: 'r2' },
      rewrite: true,
    });
  });

  it('keeps the AsyncStorage copy when the keychain refuses the move', async () => {
    const plain = plainStorage({ [ACCESS_KEY]: 'a1', [REFRESH_KEY]: 'r1' });
    const vault = createTokenVault(secureStorage({}, { failWrites: true }), plain);

    const loaded = await vault.load();
    await assert.rejects(vault.save(loaded.tokens), /keychain refused/);
    assert.equal(plain.data.get(ACCESS_KEY), 'a1');
    assert.equal(plain.data.get(REFRESH_KEY), 'r1');

    // The next launch finds it and tries again.
    assert.deepEqual(await vault.load(), { tokens: PAIR, rewrite: true });
  });

  it('opens a reinstalled app signed out and wipes the old keychain entries', async () => {
    // The keychain outlives a deleted app; AsyncStorage does not.
    const plain = plainStorage();
    const secure = secureStorage({ [ACCESS_KEY]: 'old-a', [REFRESH_KEY]: 'old-r' });
    const vault = createTokenVault(secure, plain);

    const loaded = await vault.load();
    assert.deepEqual(loaded, { tokens: NONE, rewrite: true });

    await vault.save(loaded.tokens);
    assert.equal(secure.data.size, 0);
    assert.equal(plain.data.has(MARKER_KEY), false);
  });

  it('reads the keychain once this install has used it', async () => {
    const plain = plainStorage({ [MARKER_KEY]: '1' });
    const secure = secureStorage({ [ACCESS_KEY]: 'a1', [REFRESH_KEY]: 'r1' });
    assert.deepEqual(await createTokenVault(secure, plain).load(), {
      tokens: PAIR,
      rewrite: false,
    });
  });

  it('a new sign-in writes the keychain and the marker, never AsyncStorage', async () => {
    const plain = plainStorage();
    const secure = secureStorage();
    const vault = createTokenVault(secure, plain);

    await vault.save(PAIR);
    assert.equal(secure.data.get(ACCESS_KEY), 'a1');
    assert.equal(plain.data.get(MARKER_KEY), '1');
    assert.equal(plain.data.has(ACCESS_KEY), false);
    assert.equal(plain.data.has(REFRESH_KEY), false);
  });

  it('a sign-out empties the keychain and any AsyncStorage copy', async () => {
    const plain = plainStorage({ [MARKER_KEY]: '1', [ACCESS_KEY]: 'a0' });
    const secure = secureStorage({ [ACCESS_KEY]: 'a1', [REFRESH_KEY]: 'r1' });
    const vault = createTokenVault(secure, plain);

    await vault.save(NONE);
    assert.equal(secure.data.size, 0);
    assert.equal(plain.data.has(ACCESS_KEY), false);
    assert.deepEqual(await vault.load(), { tokens: NONE, rewrite: false });
  });
});

describe('token vault on the web', () => {
  it('keeps the pair in AsyncStorage, as before', async () => {
    const plain = plainStorage();
    const vault = createTokenVault(null, plain);

    await vault.save(PAIR);
    assert.equal(plain.data.get(ACCESS_KEY), 'a1');
    assert.equal(plain.data.get(REFRESH_KEY), 'r1');
    assert.equal(plain.data.has(MARKER_KEY), false);
    assert.deepEqual(await vault.load(), { tokens: PAIR, rewrite: false });

    await vault.save(NONE);
    assert.equal(plain.data.size, 0);
  });
});
