/**
 * A local photo's edit in its .xmp sidecar, as Camera Raw settings, so
 * Lightroom, Camera Raw and Bridge open the photo with the basic edits made
 * here (L2a); and the other way, an edit made in Lightroom arriving here.
 *
 * Written: Light (Exposure2012 … Blacks2012), Vibrance, Saturation, black and
 * white, the crop when the photo is not turned or flipped, the later panels'
 * sliders that keep their Camera Raw names (curve sliders, mixer, grading,
 * detail, effects, lens correction amounts), the point curves (L2b), and lens
 * corrections on or off — on with Camera Raw's own choice of lens profile
 * (LensProfileSetup "LensDefaults"), since the lens Virgo chose is named in a
 * form of its own.
 *
 * Not written, because the other app would read them wrongly or not at all:
 * - white balance: Temp and Tint here are a shift from the photo's own, and
 *   Camera Raw wants an absolute Kelvin for a RAW;
 * - a profile (Virgo's looks are its own, and Lightroom draws its own default
 *   when none is named), the chosen lens: names in a form of Virgo's own;
 * - masks and Remove: theirs is a different model. (Lightroom's gradients,
 *   subject and sky masks are read back in, by lightroom-masks.ts.)
 * The catalog keeps the whole edit either way; the sidecar is for the others.
 *
 * Only names in this list are ever taken out of a sidecar, and only when
 * Virgo wrote develop settings there (`xmp_develop`), so Lightroom's own
 * settings in a sidecar Virgo never edited are left alone.
 */
import { CRS_SPECS, CURVE_KEYS } from '../photo-edit/crs';
import { applyPreset } from '../photo-edit/presets';
import { fromCameraRaw, parseXmp } from '../photo-edit/lightroom';
import { freshRecipe, normaliseRecipe, type Recipe } from '../photo-edit/recipe';
import type { DevelopValue } from './xmp';

const LIGHT: [keyof Recipe, string][] = [
  ['exposure', 'Exposure2012'],
  ['contrast', 'Contrast2012'],
  ['highlights', 'Highlights2012'],
  ['shadows', 'Shadows2012'],
  ['whites', 'Whites2012'],
  ['blacks', 'Blacks2012'],
];
const CROP = ['HasCrop', 'CropLeft', 'CropTop', 'CropRight', 'CropBottom', 'CropAngle'];
const HEAD = ['ProcessVersion', 'HasSettings'];
/** Lens settings carry Virgo's own lens names: only these two amounts and the switch travel. */
const LENS_KEPT = new Set(['LensProfileEnable', 'LensProfileDistortionScale', 'LensProfileVignettingScale']);

/** Every name this file may write, so a reset can take each one out again. */
export const DEVELOP_NAMES: readonly string[] = [
  ...HEAD,
  ...LIGHT.map(([, name]) => name),
  'Vibrance',
  'Saturation',
  'ConvertToGrayscale',
  ...CROP,
  ...CRS_SPECS.map((spec) => spec.name).filter((name) => !name.startsWith('LensProfile') || LENS_KEPT.has(name)),
  ...CURVE_KEYS,
  'ToneCurveName2012',
  'LensProfileSetup',
];

function signed(value: number, digits = 0): string {
  const text = value.toFixed(digits);
  return value > 0 ? `+${text}` : text;
}

function written(name: string): boolean {
  if (/^(CameraProfile|LookName|LookAmount)$/.test(name)) return false;
  return !name.startsWith('LensProfile') || LENS_KEPT.has(name);
}

/**
 * The `crs:` properties for this edit: every name in DEVELOP_NAMES, with its
 * value, or null to take it out. Null for no edit takes them all out.
 */
export function developProps(recipe: Recipe | null): Map<string, DevelopValue> {
  const out = new Map<string, DevelopValue>(DEVELOP_NAMES.map((name) => [name, null]));
  if (!recipe) return out;
  out.set('ProcessVersion', '11.0');
  out.set('HasSettings', 'True');
  for (const [field, name] of LIGHT) {
    const value = recipe[field] as number;
    out.set(name, field === 'exposure' ? signed(value, 2) : signed(Math.round(value)));
  }
  out.set('Vibrance', signed(Math.round(recipe.vibrance)));
  out.set('Saturation', signed(Math.round(recipe.saturation)));
  out.set('ConvertToGrayscale', recipe.mono ? 'True' : 'False');

  // Camera Raw's crop is on the photo as the camera stored it; here it is on
  // the turned picture. The same only when nothing is turned or flipped.
  const plain = recipe.turns === 0 && !recipe.flipH && !recipe.flipV;
  const { x, y, w, h } = recipe.crop;
  const cropped = x > 0 || y > 0 || w < 1 || h < 1 || recipe.angle !== 0;
  if (plain && cropped) {
    out.set('HasCrop', 'True');
    out.set('CropLeft', x.toFixed(6));
    out.set('CropTop', y.toFixed(6));
    out.set('CropRight', (x + w).toFixed(6));
    out.set('CropBottom', (y + h).toFixed(6));
    out.set('CropAngle', recipe.angle.toFixed(4));
  } else {
    out.set('HasCrop', 'False');
  }

  for (const [name, value] of Object.entries(recipe.crs)) {
    if (!written(name) || !/^[A-Za-z][A-Za-z0-9]*$/.test(name)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) out.set(name, String(value));
    else if (typeof value === 'boolean') out.set(name, value ? 'True' : 'False');
    // Names are Virgo's own; see the top of the file. Point curves below.
  }

  // Point curves, as Camera Raw lists them: "x, y" on 0–255.
  let curved = false;
  for (const key of CURVE_KEYS) {
    const points = recipe.crs[key];
    if (!Array.isArray(points) || points.length < 4 || points.length % 2) continue;
    const numbers = points.map(Number);
    if (!numbers.every((n) => Number.isFinite(n))) continue;
    const items: string[] = [];
    for (let i = 0; i < numbers.length; i += 2) items.push(`${Math.round(numbers[i])}, ${Math.round(numbers[i + 1])}`);
    out.set(key, items);
    curved = true;
  }
  if (curved) out.set('ToneCurveName2012', 'Custom');

  // On: Camera Raw finds the lens itself. LensProfileEnable is written above.
  const lens = recipe.crs.LensProfileEnable;
  if (lens === 1 || lens === true) out.set('LensProfileSetup', 'LensDefaults');
  return out;
}

/**
 * The edit a sidecar holds, read the way Lightroom presets are imported; null
 * when it has no develop settings (stars and a label only, say).
 */
export function recipeFromSidecar(text: string, size?: { width: number; height: number } | null): Recipe | null {
  if (!/crs:(HasSettings|Exposure2012|Contrast2012|ConvertToGrayscale|Vibrance)/.test(text)) return null;
  let imported;
  try {
    imported = fromCameraRaw(parseXmp(text), 'sidecar.xmp', 'xmp');
  } catch {
    return null;
  }
  if (!('settings' in imported)) return null;
  const recipe = applyPreset(freshRecipe(), imported.settings, {
    amount: 1,
    keepCrop: false,
    keepWhiteBalance: true,
    keepExposure: false,
    size,
  });
  return normaliseRecipe(recipe);
}
