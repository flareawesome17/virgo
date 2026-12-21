// Run: node --experimental-strip-types --test src/lib/photo-edit/photo-edit.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoLight } from './auto.ts';
import { cameraDetails, withCameraDetails } from './exif.ts';
import { apply, cropFits, cropForAspect, fitCrop, outputSize, outputToSource, turnCrop } from './geometry.ts';
import { describeChange, formatSliderValue, freshRecipe, isDefaultRecipe, normaliseRecipe, sameRecipe } from './recipe.ts';

const close = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} ${actual} ≠ ${expected}`);

describe('recipe', () => {
  it('opens anything unreadable as a fresh recipe', () => {
    for (const value of [null, 3, 'x', [], {}]) {
      assert.ok(isDefaultRecipe(normaliseRecipe(value)));
    }
  });

  it('keeps what it can and clamps the rest', () => {
    const recipe = normaliseRecipe({ v: 1, exposure: 9, contrast: 'high', shadows: 40, turns: 5, crop: { x: 0.8, w: 0.9 } });
    assert.equal(recipe.exposure, 5);
    assert.equal(recipe.contrast, 0);
    assert.equal(recipe.shadows, 40);
    assert.equal(recipe.turns, 1);
    close(recipe.crop.x + recipe.crop.w, 1, 'crop stays in the frame');
  });

  it('names a step for what changed', () => {
    const before = freshRecipe();
    assert.equal(describeChange(before, { ...before, exposure: 0.45 }), 'Exposure +0.45');
    assert.equal(describeChange(before, { ...before, shadows: -12 }), 'Shadows -12');
    assert.equal(describeChange(before, { ...before, mono: true }), 'Black & white');
    assert.equal(describeChange(before, { ...before, crop: { x: 0.1, y: 0, w: 0.9, h: 1 } }), 'Crop');
  });

  it('shows zero without a sign', () => {
    assert.equal(formatSliderValue({ key: 'exposure', step: 0.05 }, -0.001), '0.00');
    assert.equal(formatSliderValue({ key: 'contrast', step: 1 }, 0), '0');
  });

  it('reads Brightness, clamped, and an edit from before it as 0', () => {
    assert.equal(normaliseRecipe({ v: 2, brightness: 150 }).brightness, 100);
    assert.equal(normaliseRecipe({ v: 2, brightness: -24 }).brightness, -24);
    assert.equal(normaliseRecipe({ v: 2, exposure: 0.5 }).brightness, 0);
    const before = freshRecipe();
    assert.equal(describeChange(before, { ...before, brightness: 24 }), 'Brightness +24');
    assert.ok(!isDefaultRecipe({ ...before, brightness: 1 }));
    assert.ok(!sameRecipe(before, { ...before, brightness: 1 }));
  });

  it('compares recipes by value', () => {
    const a = freshRecipe();
    assert.ok(sameRecipe(a, freshRecipe()));
    assert.ok(!sameRecipe(a, { ...a, flipH: true }));
  });
});

const geometry = (overrides = {}) => ({ crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, turns: 0, flipH: false, flipV: false, ...overrides });

describe('geometry', () => {
  it('maps an untouched picture onto itself', () => {
    const m = outputToSource(geometry(), 4000, 3000);
    assert.deepEqual(apply(m, 0.25, 0.75).map((n) => +n.toFixed(6)), [0.25, 0.75]);
  });

  it('turns clockwise: the top-right of the result is the top-left of the original', () => {
    const m = outputToSource(geometry({ turns: 1 }), 4000, 3000);
    const [x, y] = apply(m, 1, 0);
    close(x, 0);
    close(y, 0);
    assert.deepEqual(outputSize(geometry({ turns: 1 }), 4000, 3000), { width: 3000, height: 4000 });
  });

  it('flips as seen, after turning', () => {
    const m = outputToSource(geometry({ turns: 1, flipH: true }), 4000, 3000);
    const [x, y] = apply(m, 0, 0);
    close(x, 0);
    close(y, 0);
  });

  it('crops in the turned frame', () => {
    const m = outputToSource(geometry({ crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }), 4000, 3000);
    const [x, y] = apply(m, 0, 0);
    close(x, 0.5);
    close(y, 0.5);
    assert.deepEqual(outputSize(geometry({ crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }), 4000, 3000), { width: 2000, height: 1500 });
  });

  it('straightening leaves the full frame showing empty corners until the crop is fitted', () => {
    const full = { x: 0, y: 0, w: 1, h: 1 };
    assert.ok(!cropFits(full, 5, 4000, 3000));
    const fitted = fitCrop(full, 5, 4000, 3000);
    assert.ok(cropFits(fitted, 5, 4000, 3000));
    assert.ok(fitted.w < 1 && fitted.w > 0.8);
    close(fitted.w / fitted.h, 1, 'keeps its shape');
    close(fitted.x + fitted.w / 2, 0.5, 'stays centred');
  });

  it('picks the largest crop of a shape, turned to match the picture', () => {
    const square = cropForAspect('1:1', 0, 4000, 3000, 0);
    close(square.w * 4000, square.h * 3000, 'square in pixels');
    close(square.h, 1);
    const tall = cropForAspect('4:5', 0, 3000, 4000, 0);
    close((tall.w * 3000) / (tall.h * 4000), 0.8, '4:5 on a portrait is tall');
    const wide = cropForAspect('4:5', 0, 3000, 4000, 0, true);
    close((wide.w * 3000) / (wide.h * 4000), 1.25, 'swapped');
  });

  it('carries a crop through a turn', () => {
    const turned = turnCrop({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    assert.deepEqual(
      Object.fromEntries(Object.entries(turned).map(([k, v]) => [k, +v.toFixed(6)])),
      { x: 0.4, y: 0.1, w: 0.4, h: 0.3 },
    );
  });
});

/** A small JPEG whose Exif says Orientation 6, 4000 × 3000, with a thumbnail. */
function jpegWithExif() {
  const tiff = new Uint8Array(72);
  const view = new DataView(tiff.buffer);
  view.setUint16(0, 0x4949);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  // IFD0 at 8: Orientation, Exif pointer; next IFD (the thumbnail) at 60.
  view.setUint16(8, 2, true);
  view.setUint16(10, 0x0112, true);
  view.setUint16(12, 3, true);
  view.setUint32(14, 1, true);
  view.setUint16(18, 6, true);
  view.setUint16(22, 0x8769, true);
  view.setUint16(24, 4, true);
  view.setUint32(26, 1, true);
  view.setUint32(30, 38, true);
  view.setUint32(34, 60, true);
  // Exif IFD at 38: PixelXDimension (LONG), PixelYDimension (SHORT).
  view.setUint16(38, 2, true);
  view.setUint16(40, 0xa002, true);
  view.setUint16(42, 4, true);
  view.setUint32(44, 1, true);
  view.setUint32(48, 4000, true);
  view.setUint16(52, 0xa003, true);
  view.setUint16(54, 3, true);
  view.setUint32(56, 1, true);
  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0, 0];
  const payload = [...exifHeader, ...tiff];
  const length = payload.length + 2;
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe1, length >> 8, length & 0xff, ...payload,
    0xff, 0xda, 0, 4, 1, 2, 0xab, 0xcd, 0xff, 0xd9,
  ]);
}

describe('exif', () => {
  it('has nothing to carry from a file without it', () => {
    assert.equal(cameraDetails(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 10, 10), null);
    assert.equal(cameraDetails(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]), 10, 10), null);
  });

  it('sets the copy upright, at its own size, with no thumbnail', () => {
    const original = jpegWithExif();
    const segment = cameraDetails(original, 1200, 900);
    assert.ok(segment);
    const tiff = new DataView(segment.buffer, segment.byteOffset + 10);
    assert.equal(tiff.getUint16(18, true), 1, 'orientation');
    assert.equal(tiff.getUint32(34, true), 0, 'thumbnail unlinked');
    assert.equal(tiff.getUint32(48, true), 1200, 'width');
    assert.equal(tiff.getUint16(60, true), 900, 'height');
    // The original is untouched.
    assert.equal(new DataView(original.buffer, 12).getUint16(18, true), 6);
  });

  it('puts the details after the JFIF header of the new file', () => {
    const details = cameraDetails(jpegWithExif(), 10, 10);
    const jfif = [0xff, 0xe0, 0, 4, 0x4a, 0x46];
    const edited = new Uint8Array([0xff, 0xd8, ...jfif, 0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9]);
    const out = withCameraDetails(edited, details);
    assert.deepEqual([...out.subarray(0, 8)], [0xff, 0xd8, ...jfif]);
    assert.deepEqual([...out.subarray(8, 8 + details.length)], [...details]);
    assert.deepEqual([...out.subarray(8 + details.length)], [0xff, 0xda, 0, 2, 0x11, 0xff, 0xd9]);
  });
});

/** A histogram with every pixel at one value per channel. */
function flat(r, g, b, count = 1000) {
  const bins = () => new Uint32Array(256);
  const h = { r: bins(), g: bins(), b: bins(), luma: bins(), clippedShadows: 0, clippedHighlights: 0 };
  h.r[r] += count;
  h.g[g] += count;
  h.b[b] += count;
  h.luma[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)] += count;
  return h;
}

describe('auto', () => {
  it('brightens a dull, dark photo', () => {
    const light = autoLight(flat(60, 60, 60));
    assert.ok(light.exposure > 0.5, `exposure ${light.exposure}`);
  });

  it('leaves a saturated colour that already fills its channel where it is', () => {
    const light = autoLight(flat(10, 60, 255));
    assert.equal(light.exposure, 0);
    assert.equal(light.whites, 0);
  });

  it('never pushes exposure past the headroom of the brightest part', () => {
    const h = flat(40, 40, 40, 900);
    h.r[200] += 100;
    h.g[200] += 100;
    h.b[200] += 100;
    const light = autoLight(h);
    // From 200 to near-white (248) is 0.7 stops; the middle alone would ask for more.
    assert.ok(light.exposure > 0 && light.exposure <= 0.71, `exposure ${light.exposure}`);
  });
});
