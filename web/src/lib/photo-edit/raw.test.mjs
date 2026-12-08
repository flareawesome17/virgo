// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/raw.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LibRaw } from '@colorhythm/libraw-wasm';
import { makeDng } from './raw-fixture.mjs';
import {
  RAW_ACCEPT,
  RAW_LIFT_EV,
  developRaw,
  fromHalf,
  isRawType,
  rawProblem,
  rawTables,
  rawTypeForName,
  shrink,
  toHalf,
} from './raw.ts';

async function libraw() {
  await LibRaw.initialize();
  const raw = new LibRaw();
  while (raw.status !== 'ready') await new Promise((resolve) => setTimeout(resolve, 0));
  return raw;
}

const develop = async (dng, options) =>
  developRaw(await libraw(), dng, { half: false, maxEdge: 0, deep: true, rgba: true, ...options });

/** Pixel (x, y) of a developed picture: the half-floats as numbers, and the 8-bit copy. */
function at(out, x, y) {
  const i = (y * out.width + x) * 4;
  return {
    deep: [0, 1, 2].map((c) => fromHalf(out.deep[i + c])),
    rgba: [0, 1, 2].map((c) => out.rgba[i + c]),
  };
}

describe('RAW kinds', () => {
  it('knows RAW files by name and by type', () => {
    assert.equal(rawTypeForName('IMG_0001.CR3'), 'image/x-canon-cr3');
    assert.equal(rawTypeForName('a.b.nef'), 'image/x-nikon-nef');
    assert.equal(rawTypeForName('_DSC1234.ARW'), 'image/x-sony-arw');
    assert.equal(rawTypeForName('photo.jpg'), null);
    assert.equal(rawTypeForName('dng'), null);
    assert.equal(rawTypeForName(null), null);
    assert.ok(isRawType('image/x-adobe-dng'));
    assert.ok(isRawType('IMAGE/X-ADOBE-DNG'));
    assert.ok(!isRawType('image/jpeg'));
    assert.ok(!isRawType('image/heic'));
    assert.ok(!isRawType(null));
    assert.ok(RAW_ACCEPT.split(',').includes('.cr3'));
  });
});

describe('half-floats', () => {
  it('round-trip the values the editor stores', () => {
    for (const value of [0, 1, 0.5, 2, 0.1, 0.0001, 1.353, 65504]) {
      const back = fromHalf(toHalf(value));
      assert.ok(Math.abs(back - value) <= Math.max(1e-7, value / 1024), `${value} came back as ${back}`);
    }
    assert.equal(toHalf(1), 0x3c00);
    assert.equal(toHalf(-2), 0xc000);
    assert.equal(fromHalf(toHalf(1e6)), Infinity);
  });

  it('keep the stop above white, and the 8-bit table clips it', () => {
    const { half, byte } = rawTables();
    assert.equal(half[0], 0);
    assert.equal(byte[0], 0);
    // The sensor's white, a stop above the screen's: sRGB's curve carried on past 1.
    const white = fromHalf(half[65535]);
    const expected = 1.055 * 2 ** (RAW_LIFT_EV / 2.4) - 0.055;
    assert.ok(Math.abs(white - expected) < 2e-3, `white is ${white}`);
    assert.equal(byte[65535], 255);
    // Half the sensor's white is the screen's white.
    assert.ok(Math.abs(fromHalf(half[32768]) - 1) < 2e-3);
    for (let i = 1; i < 65536; i += 97) assert.ok(half[i] >= half[i - 1], 'rises');
  });
});

describe('shrink', () => {
  it('averages boxes and keeps an even picture even', () => {
    const data = new Uint16Array(8 * 4 * 3).fill(1000);
    const out = shrink(data, 8, 4, 3, 4);
    assert.equal(out.width, 4);
    assert.equal(out.height, 2);
    assert.ok(out.data.every((v) => v === 1000));
  });

  it('averages a checkerboard to grey', () => {
    const data = new Uint16Array(4 * 4);
    for (let i = 0; i < data.length; i++) data[i] = ((i % 4) + Math.floor(i / 4)) % 2 ? 2000 : 0;
    const out = shrink(data, 4, 4, 1, 2);
    assert.deepEqual(Array.from(out.data), [1000, 1000, 1000, 1000]);
  });

  it('leaves a small enough picture as it is', () => {
    const data = new Uint16Array(6);
    assert.equal(shrink(data, 2, 1, 3, 0).data, data);
    assert.equal(shrink(data, 2, 1, 3, 4).data, data);
  });
});

describe('developing a DNG', () => {
  it('comes out the right way up, red square at the top left', async () => {
    const out = await develop(makeDng());
    assert.equal(out.width, 64);
    assert.equal(out.height, 48);
    assert.deepEqual(out.full, { width: 64, height: 48 });
    const red = at(out, 4, 4).rgba;
    assert.ok(red[0] > 200 && red[1] < 120 && red[2] < 120, `top left is ${red}`);
    const grey = at(out, 60, 40).rgba;
    assert.ok(Math.abs(grey[0] - grey[1]) < 6 && Math.abs(grey[1] - grey[2]) < 6, `bottom right is ${grey}`);
    // The ramp brightens to the right, past white in the half-floats.
    assert.ok(at(out, 34, 40).deep[1] < at(out, 48, 40).deep[1]);
    assert.ok(at(out, 48, 40).deep[1] < at(out, 62, 40).deep[1]);
    assert.ok(at(out, 62, 40).deep[1] > 1);
  });

  it('turns the picture as the camera was held', async () => {
    const out = await develop(makeDng({ orientation: 6 }));
    assert.equal(out.width, 48);
    assert.equal(out.height, 64);
    assert.deepEqual(out.full, { width: 48, height: 64 });
    // A quarter turn clockwise takes the top left to the top right.
    const red = at(out, 43, 4).rgba;
    assert.ok(red[0] > 200 && red[1] < 120, `top right is ${red}`);
    assert.ok(at(out, 4, 4).rgba[0] < 200);
  });

  it('develops half size for editing but measures the full picture', async () => {
    const out = await develop(makeDng({ width: 66, height: 50, orientation: 6 }), { half: true });
    assert.equal(out.width, 25);
    assert.equal(out.height, 33);
    assert.deepEqual(out.full, { width: 50, height: 66 });
  });

  it('keeps a blown sky above white in the half-floats only', async () => {
    const out = await develop(makeDng({ blown: true }));
    const sky = at(out, 56, 40);
    for (const v of sky.deep) assert.ok(v > 1.3, `sky is ${sky.deep}`);
    assert.deepEqual(sky.rgba, [255, 255, 255]);
    // Exposure −1 (halving the linear light) brings it back under white.
    const linear = (v) => ((v + 0.055) / 1.055) ** 2.4;
    // Half-floats round to 1 part in 2048, a little more once decoded.
    for (const v of sky.deep) assert.ok(Math.abs(linear(v) / 2 - 1) < 0.005, `sky is ${sky.deep}`);
  });

  it('fits the long edge it is given', async () => {
    const out = await develop(makeDng(), { maxEdge: 32 });
    assert.equal(out.width, 32);
    assert.equal(out.height, 24);
    assert.deepEqual(out.full, { width: 64, height: 48 });
    assert.equal(out.deep.length, 32 * 24 * 4);
  });

  it('makes only the kinds of pixels asked for', async () => {
    const out = await develop(makeDng(), { deep: false });
    assert.equal(out.deep, undefined);
    assert.equal(out.rgba.length, 64 * 48 * 4);
  });

  it('says plainly when a file is not a RAW it can read', async () => {
    const options = { half: true, maxEdge: 0, deep: false, rgba: true };
    const problem = async (bytes) => {
      const raw = await libraw();
      try {
        developRaw(raw, bytes, options);
      } catch (err) {
        return rawProblem(err);
      }
      return 'opened';
    };
    assert.equal(await problem(new Uint8Array(4096)), 'This camera’s RAW files can’t be opened in the editor yet.');
    // Cut short: LibRaw reads past the end.
    assert.equal(await problem(new TextEncoder().encode('too short')), 'This RAW file looks damaged; it could not be read.');
    assert.equal(rawProblem(new RangeError('Array buffer allocation failed')), 'This RAW file is too big to open on this computer.');
    assert.equal(rawProblem(new Error('?')), 'This RAW file could not be opened.');
  });
});
