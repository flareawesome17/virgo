/**
 * Presets and copied edits: a chosen part of a recipe, put onto another photo.
 *
 * An edit is split into groups the way the paste dialog and a preset's
 * "What it changes" list show it (Light, White balance, Crop, Curve…). A
 * preset stores the groups it sets and their values; pasting copies chosen
 * groups from one photo's recipe to another's. The later panels' groups live
 * in the recipe's `crs` settings by their Camera Raw names (see crs.ts), and
 * travel with presets and pastes all the same.
 */

import { crsDrawn, crsStart, profileLabel } from './crs';
import { LENS_CHOICE_KEYS } from './lens';
import { isDefaultProfile, profileNote } from './looks';

/** A photo's own lens choice: never kept in a preset or pasted, so each photo uses its own lens. */
const OWN_LENS = new Set<string>(LENS_CHOICE_KEYS);
import { MASK_COLOUR_SPECS, fitMasks, type Mask, type MaskColour, type MaskColourKey } from './masks';
import type { Spot } from './spots';
import {
  DEFAULT_RECIPE,
  FULL_CROP,
  SLIDERS,
  normaliseRecipe,
  type CrsSettings,
  type CrsValue,
  type Recipe,
} from './recipe';

export const PRESET_VERSION = 1;

export type GroupKey =
  | 'light'
  | 'whiteBalance'
  | 'colour'
  | 'crop'
  | 'curve'
  | 'mixer'
  | 'grading'
  | 'effects'
  | 'detail'
  | 'optics'
  | 'geometry'
  | 'calibration'
  | 'profile'
  | 'masks'
  | 'spots';

type RecipeField = Exclude<keyof Recipe, 'v' | 'crs'>;

export interface GroupSpec {
  key: GroupKey;
  label: string;
  /** What the group covers, for a line under its name. */
  detail: string;
  /** Recipe fields it sets; empty for a group kept in `crs`. */
  fields: readonly RecipeField[];
  /** False while the editor keeps the group's settings without drawing them. */
  drawn: boolean;
}

export const GROUPS: readonly GroupSpec[] = [
  { key: 'light', label: 'Light', detail: 'exposure, brightness, contrast, highlights, shadows, whites, blacks', fields: ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'], drawn: true },
  { key: 'whiteBalance', label: 'White balance', detail: 'temp and tint', fields: ['temp', 'tint'], drawn: true },
  { key: 'colour', label: 'Colour', detail: 'vibrance, saturation, black & white', fields: ['vibrance', 'saturation', 'mono'], drawn: true },
  { key: 'curve', label: 'Curve', detail: 'point and parametric curves', fields: [], drawn: true },
  { key: 'mixer', label: 'Colour mixer', detail: 'hue, saturation and luminance per colour', fields: [], drawn: true },
  { key: 'grading', label: 'Colour grading', detail: 'shadows, midtones, highlights', fields: [], drawn: true },
  { key: 'effects', label: 'Effects', detail: 'texture, clarity, dehaze, vignette, grain', fields: [], drawn: true },
  { key: 'detail', label: 'Detail', detail: 'sharpening and noise reduction', fields: [], drawn: true },
  { key: 'optics', label: 'Optics', detail: 'lens corrections, fringes, distortion, lens vignetting', fields: [], drawn: true },
  { key: 'geometry', label: 'Geometry', detail: 'perspective and Upright', fields: [], drawn: true },
  { key: 'calibration', label: 'Calibration', detail: 'red, green, blue primaries', fields: [], drawn: true },
  { key: 'profile', label: 'Profile', detail: 'the look a photo starts from', fields: [], drawn: true },
  { key: 'masks', label: 'Masks', detail: 'brushes, gradients, colour and brightness ranges', fields: ['masks'], drawn: true },
  { key: 'spots', label: 'Remove spots', detail: 'heal and clone', fields: ['spots'], drawn: true },
  { key: 'crop', label: 'Crop', detail: 'crop, straighten, turn and flip', fields: ['crop', 'aspect', 'angle', 'turns', 'flipH', 'flipV'], drawn: true },
];

const GROUP_KEYS = new Set<GroupKey>(GROUPS.map((group) => group.key));

export function groupSpec(key: GroupKey): GroupSpec {
  return GROUPS.find((group) => group.key === key)!;
}

/** Which group a Camera Raw setting belongs to; null for one nobody draws. */
export function crsGroup(name: string): GroupKey | null {
  if (/^(ToneCurve|Parametric|CurveRefineSaturation$)/.test(name)) return 'curve';
  if (/^((Hue|Saturation|Luminance)Adjustment|GrayMixer)/.test(name)) return 'mixer';
  if (/^(ColorGrade|SplitToning)/.test(name)) return 'grading';
  if (/^(PostCropVignette|Grain|Texture$|Clarity(2012)?$|Dehaze$)/.test(name)) return 'effects';
  if (/^(Sharpness$|Sharpen|LuminanceSmoothing$|LuminanceNoiseReduction|ColorNoiseReduction)/.test(name)) return 'detail';
  if (/^(Lens(Manual|Profile)|Vignette(Amount|Midpoint)$|AutoLateralCA$|Defringe|ChromaticAberration)/.test(name)) return 'optics';
  if (/^(Perspective|Upright)/.test(name)) return 'geometry';
  if (/^(ShadowTint$|(Red|Green|Blue)(Hue|Saturation)$)/.test(name)) return 'calibration';
  if (/^(CameraProfile$|LookName$|LookAmount$)/.test(name)) return 'profile';
  return null;
}

/** Whether a group's settings live in the recipe's `crs`, by Camera Raw name. */
export function isCrsGroup(key: GroupKey): boolean {
  return groupSpec(key).fields.length === 0;
}

/** Where Amount starts a setting the photo leaves out: Camera Raw's own start. */
function startOf(name: string): number {
  return name === 'LookAmount' ? 1 : crsStart(name);
}

/** A preset's stored settings: the groups it sets, and their values. */
export interface PresetSettings {
  v: typeof PRESET_VERSION;
  groups: GroupKey[];
  /** Drawn groups' fields, as the recipe names them. */
  values: Partial<Pick<Recipe, RecipeField>>;
  /** Later groups' settings, by Camera Raw name. */
  crs: CrsSettings;
}

/** A preset ready to use: one of the person's, or one of Virgo's own. */
export interface Preset {
  id: string;
  name: string;
  group: string;
  settings: PresetSettings;
  /** Where an imported preset came from; see ImportSource in lightroom.ts. */
  source: PresetSource | null;
  /** Virgo's own: can't be renamed or deleted. */
  builtIn: boolean;
}

export interface PresetSource {
  file: string;
  kind: 'xmp' | 'lrtemplate';
  /** What could not be carried over, one sentence each. */
  notes: string[];
  importedAt: string;
}

/** A field's value, copied so the preset and the photo never share it. */
function copyValue(field: RecipeField, value: unknown): unknown {
  if (field === 'crop') return { ...(value as Recipe['crop']) };
  if (field === 'masks') return JSON.parse(JSON.stringify(value)) as Mask[];
  if (field === 'spots') return (value as Spot[]).map((spot) => ({ ...spot }));
  return value;
}

/** The parts of `recipe` in `groups`, as a preset keeps them. */
export function settingsFrom(recipe: Recipe, groups: Iterable<GroupKey>): PresetSettings {
  // In the panel's order, however they were picked.
  const picked = new Set(groups);
  const chosen = GROUPS.map((group) => group.key).filter((key) => picked.has(key));
  const values: Record<string, unknown> = {};
  const crs: CrsSettings = {};
  for (const key of chosen) {
    for (const field of groupSpec(key).fields) {
      const value = recipe[field];
      values[field] = copyValue(field, value);
    }
  }
  for (const [name, value] of Object.entries(recipe.crs)) {
    if (OWN_LENS.has(name)) continue;
    const group = crsGroup(name);
    if (group && chosen.includes(group)) crs[name] = Array.isArray(value) ? value.slice() : value;
  }
  return { v: PRESET_VERSION, groups: chosen, values: values as PresetSettings['values'], crs };
}

/**
 * Settings from the API or an import, made safe to apply: unknown groups and
 * fields dropped, every value clamped as a recipe's would be.
 */
export function readPresetSettings(value: unknown): PresetSettings {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const groups = Array.isArray(raw.groups)
    ? raw.groups.filter((key): key is GroupKey => typeof key === 'string' && GROUP_KEYS.has(key as GroupKey))
    : [];
  const given = raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? (raw.values as Record<string, unknown>) : {};
  // Clamping is the recipe's job: read the values as a whole recipe, then
  // keep only the fields the preset set, so a preset of Exposure alone does
  // not put Contrast back to zero.
  const settings = settingsFrom(normaliseRecipe({ ...given, crs: raw.crs }), groups);
  const values = settings.values as Record<string, unknown>;
  for (const field of Object.keys(values)) {
    const wholeCrop = groupSpec('crop').fields.includes(field as RecipeField) && 'crop' in given;
    if (!(field in given) && !wholeCrop) delete values[field];
  }
  // A preset imported before default profile names were understood keeps
  // "Default Color" as its profile. It names none, so the photo keeps its own,
  // as the same preset imported today does.
  let dropped = false;
  for (const name of ['CameraProfile', 'LookName']) {
    const profile = settings.crs[name];
    if (typeof profile === 'string' && isDefaultProfile(profile)) {
      delete settings.crs[name];
      dropped = true;
    }
  }
  if (dropped && !('CameraProfile' in settings.crs) && !('LookName' in settings.crs)) {
    delete settings.crs.LookAmount;
    settings.groups = settings.groups.filter((key) => key !== 'profile');
  }
  return settings;
}

/** The groups in which `recipe` differs from an untouched photo. */
export function changedGroups(recipe: Recipe): GroupKey[] {
  const changed = new Set<GroupKey>();
  for (const group of GROUPS) {
    for (const field of group.fields) {
      if (field === 'crop') {
        const crop = recipe.crop;
        if (crop.x !== FULL_CROP.x || crop.y !== FULL_CROP.y || crop.w !== FULL_CROP.w || crop.h !== FULL_CROP.h) changed.add(group.key);
      } else if (field === 'masks') {
        if (recipe.masks.length > 0) changed.add(group.key);
      } else if (field === 'spots') {
        if (recipe.spots.length > 0) changed.add(group.key);
      } else if (recipe[field] !== DEFAULT_RECIPE[field]) {
        changed.add(group.key);
      }
    }
  }
  for (const name of Object.keys(recipe.crs)) {
    const group = crsGroup(name);
    if (group) changed.add(group);
  }
  return GROUPS.map((group) => group.key).filter((key) => changed.has(key));
}

export interface ApplyChoices {
  /** 0 leaves the photo as it was, 1 is the preset as made, up to 2. */
  amount: number;
  keepCrop: boolean;
  keepWhiteBalance: boolean;
  keepExposure: boolean;
  /**
   * The photo's size, upright and before turns: radial masks from Lightroom
   * presets are fitted to it (masks.ts fitMasks). Taken as 3:2 when not given.
   */
  size?: { width: number; height: number } | null;
}

export const APPLY_DEFAULTS: ApplyChoices = { amount: 1, keepCrop: true, keepWhiteBalance: true, keepExposure: false };

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

/**
 * One setting part way from the photo's value to the preset's. Either side
 * may leave it out, meaning Camera Raw's start (a straight curve); undefined
 * means it ends at its start, and is left out.
 */
function mixCrs(name: string, from: CrsValue | undefined, to: CrsValue | undefined, amount: number): CrsValue | undefined {
  if (typeof to === 'number' || (to === undefined && typeof from === 'number')) {
    const start = typeof from === 'number' ? from : startOf(name);
    const end = typeof to === 'number' ? to : startOf(name);
    return lerp(start, end, amount);
  }
  if (/^ToneCurve/.test(name) && (Array.isArray(to) || Array.isArray(from))) {
    // A point curve: each point moves from where the photo has it (or the
    // straight line) toward its place. The photo's own curve gives way at half.
    const target = Array.isArray(to) ? to : [0, 0, 255, 255];
    const sameXs = Array.isArray(from) && from.length === target.length && from.every((n, i) => i % 2 === 1 || n === target[i]);
    if (!sameXs && Array.isArray(from) && amount < 0.5) return from;
    const start = sameXs ? (from as number[]) : null;
    return target.map((n, i) => (i % 2 === 0 ? n : lerp(start ? start[i] : target[i - 1], n, Math.min(1, amount))));
  }
  return amount >= 0.5 ? to : from;
}

function scaleMasks(masks: readonly Mask[], amount: number): Mask[] {
  return (JSON.parse(JSON.stringify(masks)) as Mask[]).map((mask) => {
    const adjust: Mask['adjust'] = {};
    for (const [key, value] of Object.entries(mask.adjust)) adjust[key as keyof Mask['adjust']] = (value ?? 0) * amount;
    if (!mask.colour) return { ...mask, adjust };
    // Saturation, luminance and Balance from nothing; Blending from its middle; hues stay where they are.
    const colour: MaskColour = {};
    for (const [key, value] of Object.entries(mask.colour) as [MaskColourKey, number][]) {
      const start = MASK_COLOUR_SPECS[key].start;
      colour[key] = /Hue$/.test(key) ? value : start + (value - start) * amount;
    }
    return { ...mask, adjust, colour };
  });
}

/**
 * `base` with a preset put on it, at `amount`, leaving alone what the
 * choices keep. Amount mixes each number between the photo's own value and
 * the preset's; switches and names change at half way.
 */
export function applyPreset(base: Recipe, settings: PresetSettings, choices: ApplyChoices = APPLY_DEFAULTS): Recipe {
  const amount = Math.max(0, Math.min(2, choices.amount));
  if (amount === 0) return base;
  const result: Recipe = { ...base, crop: { ...base.crop }, crs: { ...base.crs } };
  const values = settings.values as Record<string, unknown>;
  const writable = result as unknown as Record<string, unknown>;
  for (const key of settings.groups) {
    if (key === 'crop' && choices.keepCrop) continue;
    if (key === 'whiteBalance' && choices.keepWhiteBalance) continue;
    const group = groupSpec(key);
    if (key === 'crop') {
      if (amount >= 0.5) for (const field of group.fields) if (field in values) writable[field] = copyValue(field, values[field]);
      continue;
    }
    if (key === 'masks') {
      // The preset's masks take the place of the photo's; Amount sets how
      // strongly their sliders act.
      if ('masks' in values) result.masks = fitMasks(scaleMasks(values.masks as Mask[], amount), choices.size);
      continue;
    }
    if (key === 'spots') {
      // Spots are there or not: the preset's take the place of the photo's.
      if ('spots' in values && amount >= 0.5) result.spots = copyValue('spots', values.spots) as Spot[];
      continue;
    }
    for (const field of group.fields) {
      if (!(field in values)) continue;
      if (field === 'exposure' && choices.keepExposure) continue;
      const target = values[field];
      const from = base[field];
      if (typeof target === 'number' && typeof from === 'number') writable[field] = lerp(from, target, amount);
      else if (amount >= 0.5) writable[field] = target;
    }
    if (isCrsGroup(key)) {
      // The whole group moves toward the preset's: a setting the preset
      // leaves out heads back to its start, as Lightroom's preset would put it.
      const names = new Set([...Object.keys(base.crs), ...Object.keys(settings.crs)].filter((name) => crsGroup(name) === key && !OWN_LENS.has(name)));
      for (const name of names) {
        const mixed = mixCrs(name, base.crs[name], settings.crs[name], amount);
        if (mixed === undefined) delete result.crs[name];
        else result.crs[name] = mixed;
      }
    }
  }
  // Out-of-range mixes (an amount past 100%) settle where a recipe may go.
  return normaliseRecipe(result);
}

/** `target` with the chosen groups copied from `source`: "Paste". */
export function pasteGroups(target: Recipe, source: Recipe, groups: Iterable<GroupKey>): Recipe {
  const chosen = new Set(groups);
  const settings = settingsFrom(source, chosen);
  // A group the source never touched still pastes: it puts the target's back.
  const plain = settingsFrom(normaliseRecipe(null), chosen);
  return applyPreset(
    target,
    { ...settings, values: { ...plain.values, ...settings.values }, groups: [...chosen] },
    { amount: 1, keepCrop: false, keepWhiteBalance: false, keepExposure: false },
  );
}

export interface Change {
  group: GroupKey;
  label: string;
  /** "6 settings", "temp +12, tint -3". */
  detail: string;
  drawn: boolean;
}

/** What a preset changes, group by group, for its "What it changes" list. */
export function describeSettings(settings: PresetSettings): Change[] {
  return GROUPS.filter((group) => settings.groups.includes(group.key)).map((group) => {
    let count = 0;
    let drawn = group.drawn;
    if (!isCrsGroup(group.key)) {
      count = group.key === 'crop' ? 1 : group.fields.filter((field) => field in settings.values).length;
    } else {
      const names = Object.keys(settings.crs).filter((name) => crsGroup(name) === group.key);
      count = names.length;
      drawn &&= names.every(crsDrawn);
    }
    // A Camera Raw group the preset includes with nothing in it puts the photo's back to the start.
    let detail = count === 0 && isCrsGroup(group.key) ? 'back to the start' : `${count} setting${count === 1 ? '' : 's'}`;
    if (group.key === 'colour' && settings.values.mono) detail = `black & white${count > 1 ? `, ${count - 1} more` : ''}`;
    if (group.key === 'masks') {
      const masks = (settings.values.masks ?? []).length;
      detail = masks === 0 ? 'takes masks away' : `${masks} mask${masks === 1 ? '' : 's'}`;
    }
    if (group.key === 'spots') {
      const spots = (settings.values.spots ?? []).length;
      detail = spots === 0 ? 'takes spots away' : `${spots} spot${spots === 1 ? '' : 's'}`;
    }
    if (group.key === 'profile' && count > 0) detail = profileLabel(settings.crs.CameraProfile ?? settings.crs.LookName) ?? 'a profile';
    return { group: group.key, label: group.label, detail, drawn };
  });
}

/** The value a slider field takes in a preset, for the built-ins below. */
function values(fields: Partial<Record<(typeof SLIDERS)[number]['key'], number>> & { mono?: boolean }): PresetSettings['values'] {
  return fields;
}

function builtIn(id: string, name: string, group: string, groups: GroupKey[], fields: Parameters<typeof values>[0], crs: CrsSettings = {}): Preset {
  return {
    id: `virgo:${id}`,
    name,
    group,
    settings: { v: PRESET_VERSION, groups, values: values(fields), crs },
    source: null,
    builtIn: true,
  };
}

const BASICS = 'Virgo · Basics';
const MONO = 'Virgo · Black and white';
const FILM = 'Virgo · Film and mood';

/** Virgo's own presets. */
export const VIRGO_PRESETS: readonly Preset[] = [
  builtIn('bright-airy', 'Bright and airy', BASICS, ['light', 'colour'], { exposure: 0.35, contrast: -12, highlights: -35, shadows: 30, whites: 12, blacks: 8, vibrance: 12, saturation: -4 }),
  builtIn('warm-soft', 'Warm, soft', BASICS, ['light', 'whiteBalance', 'colour'], { contrast: -14, highlights: -20, shadows: 12, temp: 14, tint: 3, vibrance: 8 }),
  builtIn('cool-clean', 'Cool and clean', BASICS, ['light', 'whiteBalance', 'colour'], { contrast: 8, whites: 10, blacks: -4, temp: -12, tint: -2, vibrance: 6 }),
  builtIn('punchy', 'Punchy', BASICS, ['light', 'colour'], { contrast: 28, highlights: -15, shadows: 10, whites: 10, blacks: -14, vibrance: 22, saturation: 4 }),
  builtIn('rescue-sky', 'Bring back the sky', BASICS, ['light'], { highlights: -70, whites: -18, shadows: 18 }),
  builtIn('open-shadows', 'Open the shadows', BASICS, ['light'], { exposure: 0.15, shadows: 55, blacks: 12, contrast: -6 }),
  builtIn('mono-soft', 'Soft', MONO, ['light', 'colour'], { mono: true, contrast: -12, highlights: -20, shadows: 22 }),
  builtIn('mono-contrast', 'High contrast', MONO, ['light', 'colour'], { mono: true, contrast: 38, highlights: -10, whites: 18, blacks: -22 }),
  builtIn('mono-bright', 'Bright', MONO, ['light', 'colour'], { mono: true, exposure: 0.3, highlights: -28, shadows: 16, whites: 10 }),
  builtIn('faded-film', 'Faded film', FILM, ['light', 'curve', 'grading', 'effects'], { contrast: -8, highlights: -15 }, {
    ToneCurvePV2012: [0, 28, 64, 70, 128, 130, 192, 190, 255, 240],
    ColorGradeShadowHue: 200,
    ColorGradeShadowSat: 12,
    ColorGradeHighlightHue: 40,
    ColorGradeHighlightSat: 10,
    GrainAmount: 22,
  }),
  builtIn('golden-hour', 'Golden hour', FILM, ['whiteBalance', 'mixer', 'grading', 'effects'], { temp: 18, tint: 4 }, {
    LuminanceAdjustmentOrange: 8,
    SaturationAdjustmentBlue: -15,
    ColorGradeHighlightHue: 40,
    ColorGradeHighlightSat: 20,
    ColorGradeShadowHue: 25,
    ColorGradeShadowSat: 8,
    Clarity2012: -6,
    PostCropVignetteAmount: -12,
  }),
  builtIn('moody-green', 'Moody', FILM, ['light', 'colour', 'mixer', 'grading', 'effects'], { exposure: -0.2, contrast: 18, highlights: -30, shadows: -10, saturation: -15 }, {
    SaturationAdjustmentGreen: -40,
    LuminanceAdjustmentGreen: -20,
    ColorGradeShadowHue: 210,
    ColorGradeShadowSat: 18,
    ColorGradeShadowLum: -5,
    Dehaze: 8,
    Clarity2012: 10,
    PostCropVignetteAmount: -25,
  }),
  builtIn('crisp', 'Crisp detail', FILM, ['effects', 'detail'], {}, { Texture: 20, Clarity2012: 12, Sharpness: 50 }),
];

/** A preset from the API, ready to apply. */
export function presetFromApi(row: {
  id: string;
  name: string;
  group: string;
  settings: Record<string, unknown>;
  source: Record<string, unknown> | null;
}): Preset {
  return {
    id: row.id,
    name: row.name,
    group: row.group,
    settings: readPresetSettings(row.settings),
    source: readSource(row.source),
    builtIn: false,
  };
}

/** Said in place of the notes below: those presets were imported without their masks. */
export const REIMPORT_MASKS_NOTE = 'Its masks were left out: it was imported before Virgo could read Lightroom’s masks. Import it again to bring them.';

/** Notes older versions wrote on import, which no longer hold. */
const OLD_MASKS_NOTES = new Set([
  'Its masks are left out for now: masks come in a later update. Import it again then to bring them.',
  'Its masks are left out: Lightroom’s masks can’t be read here. Make them again in Masks.',
]);
const OLD_PROFILE_NOTE = /^Uses the “(.+)” profile, which can’t be read here\. The colour may differ a little\.$/;

/**
 * A preset's import notes as Virgo would write them today. They are kept from
 * the day it was imported, and two have changed since: Lightroom's masks are
 * read now (a preset imported before that has none, and can be imported
 * again), and profiles are drawn (or, for a default one, need no note).
 */
export function currentNotes(notes: readonly string[]): string[] {
  const out: string[] = [];
  for (const note of notes) {
    if (OLD_MASKS_NOTES.has(note)) {
      out.push(REIMPORT_MASKS_NOTE);
      continue;
    }
    const profile = OLD_PROFILE_NOTE.exec(note)?.[1];
    if (profile !== undefined) {
      const now = isDefaultProfile(profile) ? null : profileNote(profile);
      if (now) out.push(now);
      continue;
    }
    out.push(note);
  }
  return [...new Set(out)];
}

function readSource(value: Record<string, unknown> | null): PresetSource | null {
  if (!value) return null;
  const kind = value.kind === 'lrtemplate' ? 'lrtemplate' : 'xmp';
  return {
    file: typeof value.file === 'string' ? value.file : '',
    kind,
    notes: currentNotes(Array.isArray(value.notes) ? value.notes.filter((note): note is string => typeof note === 'string') : []),
    importedAt: typeof value.importedAt === 'string' ? value.importedAt : '',
  };
}
