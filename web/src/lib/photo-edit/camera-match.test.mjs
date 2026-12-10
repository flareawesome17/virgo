// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/camera-match.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FIT_DIMS,
  FIT_EDGE,
  FIT_VERSION,
  MAX_DELTA_E,
  applyFit,
  deltaE2000,
  fitCamera,
  fitUsable,
  hueOf,
  pairUp,
  resize,
  toLab,
  toneAt,
  usable,
} from './camera-match.ts';

const CAMERA = { key: 'test|camera', name: 'Test Camera' };
const near = (actual, expected, within, message) =>
  assert.ok(Math.abs(actual - expected) <= within, `${message ?? ''} ${actual} ≠ ${expected}`);

/** A seeded random source, so a failure can be run again. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A made-up scene, as the plain develop sees it: soft patches of colour at
 * many brightnesses, smooth enough that the edge guard keeps most of it.
 */
function scene(seed, width = 240, height = 160) {
  const rnd = random(seed);
  const blobs = Array.from({ length: 14 }, () => ({
    x: rnd() * width,
    y: rnd() * height,
    r: 20 + rnd() * 50,
    c: [rnd(), rnd(), rnd()].map((v) => 0.02 + v * v * 1.2),
  }));
  const data = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0.05;
      let g = 0.05;
      let b = 0.05;
      let w = 1;
      for (const blob of blobs) {
        const d = Math.hypot(x - blob.x, y - blob.y) / blob.r;
        const k = Math.exp(-d * d) * 6;
        r += blob.c[0] * k;
        g += blob.c[1] * k;
        b += blob.c[2] * k;
        w += k;
      }
      const i = (y * width + x) * 3;
      data[i] = r / w;
      data[i + 1] = g / w;
      data[i + 2] = b / w;
    }
  }
  return { data, width, height };
}

/**
 * A camera's own rendering, made up: an S curve on luminance, then greens
 * turned toward yellow and reds made richer, in a different form from the
 * fit's own, then 8-bit sRGB as a JPEG is.
 */
function camera(rgb) {
  let [r, g, b] = rgb;
  const y = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-6);
  // Grey 0.18 → 0.2, white (2) → just under 1.
  const p = 1.35;
  const yp = y ** p;
  const toned = (1.06 * yp) / (yp + 0.18 ** p * (1.06 / 0.2 - 1));
  const k = toned / y;
  r *= k;
  g *= k;
  b *= k;
  const pc = [r, g, b].map((v) => Math.max(v, 0) ** (1 / 2.2));
  const h = hueOf(pc[0], pc[1], pc[2]);
  const turn = (8 * Math.exp(-(((h - 120) / 35) ** 2)) * Math.PI) / 180;
  const sat = 1 + 0.2 * Math.exp(-((Math.min(Math.abs(h - 0), 360 - h) / 30) ** 2));
  const grey = (pc[0] + pc[1] + pc[2]) / 3;
  const kk = 1 / Math.sqrt(3);
  const x = pc.map((v) => v - grey);
  const q = [kk * (x[2] - x[1]), kk * (x[0] - x[2]), kk * (x[1] - x[0])];
  const out = x.map((v, i) => grey + sat * (v * Math.cos(turn) + q[i] * Math.sin(turn)));
  return out.map((v) => {
    const lin = Math.min(1, Math.max(0, v) ** 2.2);
    const enc = lin <= 0.0031308 ? lin * 12.92 : 1.055 * lin ** (1 / 2.4) - 0.055;
    const byte = Math.round(enc * 255) / 255;
    return byte <= 0.04045 ? byte / 12.92 : ((byte + 0.055) / 1.055) ** 2.4;
  });
}

function rendered(plain, transform) {
  const data = new Float32Array(plain.data.length);
  for (let i = 0; i < data.length; i += 3) {
    const out = transform([plain.data[i], plain.data[i + 1], plain.data[i + 2]]);
    data[i] = out[0];
    data[i + 1] = out[1];
    data[i + 2] = out[2];
  }
  return { data, width: plain.width, height: plain.height };
}

/** The camera's JPEG of a scene, stored a quarter turn round, as many previews are. */
function turnedQuarter(img) {
  const { width, height } = img;
  const data = new Float32Array(img.data.length);
  // Stored turned anticlockwise: turning it clockwise once puts it upright.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = y;
      const ny = width - 1 - x;
      const o = (ny * height + nx) * 3;
      const i = (y * width + x) * 3;
      data[o] = img.data[i];
      data[o + 1] = img.data[i + 1];
      data[o + 2] = img.data[i + 2];
    }
  }
  return { data, width: height, height: width };
}

describe('colour differences', () => {
  it('CIEDE2000 matches the published test pairs', () => {
    // Sharma, Wu and Dalal (2005), pairs 1, 7 and 17.
    near(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485]), 2.0425, 1e-4);
    near(deltaE2000([50, 0, 0], [50, -1, 2]), 2.3669, 1e-4);
    near(deltaE2000([50, 2.5, 0], [56, -27, -3]), 31.903, 1e-3);
  });

  it('white is L 100 and grey has no colour', () => {
    const [L, a, b] = toLab(1, 1, 1);
    near(L, 100, 0.01);
    near(a, 0, 0.01);
    near(b, 0, 0.01);
    const grey = toLab(0.18, 0.18, 0.18);
    near(grey[1], 0, 0.01);
    near(grey[2], 0, 0.01);
  });
});

describe('pairing a develop with its camera JPEG', () => {
  it('scales by averaging, and finds the way round a turned preview was stored', () => {
    const plain = scene(3, 240, 160);
    const jpeg = turnedQuarter(rendered(plain, camera));
    const pair = pairUp(1, plain, jpeg);
    assert.ok(pair);
    assert.equal(pair.width, FIT_EDGE);
    assert.equal(pair.height, 128);
    const upright = resize(rendered(plain, camera), pair.width, pair.height);
    let worst = 0;
    for (let i = 0; i < upright.length; i++) worst = Math.max(worst, Math.abs(upright[i] - pair.jpeg[i]));
    assert.ok(worst < 1e-5, `turned back wrong: ${worst}`);
  });

  it('refuses a JPEG of another shape', () => {
    const plain = scene(4, 240, 160);
    const square = scene(4, 160, 160);
    assert.equal(pairUp(1, plain, square), null);
  });

  it('refuses a JPEG of another photo', () => {
    assert.equal(pairUp(1, scene(5), rendered(scene(99), camera)), null);
  });

  it('leaves out the frame edge, clipped pixels and sharp edges', () => {
    const plain = scene(6);
    const pair = pairUp(1, plain, rendered(plain, camera));
    // Clip a block of the plain develop, and draw a hard line through the JPEG's twin.
    for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) pair.plain.fill(1.95, (y * pair.width + x) * 3, (y * pair.width + x) * 3 + 3);
    for (let y = 0; y < pair.height; y++) {
      const i = (y * pair.width + 120) * 3;
      pair.plain[i] = pair.plain[i + 1] = pair.plain[i + 2] = 0.001;
    }
    const use = new Set(usable(pair));
    const at = (x, y) => y * pair.width + x;
    assert.ok(!use.has(at(2, 60)), 'the frame edge');
    assert.ok(!use.has(at(50, 50)), 'a clipped pixel');
    assert.ok(!use.has(at(121, 64)), 'beside a hard edge');
    assert.ok(use.has(at(96, 100)) || use.has(at(80, 90)), 'something in the middle');
    assert.ok(use.size > (pair.width * pair.height) / 3, `too few kept: ${use.size}`);
  });
});

describe('fitting a camera', () => {
  const plains = Array.from({ length: 10 }, (_, i) => scene(100 + i));
  const pairs = plains.map((plain, i) => pairUp(i + 1, plain, rendered(plain, camera)));

  it('learns a made-up camera closely enough to offer, judged on photos it did not see', () => {
    const fit = fitCamera(CAMERA, '', pairs, { dims: FIT_DIMS });
    assert.equal(fit.v, FIT_VERSION);
    assert.equal(fit.photos, 10);
    assert.deepEqual(fit.dropped, []);
    assert.ok(fit.deltaE < 1.5, `held-out ΔE ${fit.deltaE}`);
    assert.ok(fitUsable(fit));
    // Middle grey lands where the camera put it.
    near(2 ** toneAt(fit.tone, fit.toneEnds, Math.log2(0.18)), 0.2, 0.012, 'grey');
    // And a new scene, never seen, comes out as the camera would.
    const fresh = scene(555);
    const out = [0, 0, 0];
    let sum = 0;
    let n = 0;
    for (let i = 0; i < fresh.data.length; i += 3 * 7) {
      const rgb = [fresh.data[i], fresh.data[i + 1], fresh.data[i + 2]];
      applyFit(fit, rgb, 1, out);
      sum += deltaE2000(toLab(...out), toLab(...camera(rgb)));
      n++;
    }
    assert.ok(sum / n < 2, `new scene ΔE ${sum / n}`);
  });

  it('turns greens the way the camera does', () => {
    const fit = fitCamera(CAMERA, '', pairs);
    // As saturated as the scenes' greens get (past them the table can only guess).
    const green = [0.08, 0.3, 0.1];
    const want = camera(green);
    const got = applyFit(fit, green);
    const hue = (c) => hueOf(...c.map((v) => v ** (1 / 2.2)));
    // Most of the camera's turn toward yellow, and no visible difference.
    assert.ok(hue(got) - hue(green) > 0.6 * (hue(want) - hue(green)), `turned ${hue(got) - hue(green)} of ${hue(want) - hue(green)}`);
    const dE = deltaE2000(toLab(...got), toLab(...want));
    assert.ok(dE < 1, `ΔE ${dE}`);
  });

  it('a camera that changes nothing fits to nothing', () => {
    const plain = (rgb) =>
      rgb.map((v) => {
        const enc = Math.min(1, v);
        return Math.round(enc * 255) / 255;
      });
    const flat = plains.map((p, i) => pairUp(i + 1, p, rendered(p, plain)));
    const fit = fitCamera(CAMERA, '', flat);
    const out = applyFit(fit, [0.3, 0.2, 0.1]);
    near(out[0], 0.3, 0.01);
    near(out[1], 0.2, 0.01);
    near(out[2], 0.1, 0.01);
    assert.ok(fit.deltaE < 0.8, `ΔE ${fit.deltaE}`);
  });

  it('Amount 0 leaves the plain develop as it was', () => {
    const fit = fitCamera(CAMERA, '', pairs);
    const out = applyFit(fit, [0.4, 0.25, 0.1], 0);
    near(out[0], 0.4, 1e-6);
    near(out[1], 0.25, 1e-6);
    near(out[2], 0.1, 1e-6);
  });

  it('drops black-and-white JPEGs and a photo shot in another style', () => {
    const mono = (rgb) => {
      const y = Math.min(1, camera(rgb).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0));
      return [y, y, y];
    };
    const other = (rgb) => camera(rgb).map((v) => Math.min(1, v * 1.9));
    const [a, b] = [scene(300), scene(301)];
    const mixed = [...pairs, pairUp(50, a, rendered(a, mono)), pairUp(51, b, rendered(b, other))];
    const fit = fitCamera(CAMERA, '', mixed);
    assert.deepEqual(
      fit.dropped.map((d) => [d.id, d.why]),
      [
        [50, 'black-and-white'],
        [51, 'unlike-the-rest'],
      ],
    );
    assert.ok(fit.deltaE < 1.5, `ΔE ${fit.deltaE}`);
  });

  it('needs enough photos', () => {
    assert.throws(() => fitCamera(CAMERA, '', pairs.slice(0, 3)), /Needs 6 usable photos/);
  });

  it('an unusable fit is not offered', () => {
    assert.equal(fitUsable({ v: FIT_VERSION, deltaE: MAX_DELTA_E + 0.1 }), false);
    assert.equal(fitUsable({ v: FIT_VERSION + 1, deltaE: 1 }), false);
    assert.equal(fitUsable(null), false);
  });
});
