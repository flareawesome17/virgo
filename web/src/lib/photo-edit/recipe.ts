/**
 * A photo edit, as numbers.
 *
 * The editor never changes a photograph. It keeps this recipe beside it (the
 * API's photo_edits table) and draws the photograph through it, so every
 * slider can be moved again tomorrow and the original is still there. Only
 * "Save a copy" turns a recipe into new pixels.
 *
 * `v` is the recipe's version. A field added later gets a default here, so an
 * older recipe opens as it was saved; a change that alters what an existing
 * field means bumps `v` and gets a migration in `normaliseRecipe`.
 *
 * v2 (profiles): a RAW with no profile named is drawn with Virgo Standard. An
 * edit saved before that was drawn plain, so reading a v1 edit names Virgo
 * Plain for it and it looks as it did.
 */

import { describeCrsChange, normaliseCrs } from './crs';
import { describeMaskChange, normaliseMasks, sameMasks, type Mask } from './masks';
import { describeSpotChange, normaliseSpots, sameSpots, type Spot } from './spots';

export const RECIPE_VERSION = 2;

/** What an edit saved before profiles was drawn with; see looks.ts. */
export const PRE_PROFILE_LOOK = 'Virgo Plain';

/**
 * The most a recipe may weigh as JSON: the API's MAX_RECIPE_BYTES. Brush
 * strokes are what fill it; a request also has to fit the API's 100 KB body.
 */
export const MAX_RECIPE_BYTES = 65_536;

export function recipeBytes(recipe: unknown): number {
  return new TextEncoder().encode(JSON.stringify(recipe)).length;
}

/** Crop and straighten, in the frame of the photograph after turns and flips. */
export interface CropRect {
  /** Left edge, 0–1 of the turned photograph's width. */
  x: number;
  /** Top edge, 0–1 of its height. */
  y: number;
  w: number;
  h: number;
}

export type CropAspect = 'original' | '1:1' | '4:5' | '3:2' | '16:9' | 'free';

export type QuarterTurns = 0 | 1 | 2 | 3;

/** One Camera Raw setting: a number, a name, a switch, or a curve's points. */
export type CrsValue = number | string | boolean | number[];

/**
 * Every panel past Light and Colour (curve, colour mixer, grading, effects,
 * detail, optics, geometry, calibration), by Camera Raw names:
 * `Clarity2012`, `ToneCurvePV2012`, `ColorGradeMidtoneHue`. See crs.ts for
 * what each one is. A few an import brings are kept without being drawn
 * (a camera profile, automatic Upright).
 */
export type CrsSettings = Record<string, CrsValue>;

const CRS_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const CRS_MAX_KEYS = 400;
const CRS_MAX_POINTS = 256;

export interface Recipe {
  v: typeof RECIPE_VERSION;
  /** Stops, -5 to +5. */
  exposure: number;
  /**
   * -100 to +100, as the rest below unless noted. Brightness bends the middle
   * tones and holds pure black and white where they are; Exposure moves all.
   */
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  /** Cooler to warmer. */
  temp: number;
  /** Greener to more magenta. */
  tint: number;
  vibrance: number;
  saturation: number;
  /** Black and white. */
  mono: boolean;
  crop: CropRect;
  aspect: CropAspect;
  /** Straighten, degrees, -45 to +45; positive turns the picture clockwise. */
  angle: number;
  /** Quarter turns clockwise. */
  turns: QuarterTurns;
  flipH: boolean;
  flipV: boolean;
  /** The later panels' settings; see CrsSettings. */
  crs: CrsSettings;
  /**
   * Local adjustments: brushes, gradients and ranges, each with its own
   * sliders. Placed on the original photograph, so they follow a crop or a
   * turn. See masks.ts.
   */
  masks: Mask[];
  /**
   * Remove: spots healed or cloned away, drawn in order onto the original
   * photograph before anything else. See spots.ts.
   */
  spots: Spot[];
}

export type SliderKey =
  | 'exposure'
  | 'brightness'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'temp'
  | 'tint'
  | 'vibrance'
  | 'saturation';

export interface SliderSpec {
  key: SliderKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** A gradient drawn under the track, as the boards show for Temp and Tint. */
  track?: string;
}

export const LIGHT_SLIDERS: readonly SliderSpec[] = [
  { key: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05 },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, step: 1 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1 },
  { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1 },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1 },
];

export const COLOUR_SLIDERS: readonly SliderSpec[] = [
  {
    key: 'temp',
    label: 'Temp',
    min: -100,
    max: 100,
    step: 1,
    track: 'linear-gradient(90deg, #4D7DD8, #D8D3C4, #E0B24D)',
  },
  {
    key: 'tint',
    label: 'Tint',
    min: -100,
    max: 100,
    step: 1,
    track: 'linear-gradient(90deg, #5DB35D, #D8D3C4, #C85DC0)',
  },
  { key: 'vibrance', label: 'Vibrance', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1 },
];

export const SLIDERS: readonly SliderSpec[] = [...LIGHT_SLIDERS, ...COLOUR_SLIDERS];

export const FULL_CROP: CropRect = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

export const DEFAULT_RECIPE: Readonly<Recipe> = Object.freeze({
  v: RECIPE_VERSION,
  exposure: 0,
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temp: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  mono: false,
  crop: FULL_CROP,
  aspect: 'original',
  angle: 0,
  turns: 0,
  flipH: false,
  flipV: false,
  crs: Object.freeze({}) as CrsSettings,
  masks: Object.freeze([]) as unknown as Mask[],
  spots: Object.freeze([]) as unknown as Spot[],
});

export function freshRecipe(): Recipe {
  return { ...DEFAULT_RECIPE, crop: { ...FULL_CROP }, crs: {}, masks: [], spots: [] };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const ASPECTS: readonly CropAspect[] = ['original', '1:1', '4:5', '3:2', '16:9', 'free'];

function cropFrom(value: unknown): CropRect {
  if (!value || typeof value !== 'object') return { ...FULL_CROP };
  const raw = value as Partial<Record<keyof CropRect, unknown>>;
  const x = clamp(numberOr(raw.x, 0), 0, 1);
  const y = clamp(numberOr(raw.y, 0), 0, 1);
  const w = clamp(numberOr(raw.w, 1), 0.01, 1 - x);
  const h = clamp(numberOr(raw.h, 1), 0.01, 1 - y);
  return { x, y, w, h };
}

/**
 * Camera Raw settings from anywhere: kept when they are a plain name with a
 * number, a short string, a switch or a list of numbers, dropped otherwise.
 */
export function crsFrom(value: unknown): CrsSettings {
  const crs: CrsSettings = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return crs;
  let count = 0;
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (count >= CRS_MAX_KEYS) break;
    if (!CRS_NAME.test(name)) continue;
    if (typeof raw === 'number' && Number.isFinite(raw)) crs[name] = raw;
    else if (typeof raw === 'boolean') crs[name] = raw;
    else if (typeof raw === 'string' && raw.length <= 200) crs[name] = raw;
    else if (
      Array.isArray(raw) &&
      raw.length <= CRS_MAX_POINTS * 2 &&
      raw.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      crs[name] = raw.slice();
    } else continue;
    count++;
  }
  return crs;
}

export function sameCrs(a: CrsSettings, b: CrsSettings): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => {
    const p = a[key];
    const q = b[key];
    if (Array.isArray(p) || Array.isArray(q)) {
      return Array.isArray(p) && Array.isArray(q) && p.length === q.length && p.every((n, i) => n === q[i]);
    }
    return p === q;
  });
}

/**
 * A recipe from whatever the API or an older editor stored.
 *
 * Anything missing or out of range falls back to its default rather than
 * refusing the whole recipe: a photo whose edit cannot be read would open as
 * if it had never been edited, which is worse than one slider resetting.
 */
export function normaliseRecipe(value: unknown): Recipe {
  const recipe = freshRecipe();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return recipe;
  const raw = value as Record<string, unknown>;
  for (const spec of SLIDERS) {
    recipe[spec.key] = clamp(numberOr(raw[spec.key], 0), spec.min, spec.max);
  }
  recipe.mono = raw.mono === true;
  recipe.crop = cropFrom(raw.crop);
  recipe.aspect = ASPECTS.includes(raw.aspect as CropAspect) ? (raw.aspect as CropAspect) : 'original';
  recipe.angle = clamp(numberOr(raw.angle, 0), -45, 45);
  const turns = numberOr(raw.turns, 0);
  recipe.turns = (((Math.round(turns) % 4) + 4) % 4) as QuarterTurns;
  recipe.flipH = raw.flipH === true;
  recipe.flipV = raw.flipV === true;
  recipe.crs = normaliseCrs(crsFrom(raw.crs));
  recipe.masks = normaliseMasks(raw.masks);
  recipe.spots = normaliseSpots(raw.spots);
  // An edit from before profiles keeps the plain look it was drawn with, even
  // one naming a Lightroom profile (kept then, never drawn). One with nothing
  // in it is no edit at all, and takes the new default.
  if (typeof raw.v === 'number' && raw.v < 2 && !isDefaultRecipe(recipe)) {
    recipe.crs.CameraProfile = PRE_PROFILE_LOOK;
    delete recipe.crs.LookName;
    delete recipe.crs.LookAmount;
  }
  return recipe;
}

function sameCrop(a: CropRect, b: CropRect): boolean {
  const near = (p: number, q: number) => Math.abs(p - q) < 1e-4;
  return near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
}

export function isGeometryDefault(recipe: Recipe): boolean {
  return (
    sameCrop(recipe.crop, FULL_CROP) &&
    recipe.angle === 0 &&
    recipe.turns === 0 &&
    !recipe.flipH &&
    !recipe.flipV
  );
}

export function isToneDefault(recipe: Recipe): boolean {
  return SLIDERS.every((spec) => recipe[spec.key] === 0) && !recipe.mono && Object.keys(recipe.crs).length === 0 && recipe.masks.length === 0 && recipe.spots.length === 0;
}

export function isDefaultRecipe(recipe: Recipe): boolean {
  return isToneDefault(recipe) && isGeometryDefault(recipe);
}

export function sameRecipe(a: Recipe, b: Recipe): boolean {
  return (
    SLIDERS.every((spec) => a[spec.key] === b[spec.key]) &&
    a.mono === b.mono &&
    sameCrop(a.crop, b.crop) &&
    a.aspect === b.aspect &&
    a.angle === b.angle &&
    a.turns === b.turns &&
    a.flipH === b.flipH &&
    a.flipV === b.flipV &&
    sameCrs(a.crs, b.crs) &&
    sameMasks(a.masks, b.masks) &&
    sameSpots(a.spots, b.spots)
  );
}

/** A slider's value as the panel shows it: "+0.45", "-12", "0". */
export function formatSliderValue(spec: Pick<SliderSpec, 'step'>, value: number): string {
  const digits = spec.step < 0.1 ? 2 : spec.step < 1 ? 1 : 0;
  const shown = value.toFixed(digits);
  if (Number(shown) === 0) return (0).toFixed(digits);
  return value > 0 ? `+${shown}` : shown;
}

/**
 * What the history list calls the step from `before` to `after`.
 *
 * One line per step, named for what changed, the way the boards show it
 * ("Exposure +0.45", "Crop", "Black & white"). Several sliders at once (Auto,
 * a reset) get a name of their own from the caller instead.
 */
export function describeChange(before: Recipe, after: Recipe): string {
  const sliders = SLIDERS.filter((spec) => before[spec.key] !== after[spec.key]);
  if (sliders.length === 1) {
    const spec = sliders[0];
    return `${spec.label} ${formatSliderValue(spec, after[spec.key])}`;
  }
  if (sliders.length > 1) return 'Several sliders';
  if (before.mono !== after.mono) return after.mono ? 'Black & white' : 'Colour';
  if (before.turns !== after.turns) return 'Turn';
  if (before.flipH !== after.flipH || before.flipV !== after.flipV) return 'Flip';
  if (before.angle !== after.angle) return `Straighten ${formatSliderValue({ step: 0.1 }, after.angle)}°`;
  if (before.aspect !== after.aspect) return `Aspect ${after.aspect === 'original' ? 'original' : after.aspect}`;
  if (!sameCrop(before.crop, after.crop)) return 'Crop';
  if (!sameCrs(before.crs, after.crs)) return describeCrsChange(before.crs, after.crs) ?? 'Several settings';
  if (!sameMasks(before.masks, after.masks)) return describeMaskChange(before.masks, after.masks);
  if (!sameSpots(before.spots, after.spots)) return describeSpotChange(before.spots, after.spots);
  return 'Edit';
}

