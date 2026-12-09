/**
 * Lens corrections from a lens profile (Phase 7).
 *
 * Every lens bends straight lines a little (distortion), darkens the corners
 * (vignetting) and puts red and blue a hair apart toward the edges (lateral
 * colour). The Lensfun project measured these for about 1,500 lenses; the
 * editor carries their measurements as public/lensfun/lenses.json (built by
 * scripts/lensfun-table.mjs) and undoes them here, the way Lensfun itself
 * does, with the same models:
 *
 *   distortion  ptlens  r_d = r·(a r³ + b r² + c r + 1 − a − b − c)
 *               poly3   r_d = r·(1 − k1 + k1 r²)
 *               poly5   r_d = r·(1 + k1 r² + k2 r⁴)
 *               r = 1 at half the short side of the sensor it was measured on.
 *   colour      linear  r_ch = k·r;  poly3  r_ch = r·(v + c r + b r²)
 *   vignetting  pa      seen = true · (1 + k1 r² + k2 r⁴ + k3 r⁶),
 *               r = 1 at that sensor's corner.
 *
 * Between measured focal lengths the terms are interpolated as Lensfun does
 * (a Hermite spline over the four nearest, each term times its focal length),
 * and vignetting by inverse distance weighting over focal length and
 * aperture. Focus distance is taken as far: photos rarely record it.
 *
 * Which lens: the photo's own details (camera maker and model, lens name,
 * focal length, aperture), or a lens the person chose for a photo that does
 * not say. Phones correct their own lenses, so a photo from a phone finds no
 * profile and is left as it is.
 *
 * The recipe keeps Camera Raw's names: LensProfileEnable, the two amounts
 * (LensProfileDistortionScale, LensProfileVignettingScale, 0–200 with 100 as
 * measured), and for a chosen lens LensProfileSetup "Custom" with
 * LensProfileName and, for a zoom that did not say, LensProfileFocalLength.
 */
import type { CrsSettings } from './recipe';

// ---------------------------------------------------------------- the table

/** [maker, model, mount, crop factor, model as shown?] */
export type CameraRow = [string, string, string, number, string?];
/** [focal, 1 ptlens | 3 poly3 | 5 poly5, ...terms, real focal?] */
export type DistortionRow = number[];
/** [focal, 1 linear (kr, kb) | 3 poly3 (vr, vb, cr, cb, br, bb)] */
export type TcaRow = number[];
/** [focal, aperture, k1, k2, k3] */
export type VignettingRow = [number, number, number, number, number];
/** [maker, model, mounts, crop factor, aspect, distortion, tca, vignetting] */
export type LensRow = [string, string, string[], number, number, DistortionRow[], TcaRow[], VignettingRow[]];

export interface LensTable {
  about: string;
  source: string;
  version: number;
  mounts: Record<string, string[]>;
  cameras: CameraRow[];
  lenses: LensRow[];
}

/** What a photo says about how it was taken; every part may be missing. */
export interface CameraDetails {
  make?: string;
  model?: string;
  lens?: string;
  lensMake?: string;
  /** Millimetres, as set on the lens. */
  focal?: number;
  /** The same in 35 mm terms, which gives the sensor's size. */
  focal35?: number;
  aperture?: number;
}

/** Whether a table read from the network is one this code can use. */
export function isLensTable(value: unknown): value is LensTable {
  const t = value as LensTable | null;
  return !!t && t.version === 1 && Array.isArray(t.cameras) && Array.isArray(t.lenses) && typeof t.mounts === 'object';
}

/** How a lens is kept in a recipe and in the person's choices. */
export function lensKey(lens: LensRow): string {
  return `${lens[0]}|${lens[1]}`;
}

export function lensByKey(table: LensTable, key: string, crop: number | null = null): LensRow | null {
  const bar = key.indexOf('|');
  if (bar < 0) return null;
  const maker = key.slice(0, bar);
  const model = key.slice(bar + 1);
  const rows = table.lenses.filter((lens) => lens[0] === maker && lens[1] === model);
  if (rows.length <= 1 || !crop) return rows[0] ?? null;
  // Some lenses were measured twice, on a full frame and on a smaller
  // sensor. As Lensfun does, a measurement serves a sensor no smaller than
  // the one it was made on (see calibrationAt); of those, the nearest.
  const fitting = rows.filter((lens) => crop / lens[3] >= 0.96).sort((a, b) => b[3] - a[3]);
  return fitting[0] ?? rows[0];
}

/** The maker's first word, lower case: "Nikon Corporation" and "NIKON" are both "nikon". */
function brand(maker: string): string {
  const first = maker.trim().toLowerCase().split(/[\s,.]+/)[0] ?? '';
  return first === 'om' ? 'olympus' : first;
}

/** A lens as people say it: "Sony FE 85mm F1.8", "Canon EF 50mm f/1.8 STM". */
export function lensName(lens: LensRow): string {
  const maker = lens[0].trim();
  const model = lens[1].trim();
  return model.toLowerCase().startsWith(brand(maker)) ? model : `${maker.split(/\s+/)[0]} ${model}`;
}

export function cameraName(camera: CameraRow): string {
  const maker = camera[0].split(/[\s,]+/)[0];
  const model = camera[4] ?? camera[1];
  const proper = maker.charAt(0).toUpperCase() + maker.slice(1).toLowerCase();
  return model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${proper} ${model}`;
}

/** A camera from the photo's maker and model. */
export function findCamera(table: LensTable, make: string | undefined, model: string | undefined): CameraRow | null {
  if (!make || !model) return null;
  const want = brand(make);
  const name = model.trim().toLowerCase();
  const sameMaker = table.cameras.filter((camera) => brand(camera[0]) === want);
  return (
    sameMaker.find((camera) => camera[1].toLowerCase() === name) ??
    // Some cameras write the maker into the model ("Canon EOS R5").
    sameMaker.find((camera) => `${want} ${camera[1].toLowerCase()}` === name || camera[1].toLowerCase() === `${want} ${name}`) ??
    null
  );
}

/** The mounts a lens may have to fit this camera, its own first. */
function mountsFor(table: LensTable, camera: CameraRow): Set<string> {
  return new Set([camera[2], ...(table.mounts[camera[2]] ?? [])]);
}

/** Whether a lens fits the camera on its own mount, or with an adapter. */
export function lensFits(table: LensTable, camera: CameraRow, lens: LensRow, { adapted = true } = {}): boolean {
  if (!adapted) return lens[2].includes(camera[2]);
  const mounts = mountsFor(table, camera);
  return lens[2].some((mount) => mounts.has(mount));
}

/** Lens names cut into words that compare: "EF24-70mm f/2.8L" → ef 24 70 mm f 2.8 l. */
export function lensWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/f\s*\/\s*/g, 'f ')
    .split(/[^a-z0-9.]+/)
    .flatMap((word) => word.split(/(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/))
    .map((word) => word.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
    .map((word) => (/^[0-9.]+$/.test(word) && Number.isFinite(Number(word)) ? String(Number(word)) : word));
}

const isNumber = (word: string) => /^[0-9.]+$/.test(word);

/**
 * How well a lens's name matches what the photo says, 0 to 1; 0 when a number
 * in the lens's name (a focal length, an aperture) is not in the photo's.
 */
export function lensMatch(lens: LensRow, said: string): number {
  const makerWords = new Set(lensWords(lens[0]));
  const ours = lensWords(lens[1]).filter((word) => !makerWords.has(word));
  const theirs = new Set(lensWords(said));
  if (ours.length === 0 || theirs.size === 0) return 0;
  if (ours.some((word) => isNumber(word) && !theirs.has(word))) return 0;
  const found = ours.filter((word) => theirs.has(word)).length;
  const back = [...theirs].filter((word) => ours.includes(word) || makerWords.has(word)).length;
  return 0.75 * (found / ours.length) + 0.25 * (back / theirs.size);
}

/** The lens's shortest and longest focal lengths, from its name or its measurements. */
export function focalRange(lens: LensRow): [number, number] {
  const range = lens[1].match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*mm/i);
  if (range) return [Number(range[1]), Number(range[2])];
  const single = lens[1].match(/(\d+(?:\.\d+)?)\s*mm/i);
  if (single) return [Number(single[1]), Number(single[1])];
  const focals = [...lens[5], ...lens[6], ...lens[7]].map((row) => row[0]);
  return focals.length ? [Math.min(...focals), Math.max(...focals)] : [0, 0];
}

export function isZoom(lens: LensRow): boolean {
  const [min, max] = focalRange(lens);
  return max > min;
}

const ENOUGH = 0.7;

/**
 * The lens the photo was taken with, or null when it says nothing a lens can
 * be found from. A compact camera with its own lens (one lens on its mount)
 * is found from the camera alone.
 */
export function findLens(table: LensTable, details: CameraDetails, camera: CameraRow | null): LensRow | null {
  const said = [details.lensMake, details.lens].filter(Boolean).join(' ').trim();
  const candidates = camera ? table.lenses.filter((lens) => lensFits(table, camera, lens)) : table.lenses;
  if (said) {
    let best: LensRow | null = null;
    let bestScore = ENOUGH;
    for (const lens of candidates) {
      let score = lensMatch(lens, said);
      if (score === 0) continue;
      // On the camera's own mount beats an adapter; the sensor it was measured on, a near one.
      if (camera && lens[2].includes(camera[2])) score += 0.02;
      if (camera && Math.abs(lens[3] - camera[3]) < 0.05) score += 0.01;
      if (details.focal) {
        const [min, max] = focalRange(lens);
        if (min && (details.focal < min - 0.5 || details.focal > max + 0.5)) continue;
      }
      if (score > bestScore) {
        best = lens;
        bestScore = score;
      }
    }
    if (best) return best;
  }
  if (camera) {
    const own = table.lenses.filter((lens) => lens[2].includes(camera[2]));
    const sharing = table.cameras.filter((other) => other[2] === camera[2]).length;
    if (own.length === 1 && sharing <= 3) return own[0];
  }
  return null;
}

/** Lenses for a picker, by how well they fit a search: on the camera's mount first. */
export function searchLenses(table: LensTable, camera: CameraRow | null, query: string, limit = 60): LensRow[] {
  const words = lensWords(query);
  const scored: [LensRow, number][] = [];
  for (const lens of table.lenses) {
    const name = lensWords(`${lens[0]} ${lens[1]}`);
    if (words.length && !words.every((word) => name.some((have) => have.startsWith(word)))) continue;
    let score = 0;
    if (camera) {
      if (lens[2].includes(camera[2])) score += 2;
      else if (lensFits(table, camera, lens)) score += 1;
    }
    scored.push([lens, score]);
  }
  scored.sort((p, q) => q[1] - p[1] || lensName(p[0]).localeCompare(lensName(q[0])));
  // A lens measured twice is one lens to choose; lensByKey finds the measurement that suits.
  const seen = new Set<string>();
  const once = scored.filter(([lens]) => {
    const key = lensKey(lens);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return once.slice(0, limit).map(([lens]) => lens);
}

// ---------------------------------------------------------------- the profile at one setting

export type DistortionModel = 'ptlens' | 'poly3' | 'poly5';

export interface LensCalibration {
  /** r_d = r · (c0 + c1 r + c2 r² + c3 r³ + c4 r⁴), r in units of half the short side. */
  distortion: [number, number, number, number, number] | null;
  /** r_ch = r · (v + c r + b r²) for red and blue, the same units. */
  tca: { red: [number, number, number]; blue: [number, number, number] } | null;
  /** seen = true · (1 + k1 r² + k2 r⁴ + k3 r⁶), r = 1 at the corner. */
  vignetting: [number, number, number] | null;
  /** The sensor the lens was measured on. */
  crop: number;
  aspect: number;
}

/** Lensfun's Hermite step; FLT_MAX in Lensfun is null here. */
function hermite(y1: number | null, y2: number, y3: number, y4: number | null, t: number): number {
  const tg2 = y1 === null ? y3 - y2 : (y3 - y1) * 0.5;
  const tg3 = y4 === null ? y3 - y2 : (y4 - y2) * 0.5;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y2 + (t3 - 2 * t2 + t) * tg2 + (-2 * t3 + 3 * t2) * y3 + (t3 - t2) * tg3;
}

/**
 * Rows of one model interpolated to `focal`, as Lensfun does: an exact focal
 * wins; past either end the nearest is used; between, a spline through the
 * two nearest on each side. `scaled(i)` says whether term i is carried times
 * its focal length (the terms that fall off as 1/f).
 */
function interpolate(rows: number[][], focal: number, terms: number, scaled: (i: number) => boolean): number[] | null {
  if (rows.length === 0) return null;
  const model = rows[0][1];
  const same = rows.filter((row) => row[1] === model);
  const exact = same.find((row) => row[0] === focal);
  if (exact) return exact.slice(2, 2 + terms);
  const below = same.filter((row) => row[0] < focal).sort((p, q) => q[0] - p[0]);
  const above = same.filter((row) => row[0] > focal).sort((p, q) => p[0] - q[0]);
  if (!below.length) return above[0].slice(2, 2 + terms);
  if (!above.length) return below[0].slice(2, 2 + terms);
  const [b1, b0 = null] = below;
  const [a1, a2 = null] = above;
  const t = (focal - b1[0]) / (a1[0] - b1[0]);
  return Array.from({ length: terms }, (_, i) => {
    const f = (row: number[]) => (scaled(i) ? row[0] : 1);
    const v = (row: number[] | null) => (row ? row[2 + i] * f(row) : null);
    return hermite(v(b0), v(b1)!, v(a1)!, v(a2), t) / (scaled(i) ? focal : 1);
  });
}

function distortionAt(lens: LensRow, focal: number): LensCalibration['distortion'] {
  const rows = lens[5];
  if (!rows.length) return null;
  const model = rows[0][1];
  const count = model === 1 ? 3 : model === 3 ? 1 : 2;
  const terms = interpolate(rows, focal, count, () => true);
  if (!terms) return null;
  if (model === 1) {
    const [a, b, c] = terms;
    return [1 - a - b - c, c, b, a, 0];
  }
  if (model === 3) return [1 - terms[0], 0, terms[0], 0, 0];
  return [1, 0, terms[0], 0, terms[1]];
}

function tcaAt(lens: LensRow, focal: number): LensCalibration['tca'] {
  const rows = lens[6];
  if (!rows.length) return null;
  const model = rows[0][1];
  if (model === 1) {
    const terms = interpolate(rows, focal, 2, () => false);
    if (!terms) return null;
    return { red: [terms[0], 0, 0], blue: [terms[1], 0, 0] };
  }
  const terms = interpolate(rows, focal, 6, (i) => i >= 2);
  if (!terms) return null;
  const [vr, vb, cr, cb, br, bb] = terms;
  return { red: [vr, cr, br], blue: [vb, cb, bb] };
}

function vignettingAt(lens: LensRow, focal: number, aperture: number): LensCalibration['vignetting'] {
  const rows = lens[7];
  if (!rows.length) return null;
  const focals = rows.map((row) => row[0]);
  const min = Math.min(...focals);
  const span = Math.max(...focals) - min;
  const norm = (f: number) => (span > 0 ? (f - min) / span : f - min);
  let weights = 0;
  const sum = [0, 0, 0];
  let nearest = Infinity;
  for (const row of rows) {
    const distance = Math.hypot(norm(row[0]) - norm(focal), 4 / row[1] - 4 / aperture);
    if (distance < 0.0001) return [row[2], row[3], row[4]];
    nearest = Math.min(nearest, distance);
    const weight = 1 / distance ** 3.5;
    for (let i = 0; i < 3; i++) sum[i] += weight * row[2 + i];
    weights += weight;
  }
  // Lensfun gives up past this distance rather than guess.
  if (nearest > 1 || weights === 0) return null;
  return [sum[0] / weights, sum[1] / weights, sum[2] / weights];
}

/** The widest aperture the lens was measured at, for a photo that does not say. */
function widest(lens: LensRow): number {
  const apertures = lens[7].map((row) => row[1]);
  return apertures.length ? Math.min(...apertures) : 4;
}

/**
 * The profile at one focal length and aperture, or null when there is
 * nothing to correct. `imageCrop` is the photo's sensor; a lens measured on a
 * smaller sensor cannot correct a bigger one (Lensfun's own rule).
 */
export function calibrationAt(lens: LensRow, focal: number, aperture: number | undefined, imageCrop: number): LensCalibration | null {
  if (imageCrop / lens[3] < 0.96) return null;
  const calibration: LensCalibration = {
    distortion: distortionAt(lens, focal),
    tca: tcaAt(lens, focal),
    vignetting: vignettingAt(lens, focal, aperture ?? widest(lens)),
    crop: lens[3],
    aspect: lens[4],
  };
  if (!calibration.distortion && !calibration.tca && !calibration.vignetting) return null;
  return calibration;
}

// ---------------------------------------------------------------- which lens, for a photo

/** What the person chose for a camera whose photos do not name a lens. */
export interface LensChoice {
  camera: string;
  lens: string;
  focal: number | null;
}

/** How a camera is named in the person's choices. */
export function cameraKey(details: CameraDetails): string | null {
  if (!details.make || !details.model) return null;
  return `${brand(details.make)}|${details.model.trim().toLowerCase()}`;
}

export interface LensProfile {
  lens: LensRow;
  camera: CameraRow | null;
  /** Where the lens came from: the photo, this photo's own choice, or the choice for its camera. */
  from: 'photo' | 'chosen' | 'camera';
  focal: number;
  aperture: number | undefined;
  /** The photo's sensor, as a crop factor. */
  crop: number;
  calibration: LensCalibration;
}

/** Why a photo has no profile, for the panel to say. */
export type NoProfile = 'no-details' | 'phone' | 'unknown-lens' | 'no-data';

export type LensLookup = { profile: LensProfile } | { profile: null; why: NoProfile; camera: CameraRow | null };

const PHONE_MAKERS = new Set(['apple', 'google', 'samsung', 'xiaomi', 'huawei', 'oneplus', 'oppo', 'vivo', 'realme', 'motorola', 'honor', 'nothing', 'infinix', 'tecno']);

/** A phone corrects its own lens, so its photos are left as they are. */
export function isPhone(details: CameraDetails): boolean {
  const maker = details.make ? brand(details.make) : '';
  if (maker === 'samsung' && details.model && !/^(SM-|Galaxy)/i.test(details.model)) return false;
  return PHONE_MAKERS.has(maker) || /iphone|ipad|pixel/i.test(details.model ?? '');
}

/** The photo's sensor: from the camera table, else from its 35 mm focal length. */
function sensorCrop(camera: CameraRow | null, details: CameraDetails, lens: LensRow): number {
  if (camera) return camera[3];
  if (details.focal && details.focal35 && details.focal35 > details.focal) return details.focal35 / details.focal;
  return lens[3];
}

/**
 * The profile for a photo: the lens it was chosen to use (this photo's own
 * choice, then the choice for its camera), else the lens it names.
 */
export function lookupLens(table: LensTable, details: CameraDetails, crs: CrsSettings, choices: readonly LensChoice[]): LensLookup {
  const camera = findCamera(table, details.make, details.model);
  const cameraCrop = camera ? camera[3] : details.focal && details.focal35 && details.focal35 > details.focal ? details.focal35 / details.focal : null;
  let lens: LensRow | null = null;
  let from: LensProfile['from'] = 'photo';
  let chosenFocal: number | null = null;

  if (crs.LensProfileSetup === 'Custom' && typeof crs.LensProfileName === 'string') {
    lens = lensByKey(table, crs.LensProfileName, cameraCrop);
    from = 'chosen';
    chosenFocal = typeof crs.LensProfileFocalLength === 'number' ? crs.LensProfileFocalLength : null;
  }
  if (!lens) {
    if (isPhone(details)) return { profile: null, why: 'phone', camera };
    lens = findLens(table, details, camera);
    from = 'photo';
  }
  if (!lens) {
    const key = cameraKey(details);
    const choice = key ? choices.find((c) => c.camera === key) : undefined;
    if (choice) {
      lens = lensByKey(table, choice.lens, cameraCrop);
      from = 'camera';
      chosenFocal = choice.focal;
    }
  }
  if (!lens) {
    // A camera alone says nothing about the lens: that is a photo without lens details.
    return { profile: null, why: details.lens || details.lensMake ? 'unknown-lens' : 'no-details', camera };
  }

  const [min, max] = focalRange(lens);
  const focal = details.focal && details.focal > 0 ? details.focal : chosenFocal ?? (min || max || lens[5][0]?.[0] || 50);
  const crop = sensorCrop(camera, details, lens);
  const calibration = calibrationAt(lens, Math.min(Math.max(focal, min || focal), max || focal), details.aperture, crop);
  if (!calibration) return { profile: null, why: 'no-data', camera };
  return { profile: { lens, camera, from, focal, aperture: details.aperture, crop, calibration } };
}

// ---------------------------------------------------------------- what the drawing uses

/**
 * A profile as the shader draws it, in the editor's centred units (the
 * frame's centre at 0, half its long side 1). Distortion and colour are
 * looked up from a finished point ρ: first scaled by `fill`, then
 * ρ_d = ρ·P(g ρ), then for red and blue ρ_ch = ρ_d·Q(g ρ_d). Vignetting is
 * undone at the source point: × V(gv ρ_d)^(−amount).
 */
export interface LensWarp {
  /** Scales the picture so its corners stay filled once straightened. */
  fill: number;
  /** Centred units to the profile's units for distortion and colour. */
  g: number;
  /** P's coefficients, after the Distortion amount. */
  poly: [number, number, number, number, number];
  red: [number, number, number];
  blue: [number, number, number];
  /** Centred units to the vignetting profile's units. */
  gv: number;
  vignetting: [number, number, number];
  /** The Vignetting amount, 0–2. */
  vignettingAmount: number;
}

export const LENS_SCALE_START = 100;

/** The recipe's two amounts, 0–2. */
export function lensAmounts(crs: CrsSettings): { distortion: number; vignetting: number } {
  const amount = (name: string) => {
    const value = crs[name];
    const n = typeof value === 'number' && Number.isFinite(value) ? value : LENS_SCALE_START;
    return Math.min(200, Math.max(0, n)) / 100;
  };
  return { distortion: amount('LensProfileDistortionScale'), vignetting: amount('LensProfileVignettingScale') };
}

export function lensEnabled(crs: CrsSettings): boolean {
  const value = crs.LensProfileEnable;
  return value === 1 || value === true || value === '1';
}

export function polyAt(poly: readonly number[], r: number): number {
  return poly[0] + r * (poly[1] + r * (poly[2] + r * (poly[3] + r * poly[4])));
}

/**
 * The largest `fill` that keeps every edge point of the picture on the
 * photograph: a point at distance ρ on the edge looks up ρ·fill·P(g·ρ·fill),
 * which must not pass ρ. `half` is the frame's half width and height.
 */
export function fillFor(poly: readonly number[], g: number, half: readonly [number, number]): number {
  const near = Math.min(half[0], half[1]);
  const far = Math.hypot(half[0], half[1]);
  const fits = (k: number) => {
    for (let i = 0; i <= 48; i++) {
      const rho = near + ((far - near) * i) / 48;
      if (k * polyAt(poly, g * rho * k) > 1 + 1e-6) return false;
    }
    return true;
  };
  let lo = 0.5;
  let hi = 2;
  if (!fits(lo)) return lo;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * What the shader needs for a profile on a photo `width` × `height` (its
 * upright size; only the shape matters), or null when the recipe has lens
 * corrections off or there is nothing to do. `colour` says whether to undo
 * the lateral colour (Remove colour fringes).
 */
export function lensWarp(profile: LensProfile | null, crs: CrsSettings, width: number, height: number): LensWarp | null {
  if (!profile || !lensEnabled(crs)) return null;
  const { calibration, crop } = profile;
  const amounts = lensAmounts(crs);
  const longHalf = Math.max(width, height) / 2;
  const diagonal = Math.hypot(width, height);
  const ratio = crop / calibration.crop;
  // Half the short side of the sensor it was measured on, in this photo's pixels.
  const hugin = (diagonal * ratio) / Math.hypot(calibration.aspect, 1) / 2;
  const g = longHalf / hugin;
  const gv = longHalf / ((diagonal * ratio) / 2);

  const measured = calibration.distortion ?? [1, 0, 0, 0, 0];
  const t = amounts.distortion;
  const poly = measured.map((c, i) => (i === 0 ? 1 + t * (c - 1) : t * c)) as LensWarp['poly'];
  const half: [number, number] = [width / 2 / longHalf, height / 2 / longHalf];
  const fill = calibration.distortion && t > 0 ? fillFor(poly, g, half) : 1;

  const colour = crs.AutoLateralCA === 1 || crs.AutoLateralCA === true;
  const red: [number, number, number] = colour && calibration.tca ? calibration.tca.red : [1, 0, 0];
  const blue: [number, number, number] = colour && calibration.tca ? calibration.tca.blue : [1, 0, 0];
  const vignetting: [number, number, number] = calibration.vignetting ?? [0, 0, 0];
  const vignettingAmount = calibration.vignetting ? amounts.vignetting : 0;

  const still =
    fill === 1 &&
    poly.every((c, i) => c === (i === 0 ? 1 : 0)) &&
    red[0] === 1 && red[1] === 0 && red[2] === 0 &&
    blue[0] === 1 && blue[1] === 0 && blue[2] === 0 &&
    vignettingAmount === 0;
  if (still) return null;
  return { fill, g, poly, red, blue, gv, vignetting, vignettingAmount };
}

/** Where a finished point (centred units, past the manual sliders) is on the photograph. */
export function lensSource(warp: LensWarp, x: number, y: number): [number, number] {
  const k = warp.fill;
  const rho = Math.hypot(x, y) * k;
  const factor = k * polyAt(warp.poly, warp.g * rho);
  return [x * factor, y * factor];
}

/** lensSource backwards, by Newton's method; null if it does not settle. */
export function lensOutput(warp: LensWarp, x: number, y: number): [number, number] | null {
  const target = Math.hypot(x, y);
  if (target < 1e-9) return [x, y];
  const k = warp.fill;
  const f = (r: number) => r * k * polyAt(warp.poly, warp.g * r * k);
  let r = target / k;
  for (let i = 0; i < 20; i++) {
    const h = 1e-5;
    const value = f(r) - target;
    if (Math.abs(value) < 1e-9) break;
    const slope = (f(r + h) - f(r - h)) / (2 * h);
    if (!(Math.abs(slope) > 1e-6)) return null;
    r -= value / slope;
    if (!(r > 0)) return null;
  }
  if (Math.abs(f(r) - target) > 1e-5) return null;
  return [(x * r) / target, (y * r) / target];
}

/** The brightening vignetting correction gives at a source point. */
export function lensVignetteGain(warp: LensWarp, x: number, y: number): number {
  if (warp.vignettingAmount === 0) return 1;
  const r2 = (x * x + y * y) * warp.gv * warp.gv;
  const [k1, k2, k3] = warp.vignetting;
  const v = Math.min(10, Math.max(0.05, 1 + r2 * (k1 + r2 * (k2 + r2 * k3))));
  return v ** -warp.vignettingAmount;
}

// ---------------------------------------------------------------- recipes

/** The settings that name one lens: a preset or a paste leaves them out, so each photo uses its own. */
export const LENS_CHOICE_KEYS = ['LensProfileSetup', 'LensProfileName', 'LensProfileFocalLength'] as const;

/** Settings without this photo's own lens choice. */
export function withoutLensChoice(crs: CrsSettings): CrsSettings {
  const out = { ...crs };
  for (const key of LENS_CHOICE_KEYS) delete out[key];
  return out;
}
