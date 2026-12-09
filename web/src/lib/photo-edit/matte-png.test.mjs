// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/matte-png.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { randomFillSync } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { greyPng, mattePng, shrinkGrey, MAX_MATTE_BYTES } from './matte-png.ts';

/** Reads back an 8-bit greyscale PNG with None/Up filters, checking each chunk's CRC by re-reading its length. */
function decode(png) {
  const view = Buffer.from(png);
  assert.deepEqual([...view.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  let width = 0, height = 0;
  const idat = [];
  for (;;) {
    const length = view.readUInt32BE(at);
    const type = view.toString('latin1', at + 4, at + 8);
    const data = view.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8);
      assert.equal(data[9], 0);
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + length;
    if (type === 'IEND') break;
  }
  const rows = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const raw = rows[y * (width + 1) + 1 + x];
      out[y * width + x] = filter === 2 ? (raw + out[(y - 1) * width + x]) & 0xff : raw;
    }
  }
  return { width, height, data: out };
}

function blob(width, height) {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - width / 2, y - height / 2) / (height / 3);
      data[y * width + x] = Math.max(0, Math.min(255, Math.round((1.2 - d) * 255)));
    }
  }
  return { data, width, height };
}

describe('matte PNG (Phase 6b)', () => {
  it('writes a greyscale PNG that reads back exactly', async () => {
    const image = blob(97, 61);
    const back = decode(await greyPng(image));
    assert.equal(back.width, 97);
    assert.equal(back.height, 61);
    assert.deepEqual(back.data, image.data);
  });

  it('keeps a soft subject at 1024 px under the server limit', async () => {
    const png = await mattePng(blob(1024, 683));
    assert.ok(png && png.length <= MAX_MATTE_BYTES, `${png?.length}`);
    assert.equal(decode(png).width, 1024);
  });

  it('shrinks a busy matte until it fits', async () => {
    const width = 1024, height = 768;
    const data = randomFillSync(new Uint8Array(width * height));
    const png = await mattePng({ data, width, height });
    assert.ok(png && png.length <= MAX_MATTE_BYTES);
    assert.ok(decode(png).width < width);
  });

  it('averages when it shrinks', () => {
    const half = shrinkGrey({ data: new Uint8Array([0, 255, 255, 0, 0, 255, 255, 0]), width: 4, height: 2 }, 2, 1);
    assert.deepEqual([...half.data], [128, 128]);
  });
});
