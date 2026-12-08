// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/develop.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanCurve, crsDrawn, describeCrsChange, normaliseCrs } from './crs.ts';
import { bakeCurves, curvesInUse, parametricCurve, pointCurve } from './curve.ts';
import { calibrationMatrix, effectsFrom, gradingFrom, mixerBands, mixerFrom, needsNeighbours, neutralBalance, wheelPoint, wheelValue, whiteBalanceGains } from './develop.ts';
import { NO_WARP, invert3, mul3, outputToSource, apply, sourceMapping, sourcePoint, warpMatrix } from './geometry.ts';
import { APPLY_DEFAULTS, applyPreset, changedGroups, pasteGroups, readPresetSettings } from './presets.ts';
import { describeChange, freshRecipe, isDefaultRecipe, normaliseRecipe, sameRecipe } from './recipe.ts';

const close = (actual, expected, message, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < within, `${message ?? ''} ${actual} ≠ ${expected}`);

describe('Camera Raw settings', () => {
  it('clamps to range, keeps the slider’s step, and leaves out a setting at its start', () => {
    const crs = normaliseCrs({ Clarity2012: 250, SharpenRadius: 1, GrainSize: 25, Texture: 12.4, SharpenDetail: 40, PerspectiveRotate: 1.234 });
    assert.deepEqual(crs, { Clarity2012: 100, Texture: 12, SharpenDetail: 40, PerspectiveRotate: 1.2 });
  });

  it('reads Split Toning as grading, fully blended, and the 2010 Clarity as Clarity2012', () => {
    const crs = normaliseCrs({ SplitToningShadowHue: 210, SplitToningShadowSaturation: 20, SplitToningBalance: -10, Clarity: 15 });
    assert.deepEqual(crs, { ColorGradeShadowHue: 210, ColorGradeShadowSat: 20, ColorGradeBalance: -10, ColorGradeBlending: 100, Clarity2012: 15 });
    const both = normaliseCrs({ SplitToningShadowHue: 210, ColorGradeShadowHue: 200, ColorGradeShadowSat: 5 });
    assert.deepEqual(both, { ColorGradeShadowHue: 200, ColorGradeShadowSat: 5 }, 'the newer names win');
  });

  it('drops the labels Lightroom writes into every preset', () => {
    assert.deepEqual(normaliseCrs({ ToneCurveName2012: 'Linear', UprightVersion: 151388160, PerspectiveUpright: 0, CurveRefineSaturation: 100 }), {});
    assert.deepEqual(normaliseCrs({ PerspectiveUpright: 2 }), { PerspectiveUpright: 2 }, 'automatic Upright is kept for later');
    assert.equal(crsDrawn('PerspectiveUpright'), false);
    assert.equal(crsDrawn('PerspectiveVertical'), true);
    assert.equal(crsDrawn('ToneCurvePV2012Red'), true);
  });

  it('cleans curves: sorted, on the grid, one point per x, straight lines dropped', () => {
    assert.deepEqual(cleanCurve([255, 250, 0, 10.4, 128, 300, 128, 120]), [0, 10, 128, 120, 255, 250]);
    assert.equal(cleanCurve([0, 0, 255, 255]), null);
    assert.equal(cleanCurve([0, 0, 255]), null);
    assert.deepEqual(normaliseCrs({ ToneCurvePV2012: [0, 0, 255, 255], ToneCurvePV2012Red: [0, 0, 128, 140, 255, 255] }), {
      ToneCurvePV2012Red: [0, 0, 128, 140, 255, 255],
    });
  });

  it('names history steps for what moved', () => {
    assert.equal(describeCrsChange({}, { Clarity2012: 20 }), 'Clarity +20');
    assert.equal(describeCrsChange({}, { ColorGradeShadowHue: 205 }), 'Shadows hue 205°');
    assert.equal(describeCrsChange({}, { ColorGradeShadowHue: 205, ColorGradeShadowSat: 22 }), 'Shadows wheel');
    assert.equal(describeCrsChange({}, { ToneCurvePV2012Blue: [0, 10, 255, 255] }), 'Blue curve');
    assert.equal(describeCrsChange({ SharpenRadius: 1.5 }, {}), 'Radius 1.0');
    const before = freshRecipe();
    assert.equal(describeChange(before, normaliseRecipe({ crs: { Dehaze: -8 } })), 'Dehaze -8');
  });

  it('opens a recipe whose later panels sit at their start as untouched', () => {
    assert.ok(isDefaultRecipe(normaliseRecipe({ crs: { PerspectiveScale: 100, ColorGradeBlending: 50, ToneCurvePV2012: [0, 0, 255, 255] } })));
  });
});

describe('curves', () => {
  it('passes through its points and never turns back between rising ones', () => {
    const curve = pointCurve([0, 0, 64, 40, 128, 128, 192, 220, 255, 255]);
    close(curve(64 / 255), 40 / 255, 'through a point');
    close(curve(128 / 255), 128 / 255, 'through the middle');
    let last = -1;
    for (let i = 0; i <= 255; i++) {
      const y = curve(i / 255);
      assert.ok(y >= last - 1e-9, `falls at ${i}`);
      last = y;
    }
  });

  it('holds flat past its end points', () => {
    const matte = pointCurve([0, 30, 255, 240]);
    close(matte(0), 30 / 255);
    close(matte(1), 240 / 255);
  });

  it('moves the parametric regions and leaves black and white where they are', () => {
    const lifted = parametricCurve({ shadows: 0, darks: 60, lights: 0, highlights: 0, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 });
    assert.ok(lifted(0.37) > 0.37 + 0.05, 'darks lifted');
    close(lifted(0.9), 0.9, 'highlights alone');
    close(lifted(0), 0);
    close(lifted(1), 1);
  });

  it('bakes master then channel into one table', () => {
    const crs = normaliseCrs({ ToneCurvePV2012: [0, 40, 255, 255], ToneCurvePV2012Red: [0, 0, 255, 200] });
    assert.ok(curvesInUse(crs));
    assert.ok(!curvesInUse({}));
    const table = bakeCurves(crs);
    // Black: the master lifts it to 40; red then scales by 200/255.
    close(table[3], 40 / 255, 'master', 1e-4);
    close(table[0], (40 / 255) * (200 / 255), 'red after master', 1e-3);
    close(table[1], 40 / 255, 'green untouched by the red curve', 1e-4);
  });
});

describe('perspective and distortion', () => {
  const geometry = { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, turns: 0, flipH: false, flipV: false };

  it('changes nothing with the sliders at rest, matching the plain mapping', () => {
    const mapping = sourceMapping(geometry, NO_WARP, 3000, 2000);
    const plain = outputToSource(geometry, 3000, 2000);
    for (const [u, v] of [[0, 0], [0.3, 0.8], [1, 1]]) {
      const [x, y] = sourcePoint(mapping, u, v);
      const [px, py] = apply(plain, u, v);
      close(x, px);
      close(y, py);
    }
  });

  it('agrees with the plain mapping for a cropped, straightened, turned photo', () => {
    const turned = { crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 }, angle: 7, turns: 1, flipH: true, flipV: false };
    const mapping = sourceMapping(turned, NO_WARP, 4000, 3000);
    const plain = outputToSource(turned, 4000, 3000);
    const [x, y] = sourcePoint(mapping, 0.25, 0.75);
    const [px, py] = apply(plain, 0.25, 0.75);
    close(x, px);
    close(y, py);
  });

  it('widens the top with negative Vertical', () => {
    const mapping = sourceMapping(geometry, { ...NO_WARP, vertical: -60 }, 2000, 2000);
    // A finished picture's top corners show points nearer the middle of the
    // original's top: the top was spread wider.
    const [topLeft] = sourcePoint(mapping, 0, 0);
    const [bottomLeft] = sourcePoint(mapping, 0, 1);
    assert.ok(topLeft > 0.05, `top left comes from inside: ${topLeft}`);
    assert.ok(bottomLeft < 0, `bottom left comes from outside the photo: ${bottomLeft}`);
  });

  it('inverts its transform', () => {
    const m = warpMatrix({ ...NO_WARP, vertical: 30, horizontal: -20, rotate: 4, aspect: 15, scale: 110, x: 10, y: -5 });
    const id = mul3(m, invert3(m));
    id.forEach((v, i) => close(v, [1, 0, 0, 0, 1, 0, 0, 0, 1][i], `entry ${i}`, 1e-9));
  });

  it('pulls the corners in when correcting barrel distortion', () => {
    const mapping = sourceMapping(geometry, { ...NO_WARP, distortion: 50 }, 3000, 2000);
    const [x, y] = sourcePoint(mapping, 0, 0);
    assert.ok(x > 0 && y > 0, 'the corner shows a point inside the photo');
    const [cx, cy] = sourcePoint(mapping, 0.5, 0.5);
    close(cx, 0.5);
    close(cy, 0.5);
  });
});

describe('colour', () => {
  it('keeps white white whatever calibration does', () => {
    const m = calibrationMatrix({ RedHue: 40, RedSaturation: -30, GreenHue: -60, BlueSaturation: 50 });
    for (let row = 0; row < 3; row++) close(m[row * 3] + m[row * 3 + 1] + m[row * 3 + 2], 1, `row ${row}`);
    const plain = calibrationMatrix({});
    assert.deepEqual(plain, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('reads the mixer and grading only when something is set', () => {
    assert.equal(mixerFrom({}).inUse, false);
    const mixer = mixerFrom({ LuminanceAdjustmentOrange: 14 });
    assert.equal(mixer.inUse, true);
    close(mixer.luminance[1], 0.14);
    assert.equal(gradingFrom({ ColorGradeShadowHue: 200 }).inUse, false, 'a hue alone does nothing');
    assert.equal(gradingFrom({ ColorGradeShadowSat: 10 }).inUse, true);
    close(gradingFrom({}).blending, 0.5, 'Lightroom starts blending at 50');
  });

  it('turns a wheel point into a hue and saturation and back', () => {
    const [x, y] = wheelPoint(205, 22);
    assert.deepEqual(wheelValue(x, y), { hue: 205, saturation: 22 });
    assert.deepEqual(wheelValue(0, 0), { hue: 0, saturation: 0 });
    assert.equal(wheelValue(2, 0).saturation, 100, 'the rim is full saturation');
  });

  it('finds the white balance that makes a picked colour grey', () => {
    // A warm, greenish grey card under tungsten.
    const card = [0.42, 0.36, 0.22];
    const { temp, tint } = neutralBalance(card);
    assert.ok(temp < 0, `cools it: ${temp}`);
    const gains = whiteBalanceGains(temp, tint);
    const fixed = card.map((v, i) => v * gains[i]);
    close(fixed[0] / fixed[1], 1, 'red matches green', 0.03);
    close(fixed[2] / fixed[1], 1, 'blue matches green', 0.03);
  });

  it('knows when the photo’s neighbours must be read', () => {
    assert.equal(needsNeighbours(effectsFrom({})), false);
    assert.equal(needsNeighbours(effectsFrom({ Sharpness: 40 })), true);
    assert.equal(needsNeighbours(effectsFrom({ Clarity2012: 40 })), false, 'clarity uses the small base');
  });
});

describe('presets and pastes with the later panels', () => {
  it('mixes a setting the photo has toward the start when the preset leaves it out', () => {
    const base = normaliseRecipe({ crs: { Clarity2012: 40, GrainAmount: 10 } });
    const preset = readPresetSettings({ v: 1, groups: ['effects'], crs: { GrainAmount: 50 } });
    const half = applyPreset(base, preset, { ...APPLY_DEFAULTS, amount: 0.5 });
    assert.equal(half.crs.Clarity2012, 20, 'half way back to 0');
    assert.equal(half.crs.GrainAmount, 30);
    const full = applyPreset(base, preset);
    assert.equal(full.crs.Clarity2012, undefined);
  });

  it('pastes a curve and puts a straight one back', () => {
    const source = normaliseRecipe({ crs: { ToneCurvePV2012: [0, 20, 255, 235], PerspectiveVertical: -30 } });
    const target = normaliseRecipe({ crs: { ToneCurvePV2012Red: [0, 0, 255, 220] } });
    const pasted = pasteGroups(target, source, ['curve']);
    assert.deepEqual(pasted.crs, { ToneCurvePV2012: [0, 20, 255, 235] });
    assert.deepEqual(changedGroups(source), ['curve', 'geometry']);
    const back = pasteGroups(source, freshRecipe(), ['curve', 'geometry']);
    assert.ok(sameRecipe(back, freshRecipe()));
  });
});

describe('the targeted mixer drag', () => {
  it('gives a skin tone mostly to Orange', () => {
    // A warm skin tone, linear.
    const bands = mixerBands([0.62, 0.32, 0.2]);
    const top = bands.reduce((a, b) => (b.weight > a.weight ? b : a));
    assert.equal(top.colour, 'Orange');
    assert.ok(top.weight > 0.5);
  });
  it('gives pure red to Red alone and nothing to grey', () => {
    assert.deepEqual(mixerBands([0.8, 0, 0]), [{ colour: 'Red', weight: 1 }]);
    assert.deepEqual(mixerBands([0.4, 0.4, 0.4]), []);
  });
  it('wraps from Magenta back to Red', () => {
    const bands = mixerBands([0.8, 0, 0.1]).map((band) => band.colour);
    assert.ok(bands.includes('Magenta') || bands.includes('Red'));
    assert.ok(!bands.includes('Orange'));
  });
});
