/**
 * A recipe's later panels as the numbers the shader takes.
 *
 * Pure arithmetic, no WebGL, so it can be checked in tests: the calibration
 * matrix, the mixer's per-colour amounts, the grading wheels, and the
 * strengths of the effects and detail settings.
 */
import { GRADE_ZONES, MIXER_COLOURS, MIXER_HUES, crsNumber, type MixerColour } from './crs';
import type { CrsSettings } from './recipe';

/** Row-major 3×3. */
export type Matrix3 = [number, number, number, number, number, number, number, number, number];

const IDENTITY3: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** How far Hue ±100 in Calibration turns a primary. */
const CALIBRATION_TURN = (25 * Math.PI) / 180;
/** How much Saturation ±100 in Calibration scales a primary's colour. */
const CALIBRATION_SATURATION = 0.5;

/** `p` turned by `radians` about the grey axis (Rodrigues). */
function turnAboutGrey(p: [number, number, number], radians: number): [number, number, number] {
  const k = 1 / Math.sqrt(3);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dot = (p[0] + p[1] + p[2]) * k;
  // k × p, with k = (1, 1, 1) / √3.
  const cross: [number, number, number] = [k * (p[2] - p[1]), k * (p[0] - p[2]), k * (p[1] - p[0])];
  return [0, 1, 2].map((i) => p[i] * cos + cross[i] * sin + k * dot * (1 - cos)) as [number, number, number];
}

/**
 * Calibration's red, green and blue primaries moved and their colour scaled,
 * as one matrix on linear RGB, then balanced so white stays white.
 */
export function calibrationMatrix(crs: CrsSettings): Matrix3 {
  const primaries = (['Red', 'Green', 'Blue'] as const).map((name, i) => {
    const hue = crsNumber(crs, `${name}Hue`) / 100;
    const saturation = crsNumber(crs, `${name}Saturation`) / 100;
    const unit: [number, number, number] = [0, 0, 0];
    unit[i] = 1;
    const turned = turnAboutGrey(unit, hue * CALIBRATION_TURN);
    const grey = (turned[0] + turned[1] + turned[2]) / 3;
    const k = 1 + saturation * CALIBRATION_SATURATION;
    return turned.map((v) => grey + (v - grey) * k) as [number, number, number];
  });
  if (primaries.every((p, i) => p.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-9))) return IDENTITY3.slice() as Matrix3;
  // Columns are the new primaries; rows scaled so (1, 1, 1) maps to itself.
  const m: Matrix3 = [
    primaries[0][0], primaries[1][0], primaries[2][0],
    primaries[0][1], primaries[1][1], primaries[2][1],
    primaries[0][2], primaries[1][2], primaries[2][2],
  ];
  for (let row = 0; row < 3; row++) {
    const sum = m[row * 3] + m[row * 3 + 1] + m[row * 3 + 2];
    const k = Math.abs(sum) > 1e-6 ? 1 / sum : 1;
    for (let col = 0; col < 3; col++) m[row * 3 + col] *= k;
  }
  return m;
}

export function isIdentity3(m: Matrix3): boolean {
  return m.every((v, i) => Math.abs(v - IDENTITY3[i]) < 1e-9);
}

/** The mixer's eight colours, each -1 to 1: hue, saturation, luminance, and the black and white mix. */
export interface Mixer {
  hue: Float32Array;
  saturation: Float32Array;
  luminance: Float32Array;
  grey: Float32Array;
  inUse: boolean;
}

export function mixerFrom(crs: CrsSettings): Mixer {
  const pick = (prefix: string) => new Float32Array(MIXER_COLOURS.map((colour) => crsNumber(crs, `${prefix}${colour}`) / 100));
  const hue = pick('HueAdjustment');
  const saturation = pick('SaturationAdjustment');
  const luminance = pick('LuminanceAdjustment');
  const grey = pick('GrayMixer');
  const inUse = [hue, saturation, luminance, grey].some((list) => list.some((v) => v !== 0));
  return { hue, saturation, luminance, grey, inUse };
}

/** Each wheel as (hue in radians, saturation 0–1, luminance -1–1). */
export interface Grading {
  zones: Float32Array;
  /** 0–1. */
  blending: number;
  /** -1–1; positive gives the highlights more of the picture. */
  balance: number;
  inUse: boolean;
}

export function gradingFrom(crs: CrsSettings): Grading {
  const zones = new Float32Array(GRADE_ZONES.length * 3);
  let inUse = false;
  GRADE_ZONES.forEach((zone, i) => {
    const hue = (crsNumber(crs, `ColorGrade${zone}Hue`) * Math.PI) / 180;
    const saturation = crsNumber(crs, `ColorGrade${zone}Sat`) / 100;
    const luminance = crsNumber(crs, `ColorGrade${zone}Lum`) / 100;
    zones.set([hue, saturation, luminance], i * 3);
    if (saturation !== 0 || luminance !== 0) inUse = true;
  });
  return {
    zones,
    blending: crsNumber(crs, 'ColorGradeBlending') / 100,
    balance: crsNumber(crs, 'ColorGradeBalance') / 100,
    inUse,
  };
}

/** A colour wheel's point for a hue and saturation: x right, y up, radius 1 at full saturation. */
export function wheelPoint(hueDegrees: number, saturation: number): [number, number] {
  const radians = (hueDegrees * Math.PI) / 180;
  return [Math.cos(radians) * (saturation / 100), Math.sin(radians) * (saturation / 100)];
}

/** The hue (0–359) and saturation (0–100) at a wheel's point. */
export function wheelValue(x: number, y: number): { hue: number; saturation: number } {
  const saturation = Math.min(100, Math.round(Math.hypot(x, y) * 100));
  const hue = saturation === 0 ? 0 : Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) % 360;
  return { hue, saturation };
}

/** Everything else the develop shader needs, each scaled to where the shader uses it. */
export interface Effects {
  texture: number;
  clarity: number;
  dehaze: number;
  /** amount -1–1, midpoint 0–1, roundness -1–1, feather 0–1. */
  vignette: [number, number, number, number];
  vignetteHighlights: number;
  /** amount 0–1, size in original pixels, roughness 0–1. */
  grain: [number, number, number];
  /** amount 0–1.5, radius in original pixels, detail 0–1, masking 0–1. */
  sharpen: [number, number, number, number];
  /** amount, detail, contrast, each 0–1. */
  noise: [number, number, number];
  colourNoise: [number, number, number];
  /** purple amount, green amount (0–1), and whether fringes are removed automatically. */
  fringe: [number, number, number];
  /** purple hue from/to, green hue from/to, in degrees. */
  fringeHues: [number, number, number, number];
  /** Optics' lens vignetting: amount -1–1, midpoint 0–1. */
  lensVignette: [number, number];
  shadowTint: number;
}

export function effectsFrom(crs: CrsSettings): Effects {
  const n = (name: string) => crsNumber(crs, name);
  // Lightroom's fringe hue sliders run 0–100 across a band of hues.
  const purpleHue = (v: number) => 220 + v * 1.2;
  const greenHue = (v: number) => 40 + v * 1.4;
  return {
    texture: n('Texture') / 100,
    clarity: n('Clarity2012') / 100,
    dehaze: n('Dehaze') / 100,
    vignette: [n('PostCropVignetteAmount') / 100, n('PostCropVignetteMidpoint') / 100, n('PostCropVignetteRoundness') / 100, n('PostCropVignetteFeather') / 100],
    vignetteHighlights: n('PostCropVignetteHighlightContrast') / 100,
    grain: [n('GrainAmount') / 100, 1 + (n('GrainSize') / 100) * 4, n('GrainFrequency') / 100],
    sharpen: [n('Sharpness') / 100, n('SharpenRadius'), n('SharpenDetail') / 100, n('SharpenEdgeMasking') / 100],
    noise: [n('LuminanceSmoothing') / 100, n('LuminanceNoiseReductionDetail') / 100, n('LuminanceNoiseReductionContrast') / 100],
    colourNoise: [n('ColorNoiseReduction') / 100, n('ColorNoiseReductionDetail') / 100, n('ColorNoiseReductionSmoothness') / 100],
    fringe: [n('DefringePurpleAmount') / 20, n('DefringeGreenAmount') / 20, n('AutoLateralCA') > 0 ? 1 : 0],
    fringeHues: [purpleHue(n('DefringePurpleHueLo')), purpleHue(n('DefringePurpleHueHi')), greenHue(n('DefringeGreenHueLo')), greenHue(n('DefringeGreenHueHi'))],
    lensVignette: [n('VignetteAmount') / 100, n('VignetteMidpoint') / 100],
    shadowTint: n('ShadowTint') / 100,
  };
}

/**
 * Whether the photograph's neighbourhood must be read per pixel (sharpening,
 * noise, texture, fringes) and from smaller copies of it: a saved copy then
 * needs the full photograph's mipmaps.
 */
export function needsNeighbours(effects: Effects): boolean {
  return (
    effects.sharpen[0] > 0 ||
    effects.noise[0] > 0 ||
    effects.colourNoise[0] > 0 ||
    effects.texture !== 0 ||
    effects.fringe.some((v) => v > 0)
  );
}

/** White balance as per-channel gains, brightness kept. */
export function whiteBalanceGains(temp: number, tint: number): [number, number, number] {
  const t = temp / 100;
  const m = tint / 100;
  const r = 2 ** (0.45 * t);
  const g = 2 ** (-0.3 * m);
  const b = 2 ** (-0.45 * t);
  const brightness = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / brightness, g / brightness, b / brightness];
}

/** White balance that makes `rgb` (linear, as the photo stores it) grey: the picker. */
export function neutralBalance(rgb: [number, number, number]): { temp: number; tint: number } {
  const [r, g, b] = rgb.map((v) => Math.max(1e-4, v));
  // Gains are 2^(0.45 t) for red and 2^(-0.45 t) for blue, 2^(-0.3 m) for green.
  // Grey when r·2^(0.45t) = g·2^(-0.3m) = b·2^(-0.45t); t and m are Temp and Tint / 100.
  const t = Math.log2(b / r) / 0.9;
  const m = (Math.log2(g / r) - 0.45 * t) / 0.3;
  const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v * 100)));
  return { temp: clamp(t), tint: clamp(m) };
}

/**
 * The two mixer colours a colour sits between (linear RGB, white balance
 * applied), weighted by how near each is: what the targeted drag moves.
 * Same hue as the shader reads; empty for a grey, which no colour owns.
 */
export function mixerBands(rgb: [number, number, number]): { colour: MixerColour; weight: number }[] {
  const [r, g, b] = rgb.map((v) => Math.max(0, v) ** (1 / 2.2));
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  if (hi <= 1e-5 || (hi - lo) / hi < 0.04) return [];
  const d = hi - lo;
  const sixth = hi === r ? (((g - b) / d) % 6 + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hue = sixth * 60;
  for (let i = 0; i < MIXER_COLOURS.length; i++) {
    const from = MIXER_HUES[MIXER_COLOURS[i]];
    const to = i === MIXER_COLOURS.length - 1 ? 360 : MIXER_HUES[MIXER_COLOURS[i + 1]];
    if (hue < from || hue >= to) continue;
    const t = (hue - from) / (to - from);
    const bands = [
      { colour: MIXER_COLOURS[i], weight: 1 - t },
      { colour: MIXER_COLOURS[(i + 1) % MIXER_COLOURS.length], weight: t },
    ];
    return bands.filter((band) => band.weight >= 0.1);
  }
  return [];
}
