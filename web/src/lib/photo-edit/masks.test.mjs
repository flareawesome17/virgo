// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/masks.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outputPoint, sourceMapping, sourcePoint, warpFrom } from './geometry.ts';
import {
  MAX_MASKS,
  MAX_SAMPLES,
  brightnessRange,
  colourRange,
  coverage,
  describeMaskChange,
  maskName,
  maskUniforms,
  normaliseMasks,
  packPoints,
  unpackPoints,
} from './masks.ts';
import { APPLY_DEFAULTS, applyPreset, changedGroups, describeSettings, pasteGroups, readPresetSettings, settingsFrom } from './presets.ts';
import { describeChange, freshRecipe, isDefaultRecipe, normaliseRecipe, sameRecipe } from './recipe.ts';

const close = (actual, expected, message, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < within, `${message ?? ''} ${actual} ≠ ${expected}`);

const linear = (mode = 'add') => ({ id: 'lin1', kind: 'linear', mode, x0: 0.5, y0: 0.2, x1: 0.5, y1: 0.8 });
const radial = (mode = 'add') => ({ id: 'rad1', kind: 'radial', mode, cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.3, feather: 50 });
const colour = (mode = 'add') => ({ id: 'col1', kind: 'colour', mode, samples: [[0.8, 0.2, 0.1]], refine: 50 });
const brightness = (mode = 'add') => ({ id: 'bri1', kind: 'brightness', mode, lo: 60, hi: 100, smooth: 30 });
const mask = (parts, extra = {}) => ({ id: 'm1', name: 'Sky', parts, invert: false, amount: 100, off: false, adjust: { exposure: -0.5 }, ...extra });

describe('brush points', () => {
  it('pack to text and back within a sixty-thousandth', () => {
    const points = [0, 0, 0.25, 0.5, 0.999, 1, 0.123456, 0.654321];
    const back = unpackPoints(packPoints(points));
    assert.equal(back.length, points.length);
    points.forEach((p, i) => close(back[i], p, `point ${i}`, 1 / 65535));
  });

  it('clamp points off the photo to its edge, and read broken text as no points', () => {
    assert.deepEqual(unpackPoints(packPoints([-1, 2])), [0, 1]);
    assert.deepEqual(unpackPoints('***'), []);
  });
});

describe('reading masks', () => {
  it('keeps a good mask as it was', () => {
    const masks = [mask([linear(), colour('intersect')])];
    assert.deepEqual(normaliseMasks(masks), masks);
  });

  it('clamps numbers, names an unnamed mask, and drops sliders at zero', () => {
    const [m] = normaliseMasks([{ parts: [{ kind: 'radial', cx: 9, rx: -1, feather: 300 }], amount: 140, adjust: { exposure: 9, contrast: 0, made: 3 } }]);
    assert.equal(m.name, 'Mask 1');
    assert.equal(m.amount, 100);
    assert.deepEqual(m.adjust, { exposure: 4 });
    const part = m.parts[0];
    assert.equal(part.cx, 2);
    assert.equal(part.rx, 0.002);
    assert.equal(part.feather, 100);
    assert.equal(part.mode, 'add');
  });

  it('drops a mask with no readable part, a colour range with no samples, and anything past the limits', () => {
    assert.deepEqual(normaliseMasks([{ parts: [] }, { parts: [{ kind: 'colour', samples: [] }] }, { parts: [{ kind: 'face' }] }]), []);
    const many = Array.from({ length: MAX_MASKS + 3 }, (_, i) => mask([linear()], { id: `m${i}` }));
    assert.equal(normaliseMasks(many).length, MAX_MASKS);
    const samples = Array.from({ length: MAX_SAMPLES + 2 }, () => [0.5, 0.5, 0.5]);
    assert.equal(normaliseMasks([mask([{ ...colour(), samples }])])[0].parts[0].samples.length, MAX_SAMPLES);
  });

  it('only lets ranges keep "only where", and keeps one colour and one brightness range a mask', () => {
    const [m] = normaliseMasks([mask([linear('intersect'), colour(), { ...colour(), id: 'col2' }, brightness('intersect'), brightness()])]);
    assert.deepEqual(m.parts.map((p) => `${p.kind}:${p.mode}`), ['linear:add', 'colour:add', 'brightness:intersect']);
  });

  it('puts a brightness range’s ends in order and refuses brush points that are not base64', () => {
    const [m] = normaliseMasks([mask([{ kind: 'brightness', lo: 80, hi: 20 }, { kind: 'brush', strokes: [{ points: 'a b' }, { points: packPoints([0.1, 0.1]) }] }])]);
    assert.deepEqual([m.parts[0].lo, m.parts[0].hi], [20, 80]);
    assert.equal(m.parts[1].strokes.length, 1);
  });

  it('gives two masks with one id different ids', () => {
    const masks = normaliseMasks([mask([linear()]), mask([radial()])]);
    assert.notEqual(masks[0].id, masks[1].id);
  });

  it('names a new mask after what made it', () => {
    assert.equal(maskName([], 'linear'), 'Linear gradient');
    assert.equal(maskName([{ name: 'Linear gradient' }, { name: 'Linear gradient 2' }], 'linear'), 'Linear gradient 3');
  });
});

describe('how much a mask covers', () => {
  it('is its shapes, less what they take away, times Amount', () => {
    close(coverage(mask([linear()]), { adds: 0.8, subtracts: 0 }), 0.8);
    close(coverage(mask([linear(), radial('subtract')]), { adds: 0.8, subtracts: 0.5 }), 0.4);
    close(coverage(mask([linear()], { amount: 50 }), { adds: 1, subtracts: 0 }), 0.5);
  });

  it('takes the larger of shapes and adding ranges, and multiplies by "only where" ranges', () => {
    close(coverage(mask([linear(), colour()]), { adds: 0.3, subtracts: 0 }, { colour: 0.9 }), 0.9);
    close(coverage(mask([linear(), colour('intersect')]), { adds: 0.5, subtracts: 0 }, { colour: 0.5 }), 0.25);
    close(coverage(mask([linear(), brightness('subtract')]), { adds: 1, subtracts: 0 }, { brightness: 0.25 }), 0.75);
  });

  it('covers the whole photo when nothing adds, so a mask of only take-aways means "all but"', () => {
    close(coverage(mask([radial('subtract')]), { adds: 0, subtracts: 1 }), 0);
    close(coverage(mask([radial('subtract')]), { adds: 0, subtracts: 0 }), 1);
  });

  it('turns inside out when inverted, before Amount', () => {
    close(coverage(mask([linear()], { invert: true, amount: 50 }), { adds: 0.8, subtracts: 0 }), 0.1);
  });

  it('measures a brightness range by the photo’s own brightness, easing off past each end', () => {
    const part = { lo: 40, hi: 60, smooth: 0 };
    close(brightnessRange(part, [0.5, 0.5, 0.5]), 1);
    close(brightnessRange(part, [0.1, 0.1, 0.1]), 0);
    close(brightnessRange(part, [0.9, 0.9, 0.9]), 0);
    const soft = brightnessRange({ lo: 40, hi: 60, smooth: 100 }, [0.3, 0.3, 0.3]);
    assert.ok(soft > 0 && soft < 1, `soft edge ${soft}`);
  });

  it('takes a colour near a sample, leaves one far from it, and widens with Refine', () => {
    const part = { samples: [[0.8, 0.2, 0.1]], refine: 50 };
    close(colourRange(part, [0.8, 0.2, 0.1]), 1);
    close(colourRange(part, [0.1, 0.3, 0.9]), 0);
    const near = [0.7, 0.3, 0.15];
    assert.ok(colourRange({ ...part, refine: 100 }, near) > colourRange({ ...part, refine: 10 }, near));
  });
});

describe('the shader’s numbers', () => {
  it('lay each shown mask in a slot, its sliders scaled as the shader reads them', () => {
    const masks = normaliseMasks([
      mask([linear(), brightness('intersect')], { id: 'a', adjust: { exposure: 1, contrast: 50, temp: -20, clarity: 30, sharpness: 40 }, amount: 80 }),
      mask([radial()], { id: 'b', off: true }),
      mask([colour()], { id: 'c', invert: true }),
    ]);
    const u = maskUniforms(masks);
    assert.equal(u.count, 2);
    assert.deepEqual(u.slots, [0, 2]);
    assert.deepEqual([...u.info.slice(0, 4)].map((n) => Number(n.toFixed(3))), [0.8, 0, 1, 0]);
    assert.deepEqual([...u.light.slice(0, 4)], [1, 0.5, 0, 0]);
    close(u.light2[2], -0.2);
    close(u.look[2], 0.3);
    close(u.detail[0], 0.4);
    assert.deepEqual([u.detail[2], u.detail[3]], [1, 0]);
    assert.equal(u.brightness[3], 2, 'only where');
    // The colour mask: inverted, no shapes, one sample.
    assert.deepEqual([u.info[5], u.info[6]], [1, 1]);
    assert.deepEqual([u.detail[6], u.detail[7]], [0, 0]);
    assert.deepEqual([u.colour[4], u.colour[6]], [1, 1]);
    assert.deepEqual([...u.samples.slice(MAX_SAMPLES * 3, MAX_SAMPLES * 3 + 3)].map((n) => Number(n.toFixed(3))), [0.8, 0.2, 0.1]);
  });
});

describe('Brightness on a mask', () => {
  it('is read, clamped, packed for the shader and named in the history', () => {
    const [kept, clamped, none] = normaliseMasks([
      mask([linear()], { id: 'a', name: 'Sky', adjust: { brightness: 30 } }),
      mask([radial()], { id: 'b', adjust: { brightness: -150 } }),
      mask([radial()], { id: 'c', adjust: { exposure: 0.5 } }),
    ]);
    assert.deepEqual(kept.adjust, { brightness: 30 });
    assert.deepEqual(clamped.adjust, { brightness: -100 });
    const u = maskUniforms([kept, clamped, none]);
    assert.deepEqual([...u.tone.slice(0, 12)].map((n) => Number(n.toFixed(3))), [0.3, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(describeMaskChange([{ ...kept, adjust: {} }], [kept]), 'Sky: Brightness +30');
  });
});

describe('masks in a recipe', () => {
  it('start empty, are kept through reading, and count as an edit', () => {
    assert.deepEqual(freshRecipe().masks, []);
    const recipe = normaliseRecipe({ masks: [mask([linear()])] });
    assert.equal(recipe.masks.length, 1);
    assert.equal(isDefaultRecipe(recipe), false);
    assert.equal(sameRecipe(recipe, normaliseRecipe(JSON.parse(JSON.stringify(recipe)))), true);
    assert.equal(sameRecipe(recipe, freshRecipe()), false);
  });

  it('name history steps for what changed', () => {
    const one = normaliseRecipe({ masks: [mask([linear()])] }).masks;
    assert.equal(describeMaskChange([], one), 'New mask: Sky');
    assert.equal(describeMaskChange(one, []), 'Delete mask: Sky');
    assert.equal(describeMaskChange(one, [{ ...one[0], adjust: { exposure: 0.25 } }]), 'Sky: Exposure +0.25');
    assert.equal(describeMaskChange(one, [{ ...one[0], invert: true }]), 'Invert Sky');
    assert.equal(describeMaskChange(one, [{ ...one[0], parts: [...one[0].parts, radial('subtract')] }]), 'Sky: take away radial gradient');
    const before = normaliseRecipe({});
    assert.equal(describeChange(before, { ...before, masks: one }), 'New mask: Sky');
  });
});

describe('masks in presets and pastes', () => {
  const source = normaliseRecipe({ exposure: 0.5, masks: [mask([linear()], { adjust: { exposure: -1, saturation: 40 } })] });

  it('are a group of their own', () => {
    assert.deepEqual(changedGroups(source), ['light', 'masks']);
    assert.deepEqual(changedGroups(freshRecipe()), []);
    const settings = settingsFrom(source, ['masks']);
    assert.equal(settings.values.masks.length, 1);
    assert.notEqual(settings.values.masks, source.masks, 'a copy, not the photo’s own');
    assert.deepEqual(describeSettings(settings).map((c) => c.detail), ['1 mask']);
  });

  it('take the place of the photo’s masks, their sliders scaled by Amount', () => {
    const target = normaliseRecipe({ masks: [mask([radial()], { id: 'other', name: 'Mine' })] });
    const settings = readPresetSettings(JSON.parse(JSON.stringify(settingsFrom(source, ['masks']))));
    const full = applyPreset(target, settings, APPLY_DEFAULTS);
    assert.deepEqual(full.masks.map((m) => m.name), ['Sky']);
    assert.deepEqual(full.masks[0].adjust, { exposure: -1, saturation: 40 });
    const half = applyPreset(target, settings, { ...APPLY_DEFAULTS, amount: 0.5 });
    assert.deepEqual(half.masks[0].adjust, { exposure: -0.5, saturation: 20 });
  });

  it('paste across, and pasting from a photo without masks takes them away', () => {
    assert.equal(pasteGroups(freshRecipe(), source, ['masks']).masks.length, 1);
    assert.equal(pasteGroups(source, freshRecipe(), ['masks']).masks.length, 0);
    assert.equal(pasteGroups(source, freshRecipe(), ['light']).masks.length, 1);
  });
});

describe('placing shapes on the picture', () => {
  const cases = [
    ['plain', { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, turns: 0, flipH: false, flipV: false }, {}],
    ['cropped, turned and flipped', { crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.5 }, angle: 7, turns: 1, flipH: true, flipV: false }, {}],
    ['with perspective and distortion', { crop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }, angle: -4, turns: 2, flipH: false, flipV: true }, { PerspectiveVertical: 20, PerspectiveHorizontal: -10, LensManualDistortionAmount: 30 }],
  ];
  for (const [name, geometry, crs] of cases) {
    it(`finds where a point of the photo is drawn, and back: ${name}`, () => {
      const mapping = sourceMapping(geometry, warpFrom(crs), 4000, 3000);
      for (const [u, v] of [[0.5, 0.5], [0.2, 0.3], [0.8, 0.9], [0.05, 0.95]]) {
        const [x, y] = sourcePoint(mapping, u, v);
        const back = outputPoint(mapping, x, y);
        assert.ok(back, `point ${u},${v} has a place`);
        close(back[0], u, `u of ${u},${v}`, 1e-4);
        close(back[1], v, `v of ${u},${v}`, 1e-4);
      }
    });
  }
});
