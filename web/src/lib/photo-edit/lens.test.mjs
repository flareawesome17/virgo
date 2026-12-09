// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/lens.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { readCameraDetails } from './exif.ts';
import { NO_WARP, outputPoint, sourceMapping, sourcePoint } from './geometry.ts';
import {
  calibrationAt,
  cameraKey,
  findCamera,
  findLens,
  isLensTable,
  lensByKey,
  lensKey,
  lensMatch,
  lensName,
  lensOutput,
  lensSource,
  lensVignetteGain,
  lensWarp,
  lookupLens,
  polyAt,
  searchLenses,
  withoutLensChoice,
} from './lens.ts';

const table = JSON.parse(readFileSync(new URL('../../../public/lensfun/lenses.json', import.meta.url), 'utf8'));
const close = (actual, expected, message, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < within, `${message ?? ''} ${actual} ≠ ${expected}`);

const SONY = { make: 'SONY', model: 'ILCE-7M3', lens: 'FE 85mm F1.8', focal: 85, aperture: 1.8 };
const CANON = { make: 'Canon', model: 'Canon EOS 5D Mark IV', lens: 'EF24-70mm f/2.8L II USM', focal: 35, aperture: 4 };
const ON = { LensProfileEnable: 1 };

describe('lens table', () => {
  it('is the table this code reads, with its credit', () => {
    assert.ok(isLensTable(table));
    assert.match(table.about, /Lensfun/);
    assert.match(table.about, /CC BY-SA 3\.0/);
    assert.ok(table.lenses.length > 1000 && table.cameras.length > 1000);
  });
});

describe('finding the lens', () => {
  it('finds the camera whatever the maker calls itself', () => {
    assert.equal(findCamera(table, 'SONY', 'ILCE-7M3')?.[4], 'Alpha 7 III');
    assert.equal(findCamera(table, 'NIKON CORPORATION', 'NIKON Z 6')?.[1], 'Nikon Z 6');
    assert.equal(findCamera(table, 'Canon', 'Canon EOS 5D Mark IV')?.[2], 'Canon EF');
    assert.equal(findCamera(table, 'Canon', undefined), null);
  });

  it('matches the lens the photo names, and not a faster one of the same length', () => {
    const camera = findCamera(table, SONY.make, SONY.model);
    assert.equal(lensKey(findLens(table, SONY, camera)), 'Sony|FE 85mm f/1.8');
    assert.equal(lensMatch(lensByKey(table, 'Sony|FE 85mm f/1.4 GM'), 'FE 85mm F1.8'), 0);
    const canon = findCamera(table, CANON.make, CANON.model);
    assert.equal(lensKey(findLens(table, CANON, canon)), 'Canon|Canon EF 24-70mm f/2.8L II USM');
  });

  it('finds nothing from a lens it does not know', () => {
    const camera = findCamera(table, SONY.make, SONY.model);
    assert.equal(findLens(table, { ...SONY, lens: 'Helios 44-2 58mm f/2 made up' }, camera), null);
  });

  it('leaves phone photos alone: phones correct their own lenses', () => {
    const lookup = lookupLens(table, { make: 'Apple', model: 'iPhone 15 Pro', lens: 'iPhone 15 Pro back camera 6.86mm f/1.78', focal: 6.86 }, ON, []);
    assert.equal(lookup.profile, null);
    assert.equal(lookup.why, 'phone');
  });

  it('uses the lens chosen for the camera when the photo names none, and this photo’s own choice first', () => {
    const details = { make: 'SONY', model: 'ILCE-7M3' };
    assert.equal(lookupLens(table, details, ON, []).why, 'no-details', 'a camera alone names no lens');
    const choice = { camera: cameraKey(details), lens: 'Sony|FE 85mm f/1.8', focal: null };
    const fromCamera = lookupLens(table, details, ON, [choice]);
    assert.equal(fromCamera.profile.from, 'camera');
    assert.equal(lensKey(fromCamera.profile.lens), 'Sony|FE 85mm f/1.8');
    const own = lookupLens(table, details, { ...ON, LensProfileSetup: 'Custom', LensProfileName: 'Sony|FE 85mm f/1.4 GM' }, [choice]);
    assert.equal(own.profile.from, 'chosen');
    assert.equal(lensName(own.profile.lens), 'Sony FE 85mm f/1.4 GM');
  });

  it('searches by any part of the name, the camera’s own mount first', () => {
    const camera = findCamera(table, SONY.make, SONY.model);
    const found = searchLenses(table, camera, 'fe 85');
    assert.ok(found.length >= 2);
    assert.ok(found.every((lens) => /85/.test(lens[1])));
    assert.ok(found[0][2].includes('Sony E'));
  });

  it('drops the photo’s own lens from what is pasted or kept in a preset', () => {
    const crs = { LensProfileEnable: 1, LensProfileSetup: 'Custom', LensProfileName: 'x|y', LensProfileFocalLength: 35, LensProfileDistortionScale: 50 };
    assert.deepEqual(withoutLensChoice(crs), { LensProfileEnable: 1, LensProfileDistortionScale: 50 });
  });
});

describe('the profile at one setting', () => {
  it('takes a measured focal length as measured, ptlens as a polynomial', () => {
    const lens = lensByKey(table, 'Canon|Canon EF 24-70mm f/2.8L II USM');
    const row = lens[5].find((r) => r[1] === 1);
    const [focal, , a, b, c] = row;
    const cal = calibrationAt(lens, focal, 4, 1);
    assert.deepEqual(cal.distortion.map((n) => +n.toFixed(9)), [1 - a - b - c, c, b, a, 0].map((n) => +n.toFixed(9)));
    // Half the short side stays where it is: Hugin's own normalisation.
    close(polyAt(cal.distortion, 1), 1, 'P(1)');
  });

  it('interpolates between focal lengths smoothly, inside the neighbours', () => {
    const lens = lensByKey(table, 'Canon|Canon EF 24-70mm f/2.8L II USM');
    const focals = lens[5].map((r) => r[0]);
    const lo = focals[1];
    const hi = focals[2];
    const at = (f) => polyAt(calibrationAt(lens, f, 4, 1).distortion, 1.4);
    const mid = at((lo + hi) / 2);
    assert.ok(mid > Math.min(at(lo), at(hi)) - 0.01 && mid < Math.max(at(lo), at(hi)) + 0.01, `${at(lo)} ${mid} ${at(hi)}`);
  });

  it('refuses a lens measured on a smaller sensor than the photo’s', () => {
    const apsc = table.lenses.find((lens) => lens[3] > 1.5 && lens[5].length);
    assert.equal(calibrationAt(apsc, apsc[5][0][0], 4, 1), null);
  });

  it('weighs vignetting toward the nearest aperture', () => {
    const lens = lensByKey(table, 'Sony|FE 85mm f/1.8');
    const rows = lens[7];
    const exact = calibrationAt(lens, rows[0][0], rows[0][1], 1).vignetting;
    assert.deepEqual(exact, rows[0].slice(2));
  });
});

describe('drawing the profile', () => {
  const lookup = lookupLens(table, CANON, ON, []);
  const W = 6000;
  const H = 4000;

  it('measures in half the short side for distortion and the corner for vignetting', () => {
    const warp = lensWarp(lookup.profile, ON, W, H);
    close(warp.g, 1.5, 'g');
    close(warp.gv, 3000 / Math.hypot(3000, 2000), 'gv');
  });

  it('is nothing at all when switched off or at zero', () => {
    assert.equal(lensWarp(lookup.profile, {}, W, H), null);
    assert.equal(lensWarp(lookup.profile, { ...ON, LensProfileDistortionScale: 0, LensProfileVignettingScale: 0 }, W, H), null);
  });

  it('fills the frame: every edge point looks up a point on the photograph, and one touches its edge', () => {
    const warp = lensWarp(lookupLens(table, { ...CANON, focal: 24 }, ON, []).profile, ON, W, H);
    const half = [0.5 * (W / 3000), 0.5 * (H / 3000)];
    let touches = 0;
    for (let i = 0; i <= 100; i++) {
      for (const [x, y] of [[-half[0] + (2 * half[0] * i) / 100, half[1]], [half[0], -half[1] + (2 * half[1] * i) / 100]]) {
        const [sx, sy] = lensSource(warp, x, y);
        assert.ok(Math.abs(sx) <= half[0] + 1e-6 && Math.abs(sy) <= half[1] + 1e-6, `${x},${y} → ${sx},${sy}`);
        if (Math.hypot(sx, sy) > Math.hypot(x, y) - 2e-3) touches++;
      }
    }
    assert.ok(touches > 0, 'the fill is no smaller than it has to be');
  });

  it('runs backwards for drawing handles where they are', () => {
    const warp = lensWarp(lookup.profile, { ...ON, LensProfileDistortionScale: 200 }, W, H);
    for (const [x, y] of [[0.3, 0.2], [-0.9, 0.5], [0.01, -0.6]]) {
      const [sx, sy] = lensSource(warp, x, y);
      const back = lensOutput(warp, sx, sy);
      close(back[0], x, 'x', 1e-6);
      close(back[1], y, 'y', 1e-6);
    }
    const geometry = { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 3, turns: 1, flipH: false, flipV: false };
    const mapping = sourceMapping(geometry, NO_WARP, W, H, warp);
    const [u, v] = sourcePoint(mapping, 0.2, 0.7);
    const out = outputPoint(mapping, u, v);
    close(out[0], 0.2, 'u', 1e-6);
    close(out[1], 0.7, 'v', 1e-6);
  });

  it('brightens the corners by the measured falloff, scaled by the amount', () => {
    const at = (amount) => lensVignetteGain(lensWarp(lookup.profile, { ...ON, LensProfileVignettingScale: amount }, W, H), 0.99, 0.66);
    assert.ok(at(100) > 1.05, `${at(100)}`);
    close(at(200), at(100) ** 2, 'double', 1e-9);
    close(lensVignetteGain(lensWarp(lookup.profile, ON, W, H), 0, 0), 1, 'centre');
  });
});

/** A JPEG whose Exif names a camera and lens. */
function jpegWithLens({ make, model, lens, focal, aperture, focal35 }) {
  const entries0 = [];
  const exifEntries = [];
  const blobs = [];
  const ascii = (text) => [...new TextEncoder().encode(text), 0];
  entries0.push([0x010f, 2, ascii(make)], [0x0110, 2, ascii(model)]);
  exifEntries.push([0x829d, 5, aperture], [0x920a, 5, focal], [0xa405, 3, focal35], [0xa434, 2, ascii(lens)]);
  const size = 8 + (2 + (entries0.length + 1) * 12 + 4) + (2 + exifEntries.length * 12 + 4) + 512;
  const tiff = new Uint8Array(size);
  const view = new DataView(tiff.buffer);
  view.setUint16(0, 0x4d4d);
  view.setUint16(2, 42);
  view.setUint32(4, 8);
  const ifd0 = 8;
  const exifIfd = ifd0 + 2 + (entries0.length + 1) * 12 + 4;
  let data = exifIfd + 2 + exifEntries.length * 12 + 4;
  const write = (at, [tag, type, value]) => {
    view.setUint16(at, tag);
    view.setUint16(at + 2, type);
    if (type === 2) {
      view.setUint32(at + 4, value.length);
      if (value.length <= 4) value.forEach((b, i) => view.setUint8(at + 8 + i, b));
      else {
        view.setUint32(at + 8, data);
        value.forEach((b, i) => view.setUint8(data + i, b));
        data += value.length + (value.length % 2);
      }
    } else if (type === 3) {
      view.setUint32(at + 4, 1);
      view.setUint16(at + 8, value);
    } else if (type === 5) {
      view.setUint32(at + 4, 1);
      view.setUint32(at + 8, data);
      view.setUint32(data, Math.round(value * 100));
      view.setUint32(data + 4, 100);
      data += 8;
    }
  };
  view.setUint16(ifd0, entries0.length + 1);
  entries0.forEach((entry, i) => write(ifd0 + 2 + i * 12, entry));
  write(ifd0 + 2 + entries0.length * 12, [0x8769, 4, 0]);
  view.setUint32(ifd0 + 2 + entries0.length * 12 + 4, 1);
  view.setUint32(ifd0 + 2 + entries0.length * 12 + 8, exifIfd);
  view.setUint16(exifIfd, exifEntries.length);
  exifEntries.forEach((entry, i) => write(exifIfd + 2 + i * 12, entry));
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff.subarray(0, data)];
  const length = payload.length + 2;
  void blobs;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...payload, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}

describe('reading a photo’s details', () => {
  it('reads the camera, lens, focal length and aperture', () => {
    const details = readCameraDetails(jpegWithLens({ make: 'SONY', model: 'ILCE-7M3', lens: 'FE 85mm F1.8', focal: 85, aperture: 1.8, focal35: 85 }));
    assert.deepEqual(details, { make: 'SONY', model: 'ILCE-7M3', aperture: 1.8, focal: 85, focal35: 85, lens: 'FE 85mm F1.8' });
    const lookup = lookupLens(table, details, ON, []);
    assert.equal(lensKey(lookup.profile.lens), 'Sony|FE 85mm f/1.8');
  });

  it('has nothing to say for a file without Exif', () => {
    assert.equal(readCameraDetails(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  });
});

describe('lenses measured twice (Phase 7)', () => {
  it('chooses the measurement that suits the camera’s sensor', () => {
    const key = 'Canon|Canon RF 24mm F1.8 MACRO IS STM';
    assert.equal(lensByKey(table, key, 1)[3], 1, 'a full frame camera takes the full frame measurement');
    assert.ok(lensByKey(table, key, 1.6)[3] > 1.5, 'a crop camera takes the crop one');
  });

  it('lists such a lens once in the picker', () => {
    const found = searchLenses(table, null, 'canon rf 24mm macro');
    assert.equal(found.filter((lens) => lensKey(lens) === 'Canon|Canon RF 24mm F1.8 MACRO IS STM').length, 1);
  });
});
