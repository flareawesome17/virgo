// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/mask-colour.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fromCameraRaw, parseXmp } from './lightroom.ts';
import {
  GRADE_PUSH,
  colourInUse,
  describeMaskChange,
  gradePush,
  hueRgb,
  maskGrade,
  maskUniforms,
  normaliseMasks,
  packGradeShape,
  patchMaskColour,
  pushBlue,
  unpackGradeShape,
  withoutColour,
} from './masks.ts';
import { APPLY_DEFAULTS, applyPreset } from './presets.ts';
import { freshRecipe } from './recipe.ts';

const radial = { id: 'p', kind: 'radial', mode: 'add', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, angle: 0, feather: 50 };
const mask = (extra = {}) => ({ id: 'm', name: 'Sky', parts: [radial], invert: false, amount: 100, off: false, adjust: {}, ...extra });
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

describe('a mask’s colour', () => {
  it('keeps the settings it knows, clamped and whole, and leaves out starts and strangers', () => {
    const [read] = normaliseMasks([
      mask({ colour: { ColorGradeShadowHue: 400, ColorGradeShadowSat: 30.4, ColorGradeMidtoneLum: -150, ColorGradeBlending: 50, ColorGradeBalance: 0, SwatchSat: 0, Exposure2012: 2, SwatchHue: 'red' } }),
    ]);
    assert.deepEqual(read.colour, { ColorGradeShadowHue: 359, ColorGradeShadowSat: 30, ColorGradeMidtoneLum: -100 });
    const [plain] = normaliseMasks([mask({ colour: { ColorGradeBlending: 50 } })]);
    assert.equal('colour' in plain, false, 'nothing but starts is no colour at all');
  });

  it('reads the Hue slider with the others', () => {
    const [read] = normaliseMasks([mask({ adjust: { hue: 140, saturation: 10 } })]);
    assert.deepEqual(read.adjust, { hue: 100, saturation: 10 });
  });

  it('patches settings in and out', () => {
    let colour = patchMaskColour(undefined, { SwatchHue: 210, SwatchSat: 40 });
    assert.deepEqual(colour, { SwatchHue: 210, SwatchSat: 40 });
    colour = patchMaskColour(colour, { SwatchSat: 0, ColorGradeBlending: 70, Saturation: 5 });
    assert.deepEqual(colour, { SwatchHue: 210, ColorGradeBlending: 70 });
    assert.equal(patchMaskColour(colour, { SwatchHue: undefined, ColorGradeBlending: 50 }), undefined);
    assert.equal('colour' in withoutColour(mask({ colour })), false);
  });

  it('counts as in use only when something would show', () => {
    assert.equal(colourInUse(undefined), false);
    assert.equal(colourInUse({ ColorGradeShadowHue: 200, ColorGradeBlending: 80 }), false, 'a hue with no saturation tints nothing');
    assert.equal(colourInUse({ ColorGradeHighlightLum: -10 }), true);
    assert.equal(colourInUse({ SwatchSat: 5 }), true);
  });
});

describe('the numbers the shaders get', () => {
  it('a wheel’s hue goes round as the photo’s own wheels do', () => {
    assert.deepEqual(hueRgb(0), [1, 0, 0]);
    assert.deepEqual(hueRgb(60), [1, 1, 0]);
    assert.deepEqual(hueRgb(120), [0, 1, 0]);
    assert.deepEqual(hueRgb(240), [0, 0, 1]);
    assert.deepEqual(hueRgb(-120), hueRgb(240));
  });

  it('a push has no brightness of its own, so blue rebuilds from red and green', () => {
    for (const hue of [0, 37, 120, 200, 300]) {
      const [r, g] = gradePush(hue, 0.5);
      const b = pushBlue(r, g);
      close(0.2126 * r + 0.7152 * g + 0.0722 * b, 0);
      const c = hueRgb(hue);
      const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      close(b, (c[2] - l) * 0.5, 1e-5);
    }
  });

  it('packs Blending and Balance into one number and back', () => {
    for (const [blending, balance] of [[0, -100], [50, 0], [100, 100], [73, -41], [12, 99]]) {
      assert.deepEqual(unpackGradeShape(packGradeShape(blending, balance)), { blending, balance });
    }
  });

  it('lays out shadows, midtones, highlights and overall, the swatch folded into overall', () => {
    const g = maskGrade({ ColorGradeShadowHue: 220, ColorGradeShadowSat: 50, ColorGradeHighlightLum: 40, SwatchHue: 30, SwatchSat: 20, ColorGradeGlobalHue: 30, ColorGradeGlobalSat: 10 });
    assert.equal(g.length, 12);
    const [sr, sg] = gradePush(220, 0.5 * GRADE_PUSH);
    close(g[0], sr);
    close(g[1], sg);
    close(g[2], 0);
    for (const n of g.slice(3, 6)) close(n, 0);
    close(g[8], 0.4 * 0.35);
    const [gr] = gradePush(30, 0.1 * GRADE_PUSH);
    const [wr] = gradePush(30, 0.2 * 0.3);
    close(g[9], gr + wr);
  });

  it('sends Hue as a turn, and the wheels only for masks that use them', () => {
    const u = maskUniforms([
      mask({ adjust: { hue: 50 } }),
      mask({ id: 'n', colour: { ColorGradeMidtoneHue: 90, ColorGradeMidtoneSat: 30, ColorGradeBalance: -20 } }),
      mask({ id: 'o', off: true, colour: { SwatchSat: 50 } }),
    ]);
    assert.equal(u.count, 2);
    close(u.info[3], Math.PI / 2);
    assert.equal(u.colour[3], -1, 'the first mask has no colour');
    assert.deepEqual(unpackGradeShape(u.colour[7]), { blending: 50, balance: -20 });
    assert.equal(u.gradeOn, true);
    close(u.grade0[4 + 3], gradePush(90, 0.3 * GRADE_PUSH)[0]);
    assert.equal(maskUniforms([mask({ colour: { SwatchSat: 50 }, off: true })]).gradeOn, false, 'a hidden mask’s colour is not drawn');
  });
});

describe('history, presets and Lightroom', () => {
  it('names a colour change', () => {
    const before = [mask()];
    assert.equal(describeMaskChange(before, [mask({ colour: { SwatchHue: 20, SwatchSat: 30 } })]), 'Sky: colour');
    assert.equal(describeMaskChange(before, [mask({ colour: { ColorGradeShadowSat: 30 } })]), 'Sky: colour grading');
    assert.equal(describeMaskChange(before, [mask({ adjust: { hue: 12 } })]), 'Sky: Hue +12');
  });

  it('a preset’s Amount mixes the colour from nothing, keeping its hues', () => {
    const settings = { groups: ['masks'], values: { masks: [mask({ colour: { ColorGradeShadowHue: 220, ColorGradeShadowSat: 60, ColorGradeBlending: 90, ColorGradeBalance: -40, SwatchHue: 30, SwatchSat: 20 } })] } };
    const half = applyPreset(freshRecipe(), settings, { ...APPLY_DEFAULTS, amount: 0.5 });
    assert.deepEqual(half.masks[0].colour, { ColorGradeShadowHue: 220, ColorGradeShadowSat: 30, ColorGradeBlending: 70, ColorGradeBalance: -20, SwatchHue: 30, SwatchSat: 10 });
  });

  it('brings Lightroom’s mask Hue and Color swatch', () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:PresetType="Normal" crs:HasSettings="True">
      <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Teal sky</rdf:li></rdf:Alt></crs:Name>
      <crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li><rdf:Description crs:What="Correction" crs:LocalHue="-0.25" crs:LocalToningHue="190" crs:LocalToningSaturation="0.35">
        <crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description crs:What="Mask/Image" crs:MaskSubType="2"/></rdf:li></rdf:Seq></crs:CorrectionMasks>
      </rdf:Description></rdf:li>
      <rdf:li><rdf:Description crs:What="Correction" crs:LocalToningHue="40" crs:LocalToningSaturation="60">
        <crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description crs:What="Mask/Image" crs:MaskSubType="1"/></rdf:li></rdf:Seq></crs:CorrectionMasks>
      </rdf:Description></rdf:li></rdf:Seq></crs:MaskGroupBasedCorrections>
    </rdf:Description></rdf:RDF></x:xmpmeta>`;
    const preset = fromCameraRaw(parseXmp(xmp), 'Teal sky.xmp', 'xmp');
    assert.deepEqual(preset.notes, []);
    const [sky, subject] = preset.settings.values.masks;
    assert.deepEqual(sky.adjust, { hue: -25 });
    assert.deepEqual(sky.colour, { SwatchHue: 190, SwatchSat: 35 });
    assert.deepEqual(subject.colour, { SwatchHue: 40, SwatchSat: 60 }, 'a swatch alone makes a mask, its saturation read as 0–100 when past 1');
    assert.deepEqual(subject.adjust, {});
  });
});
