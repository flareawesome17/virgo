/**
 * The develop settings past Light and Colour, by their Camera Raw names.
 *
 * Curve, colour mixer, grading, effects, detail, optics, geometry and
 * calibration live in a recipe's `crs` settings under the names Lightroom
 * writes (`Clarity2012`, `HueAdjustmentOrange`, `ToneCurvePV2012`), so an
 * imported preset is already in the editor's own terms and a pasted edit
 * needs no translation. This table is what the editor knows about each one:
 * its range, where it starts, and what the panel calls it.
 *
 * A setting at its starting value is not stored, so an untouched photo has
 * no `crs` at all and two recipes that look the same compare the same.
 */
import type { GroupKey } from './presets';
import type { CrsSettings, CrsValue } from './recipe';

export interface CrsSpec {
  name: string;
  label: string;
  group: GroupKey;
  min: number;
  max: number;
  step: number;
  /** Where Camera Raw starts it for a JPEG; not stored while it is here. */
  start: number;
  /** "°" or "%", after the number. */
  unit?: string;
  /** A gradient under the slider's track. */
  track?: string;
}

/** The colour mixer's eight colours, in the order Lightroom lists them. */
export const MIXER_COLOURS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const;
export type MixerColour = (typeof MIXER_COLOURS)[number];

/** Each colour's centre, degrees of hue, for the shader and the picker. */
export const MIXER_HUES: Record<MixerColour, number> = {
  Red: 0,
  Orange: 30,
  Yellow: 60,
  Green: 120,
  Aqua: 180,
  Blue: 240,
  Purple: 270,
  Magenta: 300,
};

export const MIXER_SWATCH: Record<MixerColour, string> = {
  Red: '#E0503A',
  Orange: '#E8913A',
  Yellow: '#E0C23A',
  Green: '#5ABF4A',
  Aqua: '#3AB8C8',
  Blue: '#4A62E0',
  Purple: '#8A4AE0',
  Magenta: '#D84AC0',
};

export const GRADE_ZONES = ['Shadow', 'Midtone', 'Highlight', 'Global'] as const;
export type GradeZone = (typeof GRADE_ZONES)[number];

/** The point curves: the master, then red, green and blue. */
export const CURVE_KEYS = ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'] as const;
export type CurveKey = (typeof CURVE_KEYS)[number];
const CURVE_KEY_SET = new Set<string>(CURVE_KEYS);
export const IDENTITY_CURVE: readonly number[] = Object.freeze([0, 0, 255, 255]);
const MAX_CURVE_POINTS = 16;

const s = (
  name: string,
  label: string,
  group: GroupKey,
  min: number,
  max: number,
  extra: Partial<Pick<CrsSpec, 'step' | 'start' | 'unit' | 'track'>> = {},
): CrsSpec => ({ name, label, group, min, max, step: extra.step ?? 1, start: extra.start ?? 0, unit: extra.unit, track: extra.track });

const HUE_TRACK = 'linear-gradient(90deg, #E0503A, #E0C23A, #5ABF4A, #3AB8C8, #4A62E0, #C44AE0, #E0503A)';

export const CRS_SPECS: readonly CrsSpec[] = [
  // Curve, parametric.
  s('ParametricHighlights', 'Highlights', 'curve', -100, 100),
  s('ParametricLights', 'Lights', 'curve', -100, 100),
  s('ParametricDarks', 'Darks', 'curve', -100, 100),
  s('ParametricShadows', 'Shadows', 'curve', -100, 100),
  s('ParametricShadowSplit', 'Shadow split', 'curve', 10, 70, { start: 25 }),
  s('ParametricMidtoneSplit', 'Midtone split', 'curve', 20, 80, { start: 50 }),
  s('ParametricHighlightSplit', 'Highlight split', 'curve', 30, 90, { start: 75 }),
  // Colour mixer, and its black and white mix.
  ...MIXER_COLOURS.flatMap((colour) => [
    s(`HueAdjustment${colour}`, `${colour} hue`, 'mixer', -100, 100),
    s(`SaturationAdjustment${colour}`, `${colour} saturation`, 'mixer', -100, 100),
    s(`LuminanceAdjustment${colour}`, `${colour} luminance`, 'mixer', -100, 100),
    s(`GrayMixer${colour}`, `${colour} in black & white`, 'mixer', -100, 100),
  ]),
  // Colour grading.
  ...GRADE_ZONES.flatMap((zone) => {
    const name = zone === 'Global' ? 'Overall' : `${zone}s`;
    return [
      s(`ColorGrade${zone}Hue`, `${name} hue`, 'grading', 0, 359, { unit: '°', track: HUE_TRACK }),
      s(`ColorGrade${zone}Sat`, `${name} saturation`, 'grading', 0, 100),
      s(`ColorGrade${zone}Lum`, `${name} luminance`, 'grading', -100, 100),
    ];
  }),
  s('ColorGradeBlending', 'Blending', 'grading', 0, 100, { start: 50 }),
  s('ColorGradeBalance', 'Balance', 'grading', -100, 100),
  // Effects.
  s('Texture', 'Texture', 'effects', -100, 100),
  s('Clarity2012', 'Clarity', 'effects', -100, 100),
  s('Dehaze', 'Dehaze', 'effects', -100, 100),
  s('PostCropVignetteAmount', 'Vignette', 'effects', -100, 100),
  s('PostCropVignetteMidpoint', 'Midpoint', 'effects', 0, 100, { start: 50 }),
  s('PostCropVignetteRoundness', 'Roundness', 'effects', -100, 100),
  s('PostCropVignetteFeather', 'Feather', 'effects', 0, 100, { start: 50 }),
  s('PostCropVignetteHighlightContrast', 'Highlights', 'effects', 0, 100),
  s('GrainAmount', 'Grain', 'effects', 0, 100),
  s('GrainSize', 'Size', 'effects', 0, 100, { start: 25 }),
  s('GrainFrequency', 'Roughness', 'effects', 0, 100, { start: 50 }),
  // Detail.
  s('Sharpness', 'Sharpening', 'detail', 0, 150),
  s('SharpenRadius', 'Radius', 'detail', 0.5, 3, { step: 0.1, start: 1 }),
  s('SharpenDetail', 'Detail', 'detail', 0, 100, { start: 25 }),
  s('SharpenEdgeMasking', 'Masking', 'detail', 0, 100),
  s('LuminanceSmoothing', 'Noise', 'detail', 0, 100),
  s('LuminanceNoiseReductionDetail', 'Detail', 'detail', 0, 100, { start: 50 }),
  s('LuminanceNoiseReductionContrast', 'Contrast', 'detail', 0, 100),
  s('ColorNoiseReduction', 'Colour noise', 'detail', 0, 100),
  s('ColorNoiseReductionDetail', 'Detail', 'detail', 0, 100, { start: 50 }),
  s('ColorNoiseReductionSmoothness', 'Smoothness', 'detail', 0, 100, { start: 50 }),
  // Optics.
  s('LensProfileEnable', 'Lens corrections', 'optics', 0, 1),
  s('LensProfileDistortionScale', 'Profile distortion', 'optics', 0, 200, { start: 100 }),
  s('LensProfileVignettingScale', 'Profile vignetting', 'optics', 0, 200, { start: 100 }),
  s('LensProfileFocalLength', 'Focal length', 'optics', 1, 2000, { step: 0.1, start: 1, unit: ' mm' }),
  s('AutoLateralCA', 'Remove colour fringes', 'optics', 0, 1),
  s('DefringePurpleAmount', 'Purple fringes', 'optics', 0, 20),
  s('DefringePurpleHueLo', 'Purple hue from', 'optics', 0, 100, { start: 30 }),
  s('DefringePurpleHueHi', 'Purple hue to', 'optics', 0, 100, { start: 70 }),
  s('DefringeGreenAmount', 'Green fringes', 'optics', 0, 20),
  s('DefringeGreenHueLo', 'Green hue from', 'optics', 0, 100, { start: 40 }),
  s('DefringeGreenHueHi', 'Green hue to', 'optics', 0, 100, { start: 60 }),
  s('LensManualDistortionAmount', 'Distortion by hand', 'optics', -100, 100),
  s('VignetteAmount', 'Lens vignetting by hand', 'optics', -100, 100),
  s('VignetteMidpoint', 'Midpoint', 'optics', 0, 100, { start: 50 }),
  // Geometry.
  s('PerspectiveVertical', 'Vertical', 'geometry', -100, 100),
  s('PerspectiveHorizontal', 'Horizontal', 'geometry', -100, 100),
  s('PerspectiveRotate', 'Rotate', 'geometry', -10, 10, { step: 0.1, unit: '°' }),
  s('PerspectiveAspect', 'Aspect', 'geometry', -100, 100),
  s('PerspectiveScale', 'Scale', 'geometry', 50, 150, { start: 100, unit: '%' }),
  s('PerspectiveX', 'Offset X', 'geometry', -100, 100, { step: 0.1 }),
  s('PerspectiveY', 'Offset Y', 'geometry', -100, 100, { step: 0.1 }),
  // Calibration.
  s('ShadowTint', 'Shadows tint', 'calibration', -100, 100, { track: 'linear-gradient(90deg, #5DB35D, #D8D3C4, #C85DC0)' }),
  s('RedHue', 'Red hue', 'calibration', -100, 100),
  s('RedSaturation', 'Red saturation', 'calibration', -100, 100),
  s('GreenHue', 'Green hue', 'calibration', -100, 100),
  s('GreenSaturation', 'Green saturation', 'calibration', -100, 100),
  s('BlueHue', 'Blue hue', 'calibration', -100, 100),
  s('BlueSaturation', 'Blue saturation', 'calibration', -100, 100),
];

const SPEC_BY_NAME = new Map(CRS_SPECS.map((spec) => [spec.name, spec]));

export function crsSpec(name: string): CrsSpec | undefined {
  return SPEC_BY_NAME.get(name);
}

/** Camera Raw's starting value for a setting; 0 for one not in the table. */
export function crsStart(name: string): number {
  return SPEC_BY_NAME.get(name)?.start ?? 0;
}

/** The profile (looks.ts), drawn by name. */
const PROFILE_NAMES = /^(CameraProfile|LookName|LookAmount)$/;

/** Whether the editor draws this setting, rather than only keeping it. */
export function crsDrawn(name: string): boolean {
  return SPEC_BY_NAME.has(name) || CURVE_KEY_SET.has(name) || PROFILE_NAMES.test(name);
}

export function isCurveKey(name: string): name is CurveKey {
  return CURVE_KEY_SET.has(name);
}

/** A number setting, at its starting value when the recipe leaves it out. */
export function crsNumber(crs: CrsSettings, name: string): number {
  const value = crs[name];
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return crsStart(name);
}

/** A point curve as [x0, y0, x1, y1, …], straight when the recipe has none. */
export function crsCurve(crs: CrsSettings, name: CurveKey): number[] {
  const value = crs[name];
  return Array.isArray(value) ? value : IDENTITY_CURVE.slice();
}

/**
 * A point curve made usable: points on the 0–255 grid, left to right, no two
 * at one x, the ends present, at most MAX_CURVE_POINTS. Null for one that is
 * not a curve or is the straight line.
 */
export function cleanCurve(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length < 4 || value.length % 2 !== 0) return null;
  const points: [number, number][] = [];
  for (let i = 0; i < value.length; i += 2) {
    const x = value[i];
    const y = value[i + 1];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([Math.round(Math.min(255, Math.max(0, x))), Math.round(Math.min(255, Math.max(0, y)))]);
  }
  points.sort((a, b) => a[0] - b[0]);
  const unique: [number, number][] = [];
  for (const point of points) {
    if (unique.length && unique[unique.length - 1][0] === point[0]) unique[unique.length - 1] = point;
    else unique.push(point);
  }
  if (unique.length < 2) return null;
  // Too many: keep the ends and an even spread between.
  let kept = unique;
  if (kept.length > MAX_CURVE_POINTS) {
    const step = (kept.length - 1) / (MAX_CURVE_POINTS - 1);
    kept = Array.from({ length: MAX_CURVE_POINTS }, (_, i) => unique[Math.round(i * step)]);
  }
  const flat = kept.flat();
  if (flat.length === 4 && flat[0] === 0 && flat[1] === 0 && flat[2] === 255 && flat[3] === 255) return null;
  return flat;
}

const INERT = /^(ToneCurveName|Upright[A-Z])/;

const LEGACY_SPLIT: [string, string][] = [
  ['SplitToningShadowHue', 'ColorGradeShadowHue'],
  ['SplitToningShadowSaturation', 'ColorGradeShadowSat'],
  ['SplitToningHighlightHue', 'ColorGradeHighlightHue'],
  ['SplitToningHighlightSaturation', 'ColorGradeHighlightSat'],
  ['SplitToningBalance', 'ColorGradeBalance'],
];

/**
 * Settings as the editor keeps them: numbers inside their range, curves
 * cleaned, settings at their starting value left out, and older Lightroom
 * names read as the newer ones (Split Toning as Colour Grading, the 2010
 * Clarity as Clarity2012). Settings the editor only keeps pass through.
 */
export function normaliseCrs(crs: CrsSettings): CrsSettings {
  const out: CrsSettings = {};
  const has = (name: string) => name in crs;
  for (const [name, value] of Object.entries(crs)) {
    if (/^SplitToning/.test(name)) continue;
    if (name === 'Clarity') continue;
    // Labels and switched-off settings Lightroom writes into every preset:
    // the curve's name (its points are what count), Upright's bookkeeping.
    if (INERT.test(name)) continue;
    if (name === 'PerspectiveUpright' && (value === 0 || value === '0')) continue;
    if (name === 'CurveRefineSaturation' && value === 100) continue;
    out[name] = value;
  }
  if (has('Clarity') && !has('Clarity2012')) out.Clarity2012 = crs.Clarity;
  // Lightroom writes both names since grading came in; an older preset has
  // only Split Toning, which is grading with the zones fully blended.
  const graded = Object.keys(crs).some((name) => /^ColorGrade(Shadow|Highlight)(Hue|Sat)$/.test(name));
  if (!graded && LEGACY_SPLIT.some(([from]) => has(from))) {
    for (const [from, to] of LEGACY_SPLIT) if (has(from)) out[to] = crs[from];
    if (!has('ColorGradeBlending')) out.ColorGradeBlending = 100;
  }
  for (const [name, value] of Object.entries(out)) {
    if (isCurveKey(name)) {
      const curve = cleanCurve(value);
      if (curve) out[name] = curve;
      else delete out[name];
      continue;
    }
    const spec = SPEC_BY_NAME.get(name);
    if (!spec) continue;
    let number: number | null = null;
    if (typeof value === 'number' && Number.isFinite(value)) number = value;
    else if (typeof value === 'boolean') number = value ? 1 : 0;
    else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) number = Number(value);
    if (number === null) {
      delete out[name];
      continue;
    }
    number = Math.min(spec.max, Math.max(spec.min, number));
    // Steps finer than the slider's would make two equal-looking recipes differ.
    number = Math.round(number / spec.step) * spec.step;
    number = Number(number.toFixed(4));
    if (number === spec.start) delete out[name];
    else out[name] = number;
  }
  return out;
}

/** A setting's value as its slider shows it: "+12", "0.8", "205°". */
export function formatCrs(spec: CrsSpec, value: number): string {
  const digits = spec.step < 1 ? 1 : 0;
  const shown = value.toFixed(digits);
  const signed = spec.min < 0 && Number(shown) > 0 ? `+${shown}` : Number(shown) === 0 ? (0).toFixed(digits) : shown;
  return `${signed}${spec.unit ?? ''}`;
}

/** What the history list calls a change to these settings. */
/** A stored profile name as people read it: "Virgo Portrait" is Portrait. */
export function profileLabel(name: CrsValue | undefined): string | null {
  if (typeof name !== 'string' || !name) return null;
  return name.replace(/^Virgo /, '');
}

export function describeCrsChange(before: CrsSettings, after: CrsSettings): string | null {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...names].filter((name) => !sameValue(before[name], after[name]));
  if (changed.length === 0) return null;
  // Choosing a profile can put its Amount back too.
  if (changed.every((name) => /^(CameraProfile|LookName|LookAmount)$/.test(name))) {
    if (!changed.includes('LookAmount') || changed.length > 1) return `Profile ${profileLabel(after.CameraProfile ?? after.LookName) ?? 'default'}`;
    return `Profile amount ${Math.round((typeof after.LookAmount === 'number' ? after.LookAmount : 1) * 100)}`;
  }
  if (changed.length === 1) {
    const name = changed[0];
    if (isCurveKey(name)) {
      const channel = name.replace('ToneCurvePV2012', '');
      return channel ? `${channel} curve` : 'Curve';
    }
    const spec = SPEC_BY_NAME.get(name);
    // A switch (0 or 1) reads as on or off.
    if (spec && spec.min === 0 && spec.max === 1 && spec.step === 1) return `${spec.label} ${crsNumber(after, name) > 0 ? 'on' : 'off'}`;
    if (spec) return `${spec.label} ${formatCrs(spec, crsNumber(after, name))}`;
    return 'Kept settings';
  }
  // A colour wheel moves hue and saturation together.
  const zone = /^ColorGrade(Shadow|Midtone|Highlight|Global)(Hue|Sat)$/;
  const zones = new Set(changed.map((name) => zone.exec(name)?.[1] ?? null));
  if (zones.size === 1 && !zones.has(null)) {
    const which = [...zones][0] as GradeZone;
    return `${which === 'Global' ? 'Overall' : `${which}s`} wheel`;
  }
  return null;
}

function sameValue(a: CrsValue | undefined, b: CrsValue | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((n, i) => n === b[i]);
  }
  return a === b;
}
