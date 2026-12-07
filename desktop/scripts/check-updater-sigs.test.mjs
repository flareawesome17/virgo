// node --test scripts/check-updater-sigs.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { minisignKeyId, mismatchedSignatures } from './check-updater-sigs.mjs';

const config = JSON.parse(
  readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
);
const pubkey = config.plugins.updater.pubkey;

// The real Virgo_x64.app.tar.gz.sig attached to v1.20.66, signed by the key
// the app trusts.
const realSig =
  'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSM2FLK3MwaE1nblBrWDZZSUZXa0MyOHFMUlZReUJJbEkwN1djZ1phUEpaV25jWHROK2pXV1JvSjI0RjJQUE45Mmp0V0hZb0wxS3BHQ2VXenhjZWl2Sk5IQlVja1Q1b2d3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2NjYxNTY2CWZpbGU6VmlyZ28uYXBwLnRhci5negpwRVc0Z2FLUWN0OUZINzI4QkFVODUwZjdieWREcHJRbDN5clllU0ZNdkVGM29BY2d2MkFrdlZRMXhRWThUMGp5aTFtWVY0dU4xNUlZaGRWTVVOeHFEdz09Cg==';

/** The same signature, as if a different (throwaway) key had made it. */
function withKeyId(tauriSig, keyIdHex) {
  const lines = Buffer.from(tauriSig, 'base64').toString('utf8').split('\n');
  const raw = Buffer.from(lines[1], 'base64');
  Buffer.from(keyIdHex, 'hex').copy(raw, 2);
  lines[1] = raw.toString('base64');
  return Buffer.from(lines.join('\n')).toString('base64');
}

test('reads the key id from the public key and from a signature', () => {
  // minisign prints key ids big-endian; the bytes are stored little-endian.
  assert.equal(minisignKeyId(pubkey), '7768afacd213209c');
  assert.equal(minisignKeyId(realSig), '7768afacd213209c');
});

test('a signature from the trusted key passes', () => {
  assert.deepEqual(mismatchedSignatures(pubkey, [{ name: 'real.sig', content: realSig }]), []);
});

test('a signature from another key fails', () => {
  const throwaway = withKeyId(realSig, '0123456789abcdef');
  const bad = mismatchedSignatures(pubkey, [
    { name: 'real.sig', content: realSig },
    { name: 'throwaway.sig', content: throwaway },
  ]);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /^throwaway\.sig: signed by key 0123456789abcdef/);
});

test('something that is not a signature fails', () => {
  const bad = mismatchedSignatures(pubkey, [{ name: 'junk.sig', content: 'bm90IGEgc2ln' }]);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /^junk\.sig: Not a minisign/);
});
