/**
 * Profiles: the look a photo starts from, before any slider (camera-profiles
 * plan, step 1).
 *
 * A RAW arrives colour-accurate but plain: LibRaw's matrices put the camera's
 * colours into linear sRGB, and nothing gives it the tone curve and colour a
 * camera's own JPEG has. A profile is that starting look, in two parts:
 *
 * - a tone curve on brightness, hue kept: a smooth S whose middle grey and
 *   sensor white land where a camera puts them, so midtones gain contrast and
 *   the stop above white rolls off instead of clipping;
 * - a hue, saturation and value table, as a DNG profile's HueSatMap: each
 *   colour (by hue, saturation and brightness) turned, made richer or paler,
 *   brighter or darker. Skin is kept steady, highlights lose a little colour
 *   on their way to white, as film and cameras do.
 *
 * Both are Virgo's own (Adobe's profiles are Adobe's). Stored as
 * `crs.CameraProfile` ("Virgo Standard") and `crs.LookAmount` (1 = as made,
 * 0–2). A RAW with no profile named gets Virgo Standard; a JPEG gets none,
 * since its camera already gave it a look, and a profile chosen for one is
 * applied gently, as a creative look. Edits made before profiles existed are
 * pinned to Virgo Plain when read (recipe.ts), so none of them changes.
 */
import type { CrsSettings } from './recipe';

export type LookId = 'plain' | 'standard' | 'portrait' | 'landscape' | 'vivid' | 'flat' | 'camera' | 'user';

export interface LookSpec {
  id: LookId;
  /** As stored in `crs.CameraProfile`. */
  name: string;
  /** As the panel shows it. */
  label: string;
  /** One line under the label. */
  description: string;
  /** Contrast: the curve's slope in stops around middle grey (1 is none). */
  contrast: number;
  /** Where a RAW's middle grey (0.18) lands, linear. */
  grey: number;
  /** The colour table's entry at a hue (degrees), saturation and value (0–1): [hue turn in degrees, saturation ×, value ×]. */
  colour: ((hue: number, saturation: number, value: number) => [number, number, number]) | null;
}

/** The colour table's size: hue, saturation, value. */
export const LOOK_TABLE = { hue: 36, saturation: 7, value: 5 } as const;

/** How near a hue (degrees) is to `centre`, 1 there, easing to 0 at `reach` either side. */
function near(hue: number, centre: number, reach: number): number {
  const d = Math.abs(((hue - centre + 540) % 360) - 180);
  if (d >= reach) return 0;
  const t = d / reach;
  return 0.5 + 0.5 * Math.cos(Math.PI * t);
}

/** Skin: oranges and warm reds, about 15°–45°. */
const skin = (hue: number) => near(hue, 28, 26);
/** Foliage, yellow-green to green. */
const foliage = (hue: number) => near(hue, 100, 45);
/** Sky and water. */
const sky = (hue: number) => near(hue, 215, 40);

/** Colour fades a little as it nears white, as on film and in a camera's JPEG. */
const highlightFade = (value: number, by: number) => 1 - by * Math.max(0, (value - 0.82) / 0.18);
/** The palest colours change least, so greys stay grey. */
const byChroma = (saturation: number) => Math.min(1, saturation / 0.25);

export const LOOKS: readonly LookSpec[] = [
  {
    id: 'standard',
    name: 'Virgo Standard',
    label: 'Standard',
    description: 'A camera’s own look: more depth, highlights that roll off.',
    contrast: 1.3,
    grey: 0.19,
    colour: (hue, saturation, value) => {
      const richer = 1.08 - 0.06 * skin(hue) + 0.04 * sky(hue);
      // Reds a touch toward orange, greens a touch toward yellow, as most cameras.
      const turn = 3 * near(hue, 355, 25) - 4 * near(hue, 120, 40);
      return [turn * byChroma(saturation), 1 + (richer - 1) * byChroma(saturation) + (highlightFade(value, 0.18) - 1), 1];
    },
  },
  {
    id: 'portrait',
    name: 'Virgo Portrait',
    label: 'Portrait',
    description: 'Softer contrast and even skin, for people.',
    contrast: 1.18,
    grey: 0.2,
    colour: (hue, saturation, value) => {
      // Skin hues gather toward 28°, so blotchy reds and yellows even out.
      const d = ((28 - hue + 540) % 360) - 180;
      const turn = 0.22 * d * skin(hue);
      const richer = 1.04 - 0.08 * skin(hue);
      return [turn * byChroma(saturation), richer + (highlightFade(value, 0.2) - 1), 1 + 0.03 * skin(hue)];
    },
  },
  {
    id: 'landscape',
    name: 'Virgo Landscape',
    label: 'Landscape',
    description: 'Deeper skies and richer greens.',
    contrast: 1.38,
    grey: 0.185,
    colour: (hue, saturation, value) => {
      const richer = 1.06 + 0.16 * foliage(hue) + 0.16 * sky(hue);
      const turn = -4 * foliage(hue) + 3 * sky(hue);
      // Blue skies a little darker, so clouds stand out.
      const darker = 1 - 0.07 * sky(hue) * byChroma(saturation);
      return [turn * byChroma(saturation), richer + (highlightFade(value, 0.15) - 1), darker];
    },
  },
  {
    id: 'vivid',
    name: 'Virgo Vivid',
    label: 'Vivid',
    description: 'Bold colour and punch.',
    contrast: 1.48,
    grey: 0.19,
    colour: (hue, saturation, value) => {
      const richer = 1.3 - 0.18 * skin(hue);
      return [0, 1 + (richer - 1) * byChroma(saturation) + (highlightFade(value, 0.12) - 1), 1];
    },
  },
  {
    id: 'flat',
    name: 'Virgo Flat',
    label: 'Flat',
    description: 'Low contrast and quiet colour, a start for grading.',
    contrast: 1,
    grey: 0.2,
    colour: (_hue, _saturation, value) => [0, 0.9 + (highlightFade(value, 0.1) - 1), 1],
  },
  {
    id: 'plain',
    name: 'Virgo Plain',
    label: 'Plain',
    description: 'As the sensor saw it: no curve, no colour of its own.',
    contrast: 1,
    grey: 0.18,
    colour: null,
  },
];

export const DEFAULT_RAW_LOOK = 'Virgo Standard';

/**
 * Camera Matching: the photo as its own camera draws it, fitted from the
 * camera's JPEGs (camera-match.ts). Not one of LOOKS: it has no curve or table
 * of its own, and is only offered for a RAW whose camera has a good fit. The
 * engine draws Standard in its place when there is none.
 */
export const CAMERA_LOOK: LookSpec = {
  id: 'camera',
  name: 'Virgo Camera Matching',
  label: 'Camera',
  description: 'As your camera draws it, learnt from your own photos.',
  contrast: 1,
  grey: 0.18,
  colour: null,
};

const BY_NAME = new Map([...LOOKS, CAMERA_LOOK].map((look) => [look.name.toLowerCase(), look]));

/**
 * Lightroom's and the camera makers' profile names, as the nearest look here.
 * A name not listed falls back to Standard.
 */
const FROM_OTHERS: [RegExp, LookId][] = [
  [/^embedded$/i, 'plain'],
  [/^(adobe|camera) (standard|color|colour)$/i, 'standard'],
  [/monochrome|b&w|black|mono/i, 'standard'],
  [/portrait|faithful|natural|skin/i, 'portrait'],
  [/landscape|forest|velvia|deep/i, 'landscape'],
  [/vivid|vibrant|saturated|punch/i, 'vivid'],
  [/neutral|flat|eterna|log|cine/i, 'flat'],
];

/** The look a stored name stands for (Virgo's own, Adobe's, a camera maker's); Standard for one not known. */
export function lookNamed(name: string): LookSpec {
  return nearestLook(name).look;
}

/** The nearest look to another app's profile name, and whether the name was recognised at all. */
export function nearestLook(name: string): { look: LookSpec; known: boolean } {
  const own = BY_NAME.get(name.trim().toLowerCase());
  if (own) return { look: own, known: true };
  for (const [pattern, id] of FROM_OTHERS) if (pattern.test(name)) return { look: lookById(id), known: true };
  return { look: lookById('standard'), known: false };
}

/** Just the profile settings of a recipe's `crs`: what Auto measures through. */
export function profileSettings(crs: CrsSettings): CrsSettings {
  const out: CrsSettings = {};
  for (const name of ['CameraProfile', 'LookName', 'LookAmount']) if (name in crs) out[name] = crs[name];
  return out;
}

export function lookById(id: LookId): LookSpec {
  return id === 'camera' ? CAMERA_LOOK : LOOKS.find((look) => look.id === id)!;
}

/** Whether a stored name is one of Virgo's own looks (not one read from another app). */
export function isVirgoLook(name: string): boolean {
  return BY_NAME.has(name.trim().toLowerCase());
}

/**
 * Whether another app's profile name means "the photo's own default", as
 * Lightroom's "Default Color" does. A preset naming one leaves the profile as
 * it is, as one naming Adobe Standard or Adobe Color does.
 */
export function isDefaultProfile(name: string): boolean {
  return /\bdefault\b/i.test(name) && !isVirgoLook(name);
}

/** What an imported preset says about the profile it names; nothing when it is one of Virgo's own looks. */
export function profileNote(name: string): string | null {
  const { look, known } = nearestLook(name);
  if (look.name === name) return null;
  return known
    ? `Its “${name}” profile is drawn with Virgo’s ${look.label}, the nearest look here.`
    : `Its “${name}” profile isn’t here, so Virgo’s ${look.label} is used. The colour may differ.`;
}

/** The profile a recipe names, if any; a default one (isDefaultProfile) names none. */
function namedProfile(crs: CrsSettings): string | null {
  const named = typeof crs.CameraProfile === 'string' && crs.CameraProfile ? crs.CameraProfile : typeof crs.LookName === 'string' && crs.LookName ? crs.LookName : null;
  return named && !isDefaultProfile(named) ? named : null;
}

/** The look a photo is drawn with: its own choice, else Standard for a RAW and none for anything else. */
export function lookFor(crs: CrsSettings, raw: boolean): LookSpec | null {
  const named = namedProfile(crs);
  const look = named ? lookNamed(named) : raw ? lookNamed(DEFAULT_RAW_LOOK) : null;
  return look && look.id !== 'plain' ? look : null;
}

/** The profile the panel shows as chosen. */
export function chosenLook(crs: CrsSettings, raw: boolean): LookSpec | null {
  const named = namedProfile(crs);
  if (named) return lookNamed(named);
  return raw ? lookNamed(DEFAULT_RAW_LOOK) : null;
}

/** How strongly the look is applied, 0–2 (1 as made). */
export function lookAmount(crs: CrsSettings): number {
  const value = crs.LookAmount;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 1;
}

export interface LookTone {
  /** Off when the curve is a straight line. */
  on: boolean;
  /** f(Y) = w·Yᵖ / (Yᵖ + g), on linear luminance. */
  p: number;
  g: number;
  w: number;
}

/**
 * The tone curve for a look: an S on linear luminance that puts middle grey
 * (0.18) at `grey` and the source's white at 1.
 *
 * `white` is where the source's white sits: 2 for a RAW drawn in full range
 * (its sensor white a stop above the screen's), 1 for anything clipped at
 * white. Not a RAW (`raw` false): the photo already has its camera's curve, so
 * the look keeps middle grey where it is and adds half its contrast.
 */
export function lookTone(look: LookSpec, raw: boolean, white: number): LookTone {
  if (look.id === 'plain') return { on: false, p: 1, g: 1, w: 1 };
  const p = raw ? look.contrast : 1 + (look.contrast - 1) * 0.5;
  const grey = raw ? look.grey : 0.18;
  const a = 0.18 ** p;
  const b = white ** p;
  const under = grey * b - a;
  // A straight line (no contrast, grey where it was) has nothing to draw.
  if (under <= 1e-6 || (Math.abs(p - 1) < 1e-6 && Math.abs(grey - 0.18) < 1e-6 && Math.abs(white - 1) < 1e-6)) {
    return { on: false, p: 1, g: 1, w: 1 };
  }
  const g = (a * b * (1 - grey)) / under;
  return { on: true, p, g, w: (b + g) / b };
}

/** The tone curve as a function, for tests and the panel's little graph. */
export function toneCurve(tone: LookTone): (y: number) => number {
  if (!tone.on) return (y) => y;
  return (y) => {
    if (y <= 0) return 0;
    const yp = y ** tone.p;
    return (tone.w * yp) / (yp + tone.g);
  };
}

/**
 * The look's colour table as RGBA floats, hue fastest, then saturation, then
 * value, for a 3D texture: hue turn in degrees, saturation ×, value ×.
 * Null when the look leaves colour alone.
 */
export function lookTable(look: LookSpec): Float32Array | null {
  if (!look.colour) return null;
  const { hue: H, saturation: S, value: V } = LOOK_TABLE;
  const out = new Float32Array(H * S * V * 4);
  let i = 0;
  for (let v = 0; v < V; v++) {
    for (let s = 0; s < S; s++) {
      for (let h = 0; h < H; h++) {
        const [turn, saturation, value] = look.colour((h * 360) / H, s / (S - 1), v / (V - 1));
        out[i++] = turn;
        out[i++] = Math.max(0, saturation);
        out[i++] = Math.max(0, value);
        out[i++] = 1;
      }
    }
  }
  return out;
}

/**
 * `crs` with `look` chosen: Amount back to as made, and nothing stored when
 * the look is the photo's default (Standard on a RAW, none on anything else),
 * so an unedited photo stays unedited.
 */
export function withLook(crs: CrsSettings, look: LookSpec, raw: boolean): CrsSettings {
  const out: CrsSettings = { ...crs };
  delete out.CameraProfile;
  delete out.LookName;
  delete out.LookAmount;
  const isDefault = raw ? look.name === DEFAULT_RAW_LOOK : look.id === 'plain';
  if (!isDefault) out.CameraProfile = look.name;
  return out;
}
