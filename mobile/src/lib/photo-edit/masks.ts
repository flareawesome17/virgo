/**
 * Masks: local adjustments painted, dragged or picked onto part of a photo
 * (board 178).
 *
 * A mask is a list of parts (a brush, a lasso outline, a linear or radial
 * gradient, a colour or brightness range, or the subject, sky or background found on this
 * computer), each adding to the mask, taking away from it, or
 * keeping it only where the part is. The mask carries its own Light, Colour,
 * Effects and Detail sliders, added to the photo's own where the mask is,
 * its own colour: a tint and grading wheels (MaskColour), laid over the
 * photo's own grading where the mask is; and its own tone curve and colour
 * mixer (`crs`, by the photo's own Camera Raw names), after the photo's.
 *
 * Shapes are kept in the photograph's own coordinates (0–1 of the original,
 * y down, before turns and crops), the way Lightroom keeps them, so cropping
 * or turning the photo later leaves a mask on what it was drawn on.
 *
 * Pure data and arithmetic, so it can be checked in tests; masks-raster.ts
 * draws the shapes, the engine blends them.
 */
import { CURVE_KEYS, MIXER_COLOURS, describeCrsChange, isCurveKey, normaliseCrs } from './crs';
import { CURVE_SIZE, bakeCurves, curvesInUse } from './curve';
import { mixerFrom } from './develop';
import type { CrsSettings } from './recipe';

export const MAX_MASKS = 8;
export const MAX_PARTS = 8;
export const MAX_SAMPLES = 5;
const MAX_STROKES = 400;
/** Characters of one stroke's points: about 3,000 points. */
const MAX_POINTS_TEXT = 16_384;

export type PartMode = 'add' | 'subtract' | 'intersect';
export type PartKind = 'brush' | 'lasso' | 'linear' | 'radial' | 'colour' | 'brightness' | DetectedKind;
/**
 * Parts found in the photo by a model on this computer; background is the
 * subject turned around. People are found by their areas (hair, skin,
 * clothes); an object is whatever a model finds inside a box drawn round it.
 */
export type DetectedKind = 'subject' | 'sky' | 'background' | 'people' | 'object';
/** Parts made on the picture by hand: dragged, painted or picked; an object's box is dragged too. */
export type MadeKind = Exclude<PartKind, DetectedKind> | 'object';

/** One brush stroke. Points are packed; see packPoints. */
export interface Stroke {
  /** Radius, a fraction of the photograph's longer side. */
  size: number;
  /** 0 hard edge to 100 soft. */
  feather: number;
  /** How much one pass lays down, 1–100. */
  flow: number;
  /** Takes away from the brush instead of adding. */
  erase: boolean;
  /** The most the stroke lays down however often it passes, 1–99; left out at 100. */
  density?: number;
  /**
   * Auto Mask: each dab keeps to colours like the one under its middle, so
   * the stroke stops at an edge. Worked out from the photo's own pixels.
   */
  auto?: true;
  points: string;
}

interface PartBase {
  id: string;
  mode: PartMode;
}

/** Full at the start line, fading to nothing at the end line. */
export interface LinearPart extends PartBase {
  kind: 'linear';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** An ellipse, full inside and fading at its edge. Radii are fractions of the longer side. */
export interface RadialPart extends PartBase {
  kind: 'radial';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Radians, in the photograph's pixels; positive turns clockwise. */
  angle: number;
  feather: number;
  /**
   * The radii are fractions of the photo's width (rx) and height (ry), as
   * Lightroom keeps them, instead of its longer side. Only presets imported
   * from Lightroom have it; applying one fits it to the photo (fitMasks), so
   * a photo's own masks never do.
   */
  frame?: true;
}

export interface BrushPart extends PartBase {
  kind: 'brush';
  strokes: Stroke[];
}

/** An outline drawn by hand, filled; packed like a stroke's points and closed back to its start. */
export interface LassoPart extends PartBase {
  kind: 'lasso';
  points: string;
  /** How softly its edge fades, 0 sharp to 100 (LASSO_FEATHER of the longer side). */
  feather: number;
}

/** Colours picked from the photo; Refine widens or narrows what counts as the same. */
export interface ColourPart extends PartBase {
  kind: 'colour';
  /** The photograph's own colours, gamma-encoded RGB 0–1. */
  samples: [number, number, number][];
  refine: number;
}

/** A band of brightness, 0–100 of the photograph's own. */
export interface BrightnessPart extends PartBase {
  kind: 'brightness';
  lo: number;
  hi: number;
  /** How softly it fades past each end, 0–100. */
  smooth: number;
}

/**
 * The subject, sky or background, found again on each photo it is on: only
 * which one is kept, never its pixels, so a preset or a paste carries it to
 * other photos and it fits each.
 */
export interface WholePart extends PartBase {
  kind: 'subject' | 'sky' | 'background';
}

/** The areas of people the People part can keep to, as the model names them. */
export const PERSON_AREAS = ['hair', 'face-skin', 'body-skin', 'clothes', 'accessories'] as const;
export type PersonArea = (typeof PERSON_AREAS)[number];

export const PERSON_AREA_NAMES: Record<PersonArea, string> = {
  hair: 'Hair',
  'face-skin': 'Face skin',
  'body-skin': 'Body skin',
  clothes: 'Clothes',
  accessories: 'Accessories',
};

/**
 * Everyone in the photo, or only some of their areas. Like the subject, only
 * the choice is kept, so it fits each photo a preset or a paste carries it to.
 */
export interface PeoplePart extends PartBase {
  kind: 'people';
  /** Only these areas, in PERSON_AREAS order; left out for whole people. */
  areas?: PersonArea[];
}

/**
 * What a model finds inside a box drawn round it: the box is kept, in
 * fractions of the photograph, and the thing found in it again.
 */
export interface ObjectPart extends PartBase {
  kind: 'object';
  /** Left, top, right, bottom, fractions of the photograph. */
  box: [number, number, number, number];
}

export type DetectedPart = WholePart | PeoplePart | ObjectPart;

export type MaskPart = LinearPart | RadialPart | BrushPart | LassoPart | ColourPart | BrightnessPart | DetectedPart;

export type LocalKey =
  | 'exposure'
  | 'brightness'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'temp'
  | 'tint'
  | 'hue'
  | 'saturation'
  | 'texture'
  | 'clarity'
  | 'dehaze'
  | 'sharpness'
  | 'noise';

/** A mask's sliders; one left out is at 0. */
export type LocalAdjust = Partial<Record<LocalKey, number>>;

export interface Mask {
  id: string;
  name: string;
  parts: MaskPart[];
  invert: boolean;
  /** How strongly the sliders apply, 0–100. */
  amount: number;
  /** Hidden with the eye: kept, but not drawn. */
  off: boolean;
  adjust: LocalAdjust;
  /** Its tint and grading wheels; left out when none is set. */
  colour?: MaskColour;
  /** Its own tone curve and colour mixer, by the photo's names (MASK_CRS_NAMES); left out when none is set. */
  crs?: CrsSettings;
}

/** Where a mask's grading wheels act, as the photo's own wheels: Camera Raw's zone names. */
export const MASK_ZONES = ['Shadow', 'Midtone', 'Highlight', 'Global'] as const;
export type MaskZone = (typeof MASK_ZONES)[number];

/**
 * A mask's colour, by the names the photo's own grading uses
 * (`ColorGradeShadowHue` …), so the same wheels draw both: each wheel's
 * hue (0–359°), saturation (0–100) and luminance (−100–100), Blending and
 * Balance between them; and the Colour swatch, a tint over the whole mask
 * (`SwatchHue`, `SwatchSat`), as Lightroom's mask Color is. One left out
 * is at its start: 0, or 50 for Blending.
 */
export type MaskColourKey =
  | `ColorGrade${MaskZone}${'Hue' | 'Sat' | 'Lum'}`
  | 'ColorGradeBlending'
  | 'ColorGradeBalance'
  | 'SwatchHue'
  | 'SwatchSat';
export type MaskColour = Partial<Record<MaskColourKey, number>>;

/** Each colour setting's range and start. */
export const MASK_COLOUR_SPECS: Readonly<Record<MaskColourKey, { min: number; max: number; start: number }>> = (() => {
  const out = {} as Record<MaskColourKey, { min: number; max: number; start: number }>;
  for (const zone of MASK_ZONES) {
    out[`ColorGrade${zone}Hue`] = { min: 0, max: 359, start: 0 };
    out[`ColorGrade${zone}Sat`] = { min: 0, max: 100, start: 0 };
    out[`ColorGrade${zone}Lum`] = { min: -100, max: 100, start: 0 };
  }
  out.ColorGradeBlending = { min: 0, max: 100, start: 50 };
  out.ColorGradeBalance = { min: -100, max: 100, start: 0 };
  out.SwatchHue = { min: 0, max: 359, start: 0 };
  out.SwatchSat = { min: 0, max: 100, start: 0 };
  return out;
})();

/** A colour setting, or its start when it is left out. */
export function maskColourValue(colour: MaskColour | undefined, key: MaskColourKey): number {
  return colour?.[key] ?? MASK_COLOUR_SPECS[key].start;
}

/**
 * `colour` with `patch` laid on: a setting given undefined, or at its
 * start, is left out; undefined when nothing is left.
 */
export function patchMaskColour(colour: MaskColour | undefined, patch: Readonly<Record<string, unknown>>): MaskColour | undefined {
  const next: MaskColour = { ...colour };
  for (const [key, value] of Object.entries(patch)) {
    const spec = MASK_COLOUR_SPECS[key as MaskColourKey];
    if (!spec) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value === spec.start) delete next[key as MaskColourKey];
    else next[key as MaskColourKey] = Math.min(spec.max, Math.max(spec.min, value));
  }
  return Object.keys(next).length ? next : undefined;
}

/** A mask without its colour, for Reset and for leaving it out. */
export function withoutColour(mask: Mask): Mask {
  const rest = { ...mask };
  delete rest.colour;
  return rest;
}

/** The tone curve's region sliders, by Camera Raw's names. */
const PARAMETRIC_NAMES = [
  'ParametricShadows',
  'ParametricDarks',
  'ParametricLights',
  'ParametricHighlights',
  'ParametricShadowSplit',
  'ParametricMidtoneSplit',
  'ParametricHighlightSplit',
];

/**
 * The photo's settings a mask can have its own of: the tone curve (its
 * points, its red, green and blue, and its region sliders) and the colour
 * mixer's hue, saturation and luminance. By the photo's own names, so the
 * same panels draw both and the same code bakes the curve.
 */
export const MASK_CRS_NAMES: ReadonlySet<string> = new Set<string>([
  ...CURVE_KEYS,
  ...PARAMETRIC_NAMES,
  ...MIXER_COLOURS.flatMap((colour) => [`HueAdjustment${colour}`, `SaturationAdjustment${colour}`, `LuminanceAdjustment${colour}`]),
]);

/** A mask's curve and mixer from anywhere: only its own names, cleaned as the photo's are; undefined when nothing is set. */
export function maskCrsFrom(value: unknown): CrsSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const picked: CrsSettings = {};
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!MASK_CRS_NAMES.has(name)) continue;
    if (isCurveKey(name)) {
      if (Array.isArray(raw) && raw.length <= 128 && raw.every((n) => typeof n === 'number' && Number.isFinite(n))) picked[name] = raw.slice();
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      picked[name] = raw;
    }
  }
  const crs = normaliseCrs(picked);
  return Object.keys(crs).length ? crs : undefined;
}

/** `mask` with `patch` laid on its curve and mixer: a name given undefined, or its start, is left out. */
export function patchMaskCrs(mask: Mask, patch: Readonly<Record<string, unknown>>): Mask {
  const crs = maskCrsFrom({ ...mask.crs, ...patch });
  const rest = { ...mask };
  delete rest.crs;
  return crs ? { ...rest, crs } : rest;
}

/** A mask with every setting back at its start (sliders, colour, curve, mixer), its shapes kept. */
export function resetMaskSettings(mask: Mask): Mask {
  const rest = { ...mask, adjust: {} };
  delete rest.colour;
  delete rest.crs;
  return rest;
}

/** Whether a mask's own curve bends anything, and whether its mixer moves any colour. */
export function maskCrsUse(crs: CrsSettings | undefined): { curve: boolean; mixer: boolean } {
  if (!crs) return { curve: false, mixer: false };
  return { curve: curvesInUse(crs), mixer: mixerFrom(crs).inUse };
}

/** Rows each mask takes in the mask table: its curve's high bytes, its low bytes, its mixer. */
export const MASK_TABLE_ROWS = 3;
export const MASK_TABLE_WIDTH = CURVE_SIZE;
export const MASK_TABLE_HEIGHT = MAX_MASKS * MASK_TABLE_ROWS;
/** The texel of a mask's mixer row saying whether its curve (red) and mixer (green) are on. */
export const MASK_TABLE_FLAGS = 9;

/**
 * Every shown mask's own curve and mixer as one RGBA picture both engines
 * read, MASK_TABLE_WIDTH × MASK_TABLE_HEIGHT, a mask's rows at its slot in
 * maskUniforms; null when no mask has either.
 *
 * - Rows 3s and 3s+1: the curve baked as the photo's is (bakeCurves), each
 *   level as a high byte and a low byte, so 16 bits survive 8-bit pixels.
 * - Row 3s+2: texels 0–7 the mixer's colours (hue, saturation, luminance,
 *   each its slider + 100), texel 8 the first again for the wrap round to
 *   red, and texel MASK_TABLE_FLAGS whether the curve and mixer are on.
 */
export function maskTable(masks: readonly Mask[]): Uint8Array | null {
  const shown = masks.filter((mask) => !mask.off).slice(0, MAX_MASKS);
  const uses = shown.map((mask) => maskCrsUse(mask.crs));
  if (!uses.some((use) => use.curve || use.mixer)) return null;
  const table = new Uint8Array(MASK_TABLE_WIDTH * MASK_TABLE_HEIGHT * 4);
  for (let i = 3; i < table.length; i += 4) table[i] = 255;
  shown.forEach((mask, slot) => {
    const use = uses[slot];
    const at = (row: number, x: number) => ((slot * MASK_TABLE_ROWS + row) * MASK_TABLE_WIDTH + x) * 4;
    if (use.curve) {
      const baked = bakeCurves(mask.crs!);
      for (let i = 0; i < MASK_TABLE_WIDTH; i++) {
        for (let k = 0; k < 3; k++) {
          const scaled = clamp(baked[i * 4 + k], 0, 1) * 255;
          const hi = Math.floor(scaled);
          table[at(0, i) + k] = hi;
          table[at(1, i) + k] = Math.round((scaled - hi) * 255);
        }
      }
    }
    if (use.mixer) {
      const mixer = mixerFrom(mask.crs!);
      for (let c = 0; c <= 8; c++) {
        const j = c % 8;
        table.set([mixer.hue[j], mixer.saturation[j], mixer.luminance[j]].map((v) => Math.round(v * 100) + 100), at(2, c));
      }
    }
    table[at(2, MASK_TABLE_FLAGS)] = use.curve ? 255 : 0;
    table[at(2, MASK_TABLE_FLAGS) + 1] = use.mixer ? 255 : 0;
  });
  return table;
}

/** Whether a mask's colour changes anything: a wheel or the swatch with some saturation, or a wheel's luminance. */
export function colourInUse(colour: MaskColour | undefined): boolean {
  if (!colour) return false;
  if (maskColourValue(colour, 'SwatchSat') > 0) return true;
  return MASK_ZONES.some((zone) => maskColourValue(colour, `ColorGrade${zone}Sat`) > 0 || maskColourValue(colour, `ColorGrade${zone}Lum`) !== 0);
}

export interface LocalSpec {
  key: LocalKey;
  label: string;
  min: number;
  max: number;
  step: number;
  group: 'light' | 'colour' | 'effects' | 'detail';
  track?: string;
}

export const LOCAL_SLIDERS: readonly LocalSpec[] = [
  { key: 'exposure', label: 'Exposure', min: -4, max: 4, step: 0.05, group: 'light' },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1, group: 'light' },
  { key: 'temp', label: 'Temp', min: -100, max: 100, step: 1, group: 'colour', track: 'linear-gradient(90deg, #4D7DD8, #D8D3C4, #E0B24D)' },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, group: 'colour', track: 'linear-gradient(90deg, #5DB35D, #D8D3C4, #C85DC0)' },
  // Turns every colour in the mask round the wheel, up to half way (±180°) at ±100, as Lightroom's mask Hue.
  { key: 'hue', label: 'Hue', min: -100, max: 100, step: 1, group: 'colour', track: 'linear-gradient(90deg, #4A62E0, #3AB8C8, #5ABF4A, #E0C23A, #E0503A, #C44AE0, #4A62E0)' },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1, group: 'colour' },
  { key: 'texture', label: 'Texture', min: -100, max: 100, step: 1, group: 'effects' },
  { key: 'clarity', label: 'Clarity', min: -100, max: 100, step: 1, group: 'effects' },
  { key: 'dehaze', label: 'Dehaze', min: -100, max: 100, step: 1, group: 'effects' },
  { key: 'sharpness', label: 'Sharpness', min: -100, max: 100, step: 1, group: 'detail' },
  { key: 'noise', label: 'Noise', min: -100, max: 100, step: 1, group: 'detail' },
];

const LOCAL_KEYS = new Set<string>(LOCAL_SLIDERS.map((spec) => spec.key));

export const PART_NAMES: Record<PartKind, string> = {
  brush: 'Brush',
  lasso: 'Lasso',
  linear: 'Linear gradient',
  radial: 'Radial gradient',
  colour: 'Colour range',
  brightness: 'Brightness range',
  subject: 'Subject',
  sky: 'Sky',
  background: 'Background',
  people: 'People',
  object: 'Object',
};

export const BRUSH_DEFAULTS = { size: 0.04, feather: 60, flow: 60, density: 100 };
export const LASSO_DEFAULTS = { feather: 20 };

/** A lasso's edge at Feather 100: its blur's spread, a fraction of the photo's longer side. */
export const LASSO_FEATHER = 0.025;

/** Auto Mask: colours this close (RMS, 0–1) to a dab's middle are kept whole, this far gone. */
export const AUTO_NEAR = 0.045;
export const AUTO_FAR = 0.13;

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** How much of a brush dab is laid at `t` of its radius out: whole inside the feather, easing to nothing at the edge. */
export function dabFalloff(t: number, feather: number): number {
  if (t >= 1) return 0;
  const inner = Math.min(0.999, Math.max(0, 1 - feather / 100));
  return 1 - smooth(inner, 1, t);
}

/** Auto Mask's weight for a pixel against a dab's middle, both gamma-encoded RGB 0–255. */
export function autoWeight(r: number, g: number, b: number, r0: number, g0: number, b0: number): number {
  const d = Math.sqrt(((r - r0) ** 2 + (g - g0) ** 2 + (b - b0) ** 2) / 3) / 255;
  return 1 - smooth(AUTO_NEAR, AUTO_FAR, d);
}

/** A lasso's blur, in pixels of a layer `long` pixels on its longer side (Gaussian sigma). */
export function lassoSigma(feather: number, long: number): number {
  return (feather / 100) * LASSO_FEATHER * long;
}

/** Each dab's alpha for a stroke: `flow` across one width, as the dabs overlap. */
export function dabAlpha(stroke: Pick<Stroke, 'flow'>, single: boolean, r: number): number {
  const flow = stroke.flow / 100;
  const spacing = Math.max(0.5, r * 0.25);
  return single ? flow : 1 - (1 - flow) ** (1 / ((2 * r) / spacing));
}

/** Where a stroke's dabs go, in a layer's pixels: a quarter of the radius apart along its points. */
export function dabCentres(points: readonly number[], width: number, height: number, r: number): number[] {
  const spacing = Math.max(0.5, r * 0.25);
  const out: number[] = [];
  if (points.length < 2) return out;
  let px = points[0] * width;
  let py = points[1] * height;
  out.push(px, py);
  let carry = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    const x = points[i] * width;
    const y = points[i + 1] * height;
    const length = Math.hypot(x - px, y - py);
    let at = spacing - carry;
    while (at <= length) {
      const t = at / length;
      out.push(px + (x - px) * t, py + (y - py) * t);
      at += spacing;
    }
    carry = length - (at - spacing);
    px = x;
    py = y;
  }
  return out;
}

/** A lasso moved by `dx`, `dy` (fractions of the photo); points past the edge stop at it. */
export function movedLasso(part: LassoPart, dx: number, dy: number): LassoPart {
  const points = unpackPoints(part.points);
  for (let i = 0; i < points.length; i += 2) {
    points[i] += dx;
    points[i + 1] += dy;
  }
  return { ...part, points: packPoints(points) };
}

export function isGeometric(part: MaskPart): part is LinearPart | RadialPart | BrushPart | LassoPart {
  return part.kind === 'brush' || part.kind === 'lasso' || part.kind === 'linear' || part.kind === 'radial';
}

export function isDetected(part: MaskPart): part is DetectedPart {
  return isDetectedKind(part.kind);
}

export function isDetectedKind(kind: PartKind): kind is DetectedKind {
  return kind === 'subject' || kind === 'sky' || kind === 'background' || kind === 'people' || kind === 'object';
}

/** Drawn into the mask's layer (shapes and found parts), rather than worked out per pixel from its colour. */
export function isDrawn(part: MaskPart): part is LinearPart | RadialPart | BrushPart | LassoPart | DetectedPart {
  return isGeometric(part) || isDetected(part);
}

/** Parts a mask has one of at most: the ranges, and each found part but objects, which can be several. */
export function isSingle(kind: PartKind): boolean {
  return kind === 'colour' || kind === 'brightness' || (isDetectedKind(kind) && kind !== 'object');
}

/** The models that find parts: the background is the subject's. */
export type FinderModel = 'subject' | 'sky' | 'people' | 'object';

/** The model a found part needs. */
export function modelFor(kind: DetectedKind): FinderModel {
  return kind === 'sky' ? 'sky' : kind === 'people' ? 'people' : kind === 'object' ? 'object' : 'subject';
}

/** The smallest side of an object's box, a fraction of the photograph. */
export const MIN_OBJECT_BOX = 0.01;

/** A short name for an object box, the same on every computer and phone: "object-" and 8 hex digits. */
export function objectKey(box: readonly number[]): string {
  let hash = 0x811c9dc5;
  const text = box.map((v) => v.toFixed(4)).join(',');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `object-${hash.toString(16).padStart(8, '0')}`;
}

/**
 * The found pictures ("mattes") a found part is drawn from, by name: the
 * subject's for the subject and the background, one per area of people
 * ("person" for whole people), one per object box.
 */
export function matteKeys(part: DetectedPart): string[] {
  if (part.kind === 'people') return part.areas?.length ? [...part.areas] : ['person'];
  if (part.kind === 'object') return [objectKey(part.box)];
  return [part.kind === 'sky' ? 'sky' : 'subject'];
}

/** The model that makes a matte, from its name. */
export function modelOfMatte(key: string): FinderModel {
  if (key === 'subject' || key === 'sky') return key;
  return key.startsWith('object-') ? 'object' : 'people';
}

/** Mattes by name, in words and once each: "the subject and the people's hair". */
export function matteWords(keys: readonly string[]): string {
  const words = [
    ...new Set(
      keys.map((key) =>
        key === 'subject' || key === 'sky'
          ? `the ${key}`
          : key === 'person'
            ? 'the people'
            : key.startsWith('object-')
              ? 'an object'
              : `the people’s ${(PERSON_AREA_NAMES[key as PersonArea] ?? key).toLowerCase()}`,
      ),
    ),
  ];
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** Whole people, or which of their areas, in words: "Hair and face skin". */
export function describeAreas(areas: readonly PersonArea[] | undefined): string {
  if (!areas?.length) return 'Whole people';
  const names = areas.map((a, i) => (i ? PERSON_AREA_NAMES[a].toLowerCase() : PERSON_AREA_NAMES[a]));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Areas as kept: known ones, once each, in PERSON_AREAS order; undefined for all or none. */
export function areasFrom(value: unknown): PersonArea[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const kept = PERSON_AREAS.filter((area) => value.includes(area));
  return kept.length && kept.length < PERSON_AREAS.length ? kept : undefined;
}

/** A box as kept: inside the photo, its corners in order, at least MIN_OBJECT_BOX a side; null if it can't be. */
export function boxFrom(value: unknown): [number, number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const [a, b, c, d] = (value as number[]).map((v) => Math.min(1, Math.max(0, v)));
  const box = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)].map((v) => round(v)) as [number, number, number, number];
  if (box[2] - box[0] < MIN_OBJECT_BOX || box[3] - box[1] < MIN_OBJECT_BOX) return null;
  return box;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}

// ---------------------------------------------------------------- points

/** Brush points as text: x and y in 0–65535, two bytes each, base64. */
export function packPoints(points: readonly number[]): string {
  const bytes = new Uint8Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    const q = Math.round(Math.min(1, Math.max(0, points[i])) * 65535);
    bytes[i * 2] = q >> 8;
    bytes[i * 2 + 1] = q & 255;
  }
  let text = '';
  for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(text);
}

export function unpackPoints(packed: string): number[] {
  let text: string;
  try {
    text = atob(packed);
  } catch {
    return [];
  }
  const count = Math.floor(text.length / 4) * 2;
  const points = new Array<number>(count);
  for (let i = 0; i < count; i++) points[i] = ((text.charCodeAt(i * 2) << 8) | text.charCodeAt(i * 2 + 1)) / 65535;
  return points;
}

// ---------------------------------------------------------------- reading

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const unit = (v: unknown, fallback: number) => clamp(num(v, fallback), -1, 2);
const round = (v: number, places = 4) => Number(v.toFixed(places));

function idFrom(value: unknown): string {
  return typeof value === 'string' && /^[a-z0-9]{1,16}$/i.test(value) ? value : newId();
}

function modeFrom(value: unknown, kind: PartKind): PartMode {
  if (value === 'subtract') return 'subtract';
  if (value === 'intersect' && (kind === 'colour' || kind === 'brightness')) return 'intersect';
  return 'add';
}

function partFrom(value: unknown): MaskPart | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  const base = { id: idFrom(raw.id), mode: modeFrom(raw.mode, kind as PartKind) };
  switch (kind) {
    case 'linear': {
      const part: LinearPart = { ...base, kind, x0: round(unit(raw.x0, 0.5)), y0: round(unit(raw.y0, 0.3)), x1: round(unit(raw.x1, 0.5)), y1: round(unit(raw.y1, 0.7)) };
      if (Math.hypot(part.x1 - part.x0, part.y1 - part.y0) < 1e-4) part.y1 = round(part.y0 + 0.01);
      return part;
    }
    case 'radial':
      return {
        ...base,
        kind,
        cx: round(unit(raw.cx, 0.5)),
        cy: round(unit(raw.cy, 0.5)),
        rx: round(clamp(num(raw.rx, 0.2), 0.002, 2)),
        ry: round(clamp(num(raw.ry, 0.2), 0.002, 2)),
        angle: round(clamp(num(raw.angle, 0), -Math.PI, Math.PI)),
        feather: Math.round(clamp(num(raw.feather, 50), 0, 100)),
        ...(raw.frame === true ? { frame: true as const } : {}),
      };
    case 'brush': {
      const strokes: Stroke[] = [];
      for (const s of Array.isArray(raw.strokes) ? raw.strokes.slice(0, MAX_STROKES) : []) {
        if (!s || typeof s !== 'object') continue;
        const stroke = s as Record<string, unknown>;
        if (typeof stroke.points !== 'string' || !stroke.points || stroke.points.length > MAX_POINTS_TEXT) continue;
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(stroke.points)) continue;
        const density = Math.round(clamp(num(stroke.density, BRUSH_DEFAULTS.density), 1, 100));
        strokes.push({
          size: round(clamp(num(stroke.size, BRUSH_DEFAULTS.size), 0.001, 0.5)),
          feather: Math.round(clamp(num(stroke.feather, BRUSH_DEFAULTS.feather), 0, 100)),
          flow: Math.round(clamp(num(stroke.flow, BRUSH_DEFAULTS.flow), 1, 100)),
          erase: stroke.erase === true,
          ...(density < 100 ? { density } : {}),
          ...(stroke.auto === true ? { auto: true as const } : {}),
          points: stroke.points,
        });
      }
      return { ...base, kind, strokes };
    }
    case 'lasso': {
      const points = raw.points;
      if (typeof points !== 'string' || points.length > MAX_POINTS_TEXT || !/^[A-Za-z0-9+/]*={0,2}$/.test(points)) return null;
      // An outline needs three corners to hold anything.
      if (unpackPoints(points).length < 6) return null;
      return { ...base, kind, points, feather: Math.round(clamp(num(raw.feather, LASSO_DEFAULTS.feather), 0, 100)) };
    }
    case 'colour': {
      const samples: [number, number, number][] = [];
      for (const s of Array.isArray(raw.samples) ? raw.samples.slice(0, MAX_SAMPLES) : []) {
        if (Array.isArray(s) && s.length === 3 && s.every((n) => typeof n === 'number' && Number.isFinite(n))) {
          samples.push(s.map((n: number) => round(clamp(n, 0, 1), 3)) as [number, number, number]);
        }
      }
      if (!samples.length) return null;
      return { ...base, kind, samples, refine: Math.round(clamp(num(raw.refine, 50), 0, 100)) };
    }
    case 'brightness': {
      const lo = Math.round(clamp(num(raw.lo, 0), 0, 100));
      const hi = Math.round(clamp(num(raw.hi, 100), 0, 100));
      return { ...base, kind, lo: Math.min(lo, hi), hi: Math.max(lo, hi), smooth: Math.round(clamp(num(raw.smooth, 30), 0, 100)) };
    }
    case 'subject':
    case 'sky':
    case 'background':
      return { ...base, kind };
    case 'people': {
      const areas = areasFrom(raw.areas);
      return { ...base, kind, ...(areas ? { areas } : {}) };
    }
    case 'object': {
      const box = boxFrom(raw.box);
      return box ? { ...base, kind, box } : null;
    }
    default:
      return null;
  }
}

function adjustFrom(value: unknown): LocalAdjust {
  const adjust: LocalAdjust = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return adjust;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!LOCAL_KEYS.has(key)) continue;
    const spec = LOCAL_SLIDERS.find((s) => s.key === key)!;
    const v = clamp(num(raw, 0), spec.min, spec.max);
    if (v !== 0) adjust[key as LocalKey] = spec.step < 1 ? round(v, 2) : Math.round(v);
  }
  return adjust;
}

function colourFrom(value: unknown): MaskColour | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const colour: MaskColour = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const spec = MASK_COLOUR_SPECS[key as MaskColourKey];
    if (!spec || typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const v = Math.round(clamp(raw, spec.min, spec.max));
    if (v !== spec.start) colour[key as MaskColourKey] = v;
  }
  return Object.keys(colour).length ? colour : undefined;
}

/** Masks from anywhere: capped, clamped, and the unreadable dropped. */
export function normaliseMasks(value: unknown): Mask[] {
  if (!Array.isArray(value)) return [];
  const masks: Mask[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (masks.length >= MAX_MASKS) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    // One colour range and one brightness range a mask: a second of either
    // is the first one widened, which Refine and the range handles already do.
    // A second subject, sky or background would be the same pixels again.
    const singles = new Set<PartKind>();
    const parts = (Array.isArray(raw.parts) ? raw.parts.slice(0, MAX_PARTS) : [])
      .map(partFrom)
      .filter((p): p is MaskPart => {
        if (!p) return false;
        if (!isSingle(p.kind)) return true;
        if (singles.has(p.kind)) return false;
        singles.add(p.kind);
        return true;
      });
    if (!parts.length) continue;
    let id = idFrom(raw.id);
    while (ids.has(id)) id = newId();
    ids.add(id);
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : `Mask ${masks.length + 1}`;
    const colour = colourFrom(raw.colour);
    const crs = maskCrsFrom(raw.crs);
    masks.push({
      id,
      name,
      parts,
      invert: raw.invert === true,
      amount: Math.round(clamp(num(raw.amount, 100), 0, 100)),
      off: raw.off === true,
      adjust: adjustFrom(raw.adjust),
      ...(colour ? { colour } : {}),
      ...(crs ? { crs } : {}),
    });
  }
  return masks;
}

/**
 * `masks` on a photo `size` across (upright, before turns): each radial
 * kept per side of the frame, Lightroom's way, gets radii of the longer
 * side, so an ellipse drawn on a landscape photo keeps its place and shape
 * on a portrait one. A photo of unknown size is taken as 3:2 across.
 */
export function fitMasks(masks: readonly Mask[], size?: { width: number; height: number } | null): Mask[] {
  if (!masks.some((mask) => mask.parts.some((part) => part.kind === 'radial' && part.frame))) return [...masks];
  const width = size && size.width > 0 ? size.width : 3;
  const height = size && size.height > 0 ? size.height : 2;
  const long = Math.max(width, height);
  return masks.map((mask) => ({
    ...mask,
    parts: mask.parts.map((part) => {
      if (part.kind !== 'radial' || !part.frame) return part;
      const fitted: RadialPart = {
        ...part,
        rx: round(clamp((part.rx * width) / long, 0.002, 2)),
        ry: round(clamp((part.ry * height) / long, 0.002, 2)),
      };
      delete fitted.frame;
      return fitted;
    }),
  }));
}

export function sameMasks(a: readonly Mask[], b: readonly Mask[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** A mask's name from what it was made with: "Linear gradient 2". */
export function maskName(masks: readonly Mask[], kind: PartKind): string {
  const stem = PART_NAMES[kind];
  const taken = new Set(masks.map((m) => m.name));
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n++) if (!taken.has(`${stem} ${n}`)) return `${stem} ${n}`;
}

// ---------------------------------------------------------------- shader numbers

export const MASK_MODE = { none: 0, add: 1, intersect: 2, subtract: 3 } as const;

export interface MaskUniforms {
  count: number;
  /** Which recipe mask each slot draws. */
  slots: number[];
  /** amount 0–1, invert, has an adding part, Hue's turn in radians */
  info: Float32Array;
  /** exposure (stops), contrast, highlights, shadows (÷100) */
  light: Float32Array;
  /** whites, blacks, temp, tint (÷100) */
  light2: Float32Array;
  /** brightness (÷100), and three free for later */
  tone: Float32Array;
  /** saturation, texture, clarity, dehaze (÷100) */
  look: Float32Array;
  /** sharpness, noise (÷100), drawn adds, drawn subtracts */
  detail: Float32Array;
  /** lo, hi, falloff (0–1), mode */
  brightness: Float32Array;
  /** mode, radius, sample count, the grading's shape (packGradeShape; −1 when the mask has no colour) */
  colour: Float32Array;
  /** MAX_MASKS × MAX_SAMPLES colours */
  samples: Float32Array;
  /**
   * The grading wheels, three vec4 a mask (maskGrade): shadows, midtones,
   * highlights and overall, each as two of its colour push and a luminance
   * factor. The swatch is folded into overall.
   */
  grade0: Float32Array;
  grade1: Float32Array;
  grade2: Float32Array;
  /** Whether any shown mask has colour: the shader skips the wheels when none has. */
  gradeOn: boolean;
}

/** How hard a wheel and the swatch push at full saturation, and a wheel's luminance at ±100; as the photo's own wheels (engine.ts). */
export const GRADE_PUSH = 0.22;
export const SWATCH_PUSH = 0.3;
export const GRADE_LUM = 0.35;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** The shader's hueColour: a fully saturated colour for a hue in degrees. */
export function hueRgb(degrees: number): [number, number, number] {
  const h = ((((degrees % 360) + 360) % 360) / 360) * 6;
  const channel = (offset: number) => clamp(Math.abs(((h + offset) % 6) - 3) - 1, 0, 1);
  return [channel(0), channel(4), channel(2)];
}

/**
 * A wheel's push: its hue's colour less that colour's brightness, at
 * `strength`. The push has no brightness of its own, so its blue is
 * whatever makes that so, and only red and green are sent (the shader
 * rebuilds blue: pushBlue).
 */
export function gradePush(hueDegrees: number, strength: number): [number, number] {
  const c = hueRgb(hueDegrees);
  const l = LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
  return [(c[0] - l) * strength, (c[1] - l) * strength];
}

/** The push's blue, as the shader rebuilds it from red and green. */
export function pushBlue(r: number, g: number): number {
  return -(LUMA[0] * r + LUMA[1] * g) / LUMA[2];
}

/** Blending (0–100) and Balance (−100–100) in one number: whole hundredths of Blending, Balance in the fraction. */
export function packGradeShape(blending: number, balance: number): number {
  return Math.round(clamp(blending, 0, 100)) + ((clamp(balance, -100, 100) / 100 + 1) / 2) * 0.98;
}

export function unpackGradeShape(packed: number): { blending: number; balance: number } {
  const whole = Math.floor(packed);
  return { blending: whole, balance: Math.round((((packed - whole) / 0.98) * 2 - 1) * 100) };
}

/** A mask's twelve grading numbers: per zone (shadows, midtones, highlights, overall) its push's red and green and its luminance factor. */
export function maskGrade(colour: MaskColour | undefined): number[] {
  const out: number[] = [];
  for (const zone of MASK_ZONES) {
    const sat = maskColourValue(colour, `ColorGrade${zone}Sat`) / 100;
    let [r, g] = gradePush(maskColourValue(colour, `ColorGrade${zone}Hue`), sat * GRADE_PUSH);
    if (zone === 'Global') {
      const [sr, sg] = gradePush(maskColourValue(colour, 'SwatchHue'), (maskColourValue(colour, 'SwatchSat') / 100) * SWATCH_PUSH);
      r += sr;
      g += sg;
    }
    out.push(r, g, (maskColourValue(colour, `ColorGrade${zone}Lum`) / 100) * GRADE_LUM);
  }
  return out;
}

/** A mask's numbers for the shader. Masks hidden with the eye are left out. */
export function maskUniforms(masks: readonly Mask[]): MaskUniforms {
  const out: MaskUniforms = {
    count: 0,
    slots: [],
    info: new Float32Array(MAX_MASKS * 4),
    light: new Float32Array(MAX_MASKS * 4),
    light2: new Float32Array(MAX_MASKS * 4),
    tone: new Float32Array(MAX_MASKS * 4),
    look: new Float32Array(MAX_MASKS * 4),
    detail: new Float32Array(MAX_MASKS * 4),
    brightness: new Float32Array(MAX_MASKS * 4),
    colour: new Float32Array(MAX_MASKS * 4),
    samples: new Float32Array(MAX_MASKS * MAX_SAMPLES * 3),
    grade0: new Float32Array(MAX_MASKS * 4),
    grade1: new Float32Array(MAX_MASKS * 4),
    grade2: new Float32Array(MAX_MASKS * 4),
    gradeOn: false,
  };
  masks.forEach((mask, index) => {
    if (mask.off || out.count >= MAX_MASKS) return;
    const i = out.count++;
    out.slots.push(index);
    const a = (key: LocalKey) => mask.adjust[key] ?? 0;
    const adds = mask.parts.some((p) => p.mode === 'add');
    out.info.set([mask.amount / 100, mask.invert ? 1 : 0, adds ? 1 : 0, (a('hue') / 100) * Math.PI], i * 4);
    out.light.set([a('exposure'), a('contrast') / 100, a('highlights') / 100, a('shadows') / 100], i * 4);
    out.light2.set([a('whites') / 100, a('blacks') / 100, a('temp') / 100, a('tint') / 100], i * 4);
    out.tone.set([a('brightness') / 100, 0, 0, 0], i * 4);
    out.look.set([a('saturation') / 100, a('texture') / 100, a('clarity') / 100, a('dehaze') / 100], i * 4);
    const geoAdd = mask.parts.some((p) => isDrawn(p) && p.mode === 'add');
    const geoSub = mask.parts.some((p) => isDrawn(p) && p.mode === 'subtract');
    out.detail.set([a('sharpness') / 100, a('noise') / 100, geoAdd ? 1 : 0, geoSub ? 1 : 0], i * 4);
    const brightness = mask.parts.find((p): p is BrightnessPart => p.kind === 'brightness');
    if (brightness) {
      out.brightness.set([brightness.lo / 100, brightness.hi / 100, 0.01 + (brightness.smooth / 100) * 0.3, MASK_MODE[brightness.mode]], i * 4);
    }
    const colour = mask.parts.find((p): p is ColourPart => p.kind === 'colour');
    if (colour) {
      out.colour.set([MASK_MODE[colour.mode], 0.03 + (colour.refine / 100) * 0.27, colour.samples.length], i * 4);
      colour.samples.forEach((s, j) => out.samples.set(s, (i * MAX_SAMPLES + j) * 3));
    }
    const graded = colourInUse(mask.colour);
    out.colour[i * 4 + 3] = graded ? packGradeShape(maskColourValue(mask.colour, 'ColorGradeBlending'), maskColourValue(mask.colour, 'ColorGradeBalance')) : -1;
    if (graded) {
      const g = maskGrade(mask.colour);
      out.grade0.set(g.slice(0, 4), i * 4);
      out.grade1.set(g.slice(4, 8), i * 4);
      out.grade2.set(g.slice(8, 12), i * 4);
      out.gradeOn = true;
    }
  });
  return out;
}

/**
 * The same sum the shader makes for one pixel: how much of `mask` covers it,
 * given what its shapes and found parts cover (`adds`, `subtracts`, 0–1) and how much each
 * range takes it. For tests, and the reason the shader is shaped as it is.
 */
export function coverage(
  mask: Pick<Mask, 'invert' | 'amount' | 'parts'>,
  shapes: { adds: number; subtracts: number },
  ranges: { colour?: number; brightness?: number } = {},
): number {
  const rangeAdds: number[] = [];
  let m = 1;
  for (const part of mask.parts) {
    if (part.kind !== 'colour' && part.kind !== 'brightness') continue;
    const r = (part.kind === 'colour' ? ranges.colour : ranges.brightness) ?? 0;
    if (part.mode === 'add') rangeAdds.push(r);
    else if (part.mode === 'intersect') m *= r;
    else m *= 1 - r;
  }
  const adds = mask.parts.some((p) => p.mode === 'add');
  const geoAdd = mask.parts.some((p) => isDrawn(p) && p.mode === 'add') ? shapes.adds : 0;
  const base = adds ? Math.max(geoAdd, ...rangeAdds) : 1;
  m *= base * (1 - shapes.subtracts);
  if (mask.invert) m = 1 - m;
  return m * (mask.amount / 100);
}

const luma = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Brightness, red against green, yellow against blue: what "the same colour" is measured in. */
function opponent(c: readonly number[]): [number, number, number] {
  return [luma(c) * 0.5, c[0] - c[1], (c[0] + c[1]) * 0.5 - c[2]];
}

/** How much a brightness range takes a pixel of the photograph's own colour (gamma-encoded RGB). */
export function brightnessRange(part: Pick<BrightnessPart, 'lo' | 'hi' | 'smooth'>, rgb: readonly number[]): number {
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const y = luma(rgb);
  const f = 0.01 + (part.smooth / 100) * 0.3;
  return smoothstep(part.lo / 100 - f, part.lo / 100, y) * (1 - smoothstep(part.hi / 100, part.hi / 100 + f, y));
}

/** How much a colour range takes a pixel: by its nearest sample. */
export function colourRange(part: Pick<ColourPart, 'samples' | 'refine'>, rgb: readonly number[]): number {
  const radius = 0.03 + (part.refine / 100) * 0.27;
  const here = opponent(rgb);
  let best = 0;
  for (const sample of part.samples) {
    const there = opponent(sample);
    const d = Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2]);
    const t = clamp((d - radius * 0.4) / (radius * 0.6), 0, 1);
    best = Math.max(best, 1 - t * t * (3 - 2 * t));
  }
  return best;
}

// ---------------------------------------------------------------- history

function formatLocal(spec: LocalSpec, value: number): string {
  const digits = spec.step < 0.1 ? 2 : 0;
  const shown = value.toFixed(digits);
  if (Number(shown) === 0) return (0).toFixed(digits);
  return value > 0 ? `+${shown}` : shown;
}

/** What the history list calls a change to the masks. */
export function describeMaskChange(before: readonly Mask[], after: readonly Mask[]): string {
  if (after.length > before.length) {
    const added = after.find((m) => !before.some((b) => b.id === m.id));
    return added ? `New mask: ${added.name}` : 'New mask';
  }
  if (after.length < before.length) {
    const gone = before.find((m) => !after.some((a) => a.id === m.id));
    return gone ? `Delete mask: ${gone.name}` : 'Delete mask';
  }
  for (let i = 0; i < after.length; i++) {
    const a = before[i];
    const b = after[i];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    if (a.id !== b.id) return 'Masks';
    if (a.name !== b.name) return `Rename mask: ${b.name}`;
    if (a.off !== b.off) return `${b.off ? 'Hide' : 'Show'} ${b.name}`;
    if (a.invert !== b.invert) return `Invert ${b.name}`;
    if (a.amount !== b.amount) return `${b.name} amount ${b.amount}`;
    const changed = LOCAL_SLIDERS.filter((spec) => (a.adjust[spec.key] ?? 0) !== (b.adjust[spec.key] ?? 0));
    if (changed.length === 1) return `${b.name}: ${changed[0].label} ${formatLocal(changed[0], b.adjust[changed[0].key] ?? 0)}`;
    if (changed.length > 1) return `${b.name}: sliders`;
    if (JSON.stringify(a.colour ?? {}) !== JSON.stringify(b.colour ?? {})) {
      const swatch = (c?: MaskColour) => `${c?.SwatchHue ?? 0} ${c?.SwatchSat ?? 0}`;
      return `${b.name}: ${swatch(a.colour) !== swatch(b.colour) ? 'colour' : 'colour grading'}`;
    }
    if (JSON.stringify(a.crs ?? {}) !== JSON.stringify(b.crs ?? {})) {
      const moved = [...MASK_CRS_NAMES].filter((name) => JSON.stringify(a.crs?.[name]) !== JSON.stringify(b.crs?.[name]));
      const said = describeCrsChange(a.crs ?? {}, b.crs ?? {});
      // A region slider is named as the curve's, so it reads apart from the mask's own Shadows and Highlights.
      if (said && moved.length === 1 && /^Parametric/.test(moved[0])) return `${b.name}: curve ${said.charAt(0).toLowerCase()}${said.slice(1)}`;
      if (said) return `${b.name}: ${said}`;
      return `${b.name}: ${moved.some((name) => !/Adjustment/.test(name)) ? 'curve' : 'colour mixer'}`;
    }
    if (b.parts.length > a.parts.length) {
      const part = b.parts[b.parts.length - 1];
      return `${b.name}: ${part.mode === 'subtract' ? 'take away' : part.mode === 'intersect' ? 'only where' : 'add'} ${PART_NAMES[part.kind].toLowerCase()}`;
    }
    if (b.parts.length < a.parts.length) return `${b.name}: remove a part`;
    const part = b.parts.find((p, j) => JSON.stringify(p) !== JSON.stringify(a.parts[j]));
    if (part?.kind === 'brush') return `${b.name}: brush`;
    if (part?.kind === 'people') return `${b.name}: ${describeAreas(part.areas).toLowerCase()}`;
    return `${b.name}: ${part ? PART_NAMES[part.kind].toLowerCase() : 'shape'}`;
  }
  return 'Masks';
}
