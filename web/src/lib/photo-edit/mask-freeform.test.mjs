// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/mask-freeform.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUTO_FAR,
  AUTO_NEAR,
  LASSO_FEATHER,
  autoWeight,
  dabAlpha,
  dabCentres,
  dabFalloff,
  describeMaskChange,
  isDrawn,
  lassoSigma,
  movedLasso,
  normaliseMasks,
  packPoints,
  unpackPoints,
} from './masks.ts';

const square = packPoints([0.2, 0.2, 0.6, 0.2, 0.6, 0.6, 0.2, 0.6]);
const lasso = (extra = {}) => ({ id: 'l', kind: 'lasso', mode: 'add', points: square, feather: 20, ...extra });
const mask = (parts) => ({ id: 'm', name: 'Lasso', parts, invert: false, amount: 100, off: false, adjust: { exposure: 0.5 } });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

describe('a lasso', () => {
  it('keeps an outline of three corners or more, its feather clamped', () => {
    const [read] = normaliseMasks([mask([lasso({ feather: 140, mode: 'intersect' })])]);
    assert.deepEqual(read.parts[0], { id: 'l', kind: 'lasso', mode: 'add', points: square, feather: 100 });
    assert.equal(isDrawn(read.parts[0]), true);
    assert.deepEqual(normaliseMasks([mask([lasso({ points: packPoints([0.1, 0.1, 0.5, 0.5]) })])]), [], 'two points hold nothing');
    assert.deepEqual(normaliseMasks([mask([lasso({ points: 'not base64!' })])]), []);
    assert.equal(normaliseMasks([mask([lasso({ mode: 'subtract', feather: undefined })])])[0].parts[0].feather, 20);
  });

  it('moves whole, stopping at the photo’s edge', () => {
    const moved = unpackPoints(movedLasso(lasso(), 0.1, -0.3).points);
    const want = [0.3, 0, 0.7, 0, 0.7, 0.3, 0.3, 0.3];
    moved.forEach((v, i) => close(v, want[i], 1e-4));
  });

  it('feathers by a share of the longer side', () => {
    assert.equal(lassoSigma(0, 1536), 0);
    close(lassoSigma(100, 1536), LASSO_FEATHER * 1536);
    close(lassoSigma(40, 1000), 0.4 * LASSO_FEATHER * 1000);
  });

  it('is named in the history', () => {
    const before = [mask([lasso()])];
    assert.equal(describeMaskChange(before, [mask([lasso({ feather: 50 })])]), 'Lasso: lasso');
    assert.equal(describeMaskChange(before, [mask([lasso(), lasso({ id: 'k', mode: 'subtract' })])]), 'Lasso: take away lasso');
  });
});

describe('brush Density and Auto Mask', () => {
  const brush = (stroke) => mask([{ id: 'b', kind: 'brush', mode: 'add', strokes: [{ size: 0.04, feather: 60, flow: 60, erase: false, points: square, ...stroke }] }]);

  it('keeps Density below 100 and Auto Mask when on, and leaves both out otherwise', () => {
    assert.deepEqual(Object.keys(normaliseMasks([brush({})])[0].parts[0].strokes[0]), ['size', 'feather', 'flow', 'erase', 'points']);
    const [read] = normaliseMasks([brush({ density: 40.4, auto: true })]);
    assert.equal(read.parts[0].strokes[0].density, 40);
    assert.equal(read.parts[0].strokes[0].auto, true);
    assert.equal('density' in normaliseMasks([brush({ density: 100 })])[0].parts[0].strokes[0], false);
    assert.equal(normaliseMasks([brush({ density: -5 })])[0].parts[0].strokes[0].density, 1);
    assert.equal('auto' in normaliseMasks([brush({ auto: 'yes' })])[0].parts[0].strokes[0], false);
  });

  it('a dab is whole inside its feather and gone at its edge', () => {
    assert.equal(dabFalloff(0, 60), 1);
    assert.equal(dabFalloff(0.39, 60), 1);
    close(dabFalloff(0.7, 60), 0.5);
    assert.equal(dabFalloff(1, 60), 0);
    assert.equal(dabFalloff(0.999, 0) > 0.99, true, 'no feather is a hard edge');
  });

  it('Auto Mask keeps near colours whole and drops far ones', () => {
    assert.equal(autoWeight(120, 80, 40, 120, 80, 40), 1);
    const near = AUTO_NEAR * 255 * 0.99;
    assert.equal(autoWeight(120 + near, 80 + near, 40 + near, 120, 80, 40), 1);
    const far = AUTO_FAR * 255 * 1.01;
    assert.equal(autoWeight(120 + far, 80 + far, 40 + far, 120, 80, 40), 0);
    const mid = ((AUTO_NEAR + AUTO_FAR) / 2) * 255;
    close(autoWeight(120 + mid, 80 + mid, 40 + mid, 120, 80, 40), 0.5, 1e-3);
  });

  it('lays dabs a quarter of the radius apart, from the first point', () => {
    const centres = dabCentres([0, 0.5, 1, 0.5], 100, 100, 8);
    assert.equal(centres.length / 2, 51);
    assert.deepEqual(centres.slice(0, 4), [0, 50, 2, 50]);
    assert.deepEqual(dabCentres([0.5, 0.5], 100, 100, 8), [50, 50]);
  });

  it('a stroke’s dabs add up to its Flow across one width', () => {
    const r = 20;
    const a = dabAlpha({ flow: 60 }, false, r);
    close(1 - (1 - a) ** ((2 * r) / (r * 0.25)), 0.6);
    assert.equal(dabAlpha({ flow: 60 }, true, r), 0.6);
  });
});

describe('Auto Mask on the computer', async () => {
  const { autoCover } = await import('./masks-raster.ts');
  // A guide: left half orange, right half blue, as the phone's shader was checked with.
  const W = 64;
  const H = 32;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(x < 32 ? [220, 140, 60, 255] : [40, 90, 200, 255], (y * W + x) * 4);
  const guide = { data, width: W, height: H };
  const box = { x: 0, y: 0, w: W, h: H };
  const at = (cover, x, y = 16) => cover[y * W + x];

  it('a dab in the orange stops at the blue', () => {
    const cover = autoCover({ feather: 60 }, [26, 16], 12, 1, box, W, H, guide);
    assert.equal(at(cover, 26), 1);
    assert.ok(at(cover, 31) > 0.9);
    assert.equal(at(cover, 32), 0);
    assert.equal(at(cover, 36), 0);
  });

  it('a stroke crossing the edge keeps to whatever is under each dab’s middle', () => {
    const cover = autoCover({ feather: 60 }, [28, 16, 36, 16], 6, 1, box, W, H, guide);
    assert.ok(at(cover, 28) > 0.9, 'the orange dab');
    assert.ok(at(cover, 36) > 0.9, 'the blue dab');
    // Each pixel gets only the dab whose middle is on its colour, as soft as that dab is there (pixel middles are half a pixel off the row).
    close(at(cover, 31), dabFalloff(Math.hypot(3.5, 0.5) / 6, 60), 1e-5);
    close(at(cover, 33), dabFalloff(Math.hypot(2.5, 0.5) / 6, 60), 1e-5);
  });

  it('builds up as Flow does, never past full', () => {
    const one = autoCover({ feather: 0 }, [16, 16], 6, 0.4, box, W, H, guide);
    const two = autoCover({ feather: 0 }, [16, 16, 16, 16], 6, 0.4, box, W, H, guide);
    close(at(one, 16), 0.4);
    close(at(two, 16), 1 - 0.6 * 0.6);
  });
});
