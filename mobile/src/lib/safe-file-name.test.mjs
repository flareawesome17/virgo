// Run: node --experimental-strip-types --test src/lib/safe-file-name.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_LENGTH, safeFileName } from './safe-file-name.ts';

const cache = 'file:///data/user/0/ph.virgo.app/cache/';

/** Where `${cache}${name}` really points, as the file system resolves it. */
const resolved = (name) => new URL(`${cache}${name}`).href;

describe('safeFileName', () => {
  it('keeps an ordinary name as it was', () => {
    assert.equal(safeFileName('IMG_1234.HEIC', 'image/heic'), 'IMG_1234.HEIC');
    assert.equal(safeFileName('wedding-day_02.mp4', 'video/mp4'), 'wedding-day_02.mp4');
  });

  it('turns anything else, slashes included, into _', () => {
    assert.equal(safeFileName('../../files/a b.jpg'), '.._.._files_a_b.jpg');
    assert.equal(safeFileName('photo\\1.jpg'), 'photo_1.jpg');
  });

  it('never names the folder itself or the one above it', () => {
    for (const name of ['.', '..', '...', '', null, undefined]) {
      const safe = safeFileName(name, 'image/jpeg');
      assert.equal(safe, 'file.jpg');
      // Still a file inside the cache, not the cache or its parent.
      assert.equal(resolved(safe), `${cache}file.jpg`);
    }
  });

  it('gives a dots-only name an extension for its type, so Photos takes it', () => {
    assert.equal(safeFileName('.', 'video/quicktime'), 'file.mov');
    assert.equal(safeFileName('..', 'image/png'), 'file.png');
    assert.equal(safeFileName('.', 'image/heic; charset=binary'), 'file.heic');
    assert.equal(safeFileName('.', null), 'file');
  });

  it('every result stays inside the folder', () => {
    for (const name of ['.', '..', '/', '../', '..%2F', '%2e%2e', 'a/../..', '....//']) {
      const safe = safeFileName(name, 'image/jpeg');
      assert.ok(resolved(safe).startsWith(cache), `${name} -> ${safe}`);
      assert.notEqual(resolved(safe), cache);
    }
  });

  it('shortens a long name and keeps its extension', () => {
    const long = `${'a'.repeat(300)}.jpeg`;
    const safe = safeFileName(long);
    assert.equal(safe.length, MAX_LENGTH);
    assert.ok(safe.endsWith('.jpeg'));
    // No extension worth keeping: just cut.
    assert.equal(safeFileName('b'.repeat(300)).length, MAX_LENGTH);
  });
});
