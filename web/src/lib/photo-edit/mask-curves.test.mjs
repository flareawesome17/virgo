// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/mask-curves.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bakeCurves } from './curve.ts';
import {
  MASK_TABLE_FLAGS,
  MASK_TABLE_HEIGHT,
  MASK_TABLE_ROWS,
  MASK_TABLE_WIDTH,
  describeMaskChange,
  maskCrsFrom,
  maskCrsUse,
  maskTable,
  normaliseMasks,
  patchMaskCrs,
  resetMaskSettings,
} from './masks.ts';

const part = { id: 'p1', kind: 'radial', mode: 'add', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, angle: 0, feather: 50 };
const mask = (id, extra = {}) => ({ id, name: `Mask ${id}`, parts: [{ ...part, id: `${id}p` }], invert: false, amount: 100, off: false, adjust: {}, ...extra });
const S_CURVE = [0, 0, 64, 40, 192, 220, 255, 255];

describe('a mask’s own curve and mixer', () => {
  it('keeps only the curve and mixer names, cleaned as the photo’s are', () => {
    const crs = maskCrsFrom({
      ToneCurvePV2012: [255, 255, 0, 0, 128, 150],
      ToneCurvePV2012Red: [0, 0, 255, 255],
      ParametricShadows: 30,
      ParametricShadowSplit: 25,
      HueAdjustmentOrange: 250,
      SaturationAdjustmentBlue: -40.4,
      Exposure2012: 1,
      GrayMixerRed: 20,
      HueAdjustmentPink: 10,
    });
    assert.deepEqual(crs, { ToneCurvePV2012: [0, 0, 128, 150, 255, 255], ParametricShadows: 30, HueAdjustmentOrange: 100, SaturationAdjustmentBlue: -40 });
  });

  it('is left out when nothing is set', () => {
    assert.equal(maskCrsFrom({ ToneCurvePV2012: [0, 0, 255, 255], HueAdjustmentRed: 0 }), undefined);
    assert.equal(maskCrsFrom(null), undefined);
    assert.equal(maskCrsFrom([1, 2]), undefined);
    assert.equal(maskCrsFrom({ ToneCurvePV2012: ['a', 'b'] }), undefined);
  });

  it('patches on, and back off', () => {
    let m = patchMaskCrs(mask('a'), { HueAdjustmentBlue: 20 });
    assert.deepEqual(m.crs, { HueAdjustmentBlue: 20 });
    m = patchMaskCrs(m, { ToneCurvePV2012: S_CURVE });
    assert.deepEqual(maskCrsUse(m.crs), { curve: true, mixer: true });
    m = patchMaskCrs(m, { HueAdjustmentBlue: undefined, ToneCurvePV2012: undefined });
    assert.equal('crs' in m, false);
    assert.deepEqual(maskCrsUse(m.crs), { curve: false, mixer: false });
  });

  it('survives being read back, and Reset clears it with the sliders and colour', () => {
    const [read] = normaliseMasks([mask('a', { crs: { ToneCurvePV2012: S_CURVE, LuminanceAdjustmentGreen: -30, Contrast2012: 50 }, adjust: { exposure: 1 }, colour: { SwatchSat: 40 } })]);
    assert.deepEqual(read.crs, { ToneCurvePV2012: S_CURVE, LuminanceAdjustmentGreen: -30 });
    const reset = resetMaskSettings(read);
    assert.deepEqual(reset.adjust, {});
    assert.equal('crs' in reset, false);
    assert.equal('colour' in reset, false);
    assert.deepEqual(reset.parts, read.parts);
  });

  it('names its changes in the history', () => {
    const before = [mask('a')];
    assert.equal(describeMaskChange(before, [patchMaskCrs(before[0], { HueAdjustmentOrange: 15 })]), 'Mask a: Orange hue +15');
    assert.equal(describeMaskChange(before, [patchMaskCrs(before[0], { ToneCurvePV2012Blue: S_CURVE })]), 'Mask a: Blue curve');
    assert.equal(describeMaskChange(before, [patchMaskCrs(before[0], { ToneCurvePV2012: S_CURVE, ParametricLights: 20 })]), 'Mask a: curve');
    assert.equal(describeMaskChange(before, [patchMaskCrs(before[0], { ParametricShadows: 30 })]), 'Mask a: curve shadows +30');
    assert.equal(describeMaskChange(before, [patchMaskCrs(before[0], { HueAdjustmentRed: 5, LuminanceAdjustmentRed: 5 })]), 'Mask a: colour mixer');
  });
});

describe('the mask table the shaders read', () => {
  const texel = (table, slot, row, x) => {
    const at = ((slot * MASK_TABLE_ROWS + row) * MASK_TABLE_WIDTH + x) * 4;
    return Array.from(table.slice(at, at + 4));
  };

  it('is not made when no mask has a curve or mixer', () => {
    assert.equal(maskTable([mask('a'), mask('b', { crs: { HueAdjustmentRed: 10 }, off: true })]), null);
  });

  it('puts each shown mask at its slot, hidden ones skipped as maskUniforms skips them', () => {
    const table = maskTable([mask('a', { off: true, crs: { ToneCurvePV2012: S_CURVE } }), mask('b'), mask('c', { crs: { HueAdjustmentBlue: -50, SaturationAdjustmentRed: 100, LuminanceAdjustmentRed: -100 } })]);
    assert.equal(table.length, MASK_TABLE_WIDTH * MASK_TABLE_HEIGHT * 4);
    // Slot 0 is mask b: nothing on.
    assert.deepEqual(texel(table, 0, 2, MASK_TABLE_FLAGS), [0, 0, 0, 255]);
    // Slot 1 is mask c: mixer on, curve off; red at texel 0 and again at 8, blue at 5.
    assert.deepEqual(texel(table, 1, 2, MASK_TABLE_FLAGS), [0, 255, 0, 255]);
    assert.deepEqual(texel(table, 1, 2, 0), [100, 200, 0, 255]);
    assert.deepEqual(texel(table, 1, 2, 8), [100, 200, 0, 255]);
    assert.deepEqual(texel(table, 1, 2, 5), [50, 100, 100, 255]);
    // Decoded as the shaders do: byte / 255 * 2.55 - 1.
    assert.equal((50 / 255) * 2.55 - 1, -0.5);
  });

  it('keeps the curve to 16 bits in its two rows', () => {
    const crs = { ToneCurvePV2012: S_CURVE, ToneCurvePV2012Red: [0, 20, 255, 235] };
    const table = maskTable([mask('a', { crs })]);
    const baked = bakeCurves(crs);
    let worst = 0;
    for (let i = 0; i < MASK_TABLE_WIDTH; i++) {
      const hi = texel(table, 0, 0, i);
      const lo = texel(table, 0, 1, i);
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(hi[k] / 255 + lo[k] / 255 / 255 - baked[i * 4 + k]));
    }
    assert.ok(worst < 1 / 65025 + 1e-9, `worst ${worst}`);
    assert.deepEqual(texel(table, 0, 2, MASK_TABLE_FLAGS), [255, 0, 0, 255]);
  });
});
