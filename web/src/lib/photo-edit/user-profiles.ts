/**
 * Profiles people bring themselves (camera-profiles plan, step 3):
 *
 * - `.cube` LUTs (Resolve, Iridas, Adobe), as creative profiles: drawn on top
 *   of the photo's own base (Standard for a RAW, nothing for a JPEG), with an
 *   Amount, as Lightroom draws a creative profile. A .cube expects
 *   display-referred sRGB in and gives the same out.
 * - `.dcp` camera profiles (DNG Camera Profile, an open format) that people
 *   made themselves, say from a colour chart: their hue/saturation map, look
 *   table and tone curve, for a RAW from the camera they were made for. Virgo
 *   develops RAWs through LibRaw's colour matrices, not the profile's, so the
 *   profile's matrices are not used. A profile with two maps uses the one made
 *   for daylight: the editor's white balance is relative, so the photo's own
 *   colour temperature isn't known.
 *
 * Both are baked into what the engine draws (engine.ts): a 3D table over
 * colour after the tone curve, and for a .dcp its own tone curve as a table
 * over log₂ luminance, as Camera Matching's (camera-match.ts) is drawn.
 *
 * Pure: the desktop app's server reads files with it to check them, and the
 * page bakes them.
 */
import { FIT_TONE } from './camera-match';
import { isVirgoLook, lookById, lookTone, toneCurve } from './looks';
import { RAW_LIFT_EV } from './raw';

export type UserProfileKind = 'cube' | 'dcp';

/** The baked table's size along each side. */
export const USER_LUT = 33;
/** Largest file read, in bytes. */
export const MAX_PROFILE_BYTES = 32 * 1024 * 1024;

/** What a file says about itself. */
export interface ProfileInfo {
  kind: UserProfileKind;
  /** Its own name, if it gives one. */
  title: string | null;
  /** For a .dcp, the camera it was made for ("Sony ILCE-7M3"). */
  camera: string | null;
}

/** A profile ready to draw. */
export interface BakedProfile {
  name: string;
  kind: UserProfileKind;
  camera: string | null;
  /** USER_LUT³ RGBA, red fastest: colour out for colour in, both as perceptual (gamma 2.2) values 0–1. */
  lut: Float32Array;
  /** A .dcp's tone curve, log₂ luminance out at each of FIT_TONE's knots; null for a .cube (the photo's own base draws it). */
  tone: { table: number[]; ends: [number, number] } | null;
}

const GAMMA = 2.2;
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const srgbEncode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055);
const srgbDecode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export class ProfileUnreadable extends Error {}

// ---------------------------------------------------------------- .cube

export interface Cube {
  title: string | null;
  /** A 1D table per channel (applied first), or null. */
  one: { size: number; data: Float32Array; min: number[]; max: number[] } | null;
  /** The 3D table, red fastest, or null. */
  three: { size: number; data: Float32Array; min: number[]; max: number[] } | null;
}

export function parseCube(text: string): Cube {
  let title: string | null = null;
  let size1 = 0;
  let size3 = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  let range1: number[] | null = null;
  let range3: number[] | null = null;
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const word = line.split(/\s+/)[0].toUpperCase();
    const rest = line.slice(word.length).trim();
    const numbers = () => rest.split(/\s+/).map(Number);
    if (word === 'TITLE') title = rest.replace(/^"|"$/g, '').trim() || null;
    else if (word === 'LUT_3D_SIZE') size3 = Number(rest);
    else if (word === 'LUT_1D_SIZE') size1 = Number(rest);
    else if (word === 'DOMAIN_MIN') min = numbers();
    else if (word === 'DOMAIN_MAX') max = numbers();
    else if (word === 'LUT_1D_INPUT_RANGE') range1 = numbers();
    else if (word === 'LUT_3D_INPUT_RANGE') range3 = numbers();
    else if (/^[-+.\d]/.test(word)) {
      const triple = line.split(/\s+/).map(Number);
      if (triple.length !== 3 || triple.some((v) => !Number.isFinite(v))) throw new ProfileUnreadable('A line of this .cube file isn’t three numbers.');
      values.push(triple[0], triple[1], triple[2]);
    }
    // Other keywords (LUT_IN_VIDEO_RANGE and the like) are left alone.
  }
  const whole = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  if (size3 && !whole(size3, 2, 256)) throw new ProfileUnreadable('This .cube file’s 3D size isn’t one Virgo can read.');
  if (size1 && !whole(size1, 2, 65536)) throw new ProfileUnreadable('This .cube file’s 1D size isn’t one Virgo can read.');
  if (!size1 && !size3) throw new ProfileUnreadable('This .cube file has no table in it.');
  const want = size1 * 3 + size3 ** 3 * 3;
  if (values.length !== want) throw new ProfileUnreadable(`This .cube file should have ${want / 3} entries but has ${values.length / 3}.`);
  const lows = (r: number[] | null) => (r && r.length === 2 ? [r[0], r[0], r[0]] : min);
  const highs = (r: number[] | null) => (r && r.length === 2 ? [r[1], r[1], r[1]] : max);
  for (const bound of [...min, ...max]) if (!Number.isFinite(bound)) throw new ProfileUnreadable('This .cube file’s domain isn’t readable.');
  const one = size1 ? { size: size1, data: Float32Array.from(values.slice(0, size1 * 3)), min: lows(range1), max: highs(range1) } : null;
  const three = size3 ? { size: size3, data: Float32Array.from(values.slice(size1 * 3)), min: lows(range3), max: highs(range3) } : null;
  for (const t of [one, three]) {
    if (t && (t.min.length !== 3 || t.max.length !== 3 || t.min.some((lo, i) => !(t.max[i] > lo)))) throw new ProfileUnreadable('This .cube file’s domain is empty.');
  }
  return { title, one, three };
}

/** A .cube's output for an sRGB-encoded colour. */
export function applyCube(cube: Cube, rgb: readonly number[], out: number[] = [0, 0, 0]): number[] {
  let [r, g, b] = rgb;
  if (cube.one) {
    const { size, data, min, max } = cube.one;
    const at = (c: number, v: number) => {
      const t = clamp01((v - min[c]) / (max[c] - min[c])) * (size - 1);
      const i = Math.min(size - 2, Math.floor(t));
      const f = t - i;
      return data[i * 3 + c] * (1 - f) + data[(i + 1) * 3 + c] * f;
    };
    r = at(0, r);
    g = at(1, g);
    b = at(2, b);
  }
  if (cube.three) {
    const { size: n, data, min, max } = cube.three;
    const x = clamp01((r - min[0]) / (max[0] - min[0])) * (n - 1);
    const y = clamp01((g - min[1]) / (max[1] - min[1])) * (n - 1);
    const z = clamp01((b - min[2]) / (max[2] - min[2])) * (n - 1);
    const x0 = Math.min(n - 2, Math.floor(x));
    const y0 = Math.min(n - 2, Math.floor(y));
    const z0 = Math.min(n - 2, Math.floor(z));
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let dz = 0; dz < 2; dz++) {
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
            sum += w * data[((z0 + dz) * n * n + (y0 + dy) * n + (x0 + dx)) * 3 + c];
          }
        }
      }
      out[c] = sum;
    }
    return out;
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
  return out;
}

// ---------------------------------------------------------------- .dcp

/** A DNG camera profile's parts that Virgo draws. */
export interface Dcp {
  name: string | null;
  camera: string | null;
  /** The map for daylight (or the only one): [hue, sat, val] divisions, and per entry hue shift (degrees), saturation ×, value ×. */
  hueSat: { dims: [number, number, number]; data: Float32Array; srgb: boolean } | null;
  look: { dims: [number, number, number]; data: Float32Array; srgb: boolean } | null;
  /** Points (x, y), both 0–1, or null for none. */
  toneCurve: number[] | null;
  /** Stops. */
  exposureOffset: number;
}

const TAG = {
  UniqueCameraModel: 50708,
  CalibrationIlluminant1: 50778,
  CalibrationIlluminant2: 50779,
  ProfileName: 50936,
  HueSatMapDims: 50937,
  HueSatMapData1: 50938,
  HueSatMapData2: 50939,
  ToneCurve: 50940,
  LookTableDims: 50981,
  LookTableData: 50982,
  HueSatMapEncoding: 51107,
  LookTableEncoding: 51108,
  BaselineExposureOffset: 51109,
} as const;

/** EXIF LightSource codes to colour temperatures, for picking the daylight map. */
const ILLUMINANT_K: Record<number, number> = {
  1: 5500, 2: 4200, 3: 2850, 4: 5500, 9: 5500, 10: 6500, 11: 7500, 12: 6430, 13: 5000, 14: 4150, 15: 3450, 17: 2856, 18: 4874, 19: 6774, 20: 5503, 21: 6504, 22: 7504, 23: 5003, 24: 3200,
};

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

export function parseDcp(bytes: Uint8Array): Dcp {
  if (bytes.length < 8) throw new ProfileUnreadable('This .dcp file is too short.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = String.fromCharCode(bytes[0], bytes[1]);
  if (order !== 'II' && order !== 'MM') throw new ProfileUnreadable('This isn’t a .dcp file.');
  const little = order === 'II';
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  const magic = u16(2);
  // DCPs carry 0x4352 ("RC"); a TIFF's 42 is accepted for profiles saved as one.
  if (magic !== 0x4352 && magic !== 42) throw new ProfileUnreadable('This isn’t a .dcp file.');
  const ifd = u32(4);
  if (ifd + 2 > bytes.length) throw new ProfileUnreadable('This .dcp file is cut short.');
  const count = u16(ifd);
  const tags = new Map<number, { type: number; count: number; at: number }>();
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > bytes.length) throw new ProfileUnreadable('This .dcp file is cut short.');
    const type = u16(e + 2);
    const n = u32(e + 4);
    const size = (TYPE_SIZE[type] ?? 1) * n;
    const at = size <= 4 ? e + 8 : u32(e + 8);
    if (at + size > bytes.length) throw new ProfileUnreadable('This .dcp file is cut short.');
    tags.set(u16(e), { type, count: n, at });
  }
  const numbers = (tag: number): number[] => {
    const t = tags.get(tag);
    if (!t) return [];
    const out: number[] = [];
    for (let i = 0; i < t.count; i++) {
      switch (t.type) {
        case 1: case 7: out.push(bytes[t.at + i]); break;
        case 3: out.push(u16(t.at + i * 2)); break;
        case 4: out.push(u32(t.at + i * 4)); break;
        case 9: out.push(view.getInt32(t.at + i * 4, little)); break;
        case 5: out.push(u32(t.at + i * 8) / (u32(t.at + i * 8 + 4) || 1)); break;
        case 10: out.push(view.getInt32(t.at + i * 8, little) / (view.getInt32(t.at + i * 8 + 4, little) || 1)); break;
        case 11: out.push(view.getFloat32(t.at + i * 4, little)); break;
        case 12: out.push(view.getFloat64(t.at + i * 8, little)); break;
        default: return [];
      }
    }
    return out;
  };
  const text = (tag: number): string | null => {
    const t = tags.get(tag);
    if (!t) return null;
    const raw = bytes.subarray(t.at, t.at + t.count);
    const end = raw.indexOf(0);
    const s = new TextDecoder().decode(end >= 0 ? raw.subarray(0, end) : raw).trim();
    return s || null;
  };
  const table = (dimsTag: number, dataTag: number, encodingTag: number) => {
    const dims = numbers(dimsTag);
    const data = numbers(dataTag);
    if (dims.length !== 3 || !data.length) return null;
    const [h, s, v] = dims;
    if (!(h >= 1 && s >= 2 && v >= 1) || data.length !== h * s * v * 3 || data.some((x) => !Number.isFinite(x))) {
      throw new ProfileUnreadable('A colour table in this .dcp file isn’t the size it says.');
    }
    return { dims: [h, s, v] as [number, number, number], data: Float32Array.from(data), srgb: numbers(encodingTag)[0] === 1 };
  };
  // Two maps: the one whose light is nearer daylight.
  let hueSatData = TAG.HueSatMapData1 as number;
  if (tags.has(TAG.HueSatMapData2)) {
    const k1 = ILLUMINANT_K[numbers(TAG.CalibrationIlluminant1)[0]] ?? 2856;
    const k2 = ILLUMINANT_K[numbers(TAG.CalibrationIlluminant2)[0]] ?? 6504;
    if (Math.abs(1 / k2 - 1 / 5500) < Math.abs(1 / k1 - 1 / 5500)) hueSatData = TAG.HueSatMapData2;
  }
  const curve = numbers(TAG.ToneCurve);
  const toneCurve = curve.length >= 4 && curve.length % 2 === 0 && curve.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ? curve : null;
  const dcp: Dcp = {
    name: text(TAG.ProfileName),
    camera: text(TAG.UniqueCameraModel),
    hueSat: table(TAG.HueSatMapDims, hueSatData, TAG.HueSatMapEncoding),
    look: table(TAG.LookTableDims, TAG.LookTableData, TAG.LookTableEncoding),
    toneCurve,
    exposureOffset: numbers(TAG.BaselineExposureOffset)[0] ?? 0,
  };
  if (!dcp.hueSat && !dcp.look && !dcp.toneCurve) throw new ProfileUnreadable('This .dcp file has only colour matrices, which Virgo already has from the RAW.');
  return dcp;
}

/** Monotone cubic through points, on 0–1 (Fritsch–Carlson). */
export function splineOf(points: readonly number[]): (x: number) => number {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < points.length; i += 2) {
    if (xs.length && points[i] <= xs[xs.length - 1]) continue;
    xs.push(points[i]);
    ys.push(points[i + 1]);
  }
  const n = xs.length;
  if (n < 2) return (x) => x;
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  const m = xs.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

type M3 = number[][];
const mul = (a: M3, b: M3): M3 => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
function inverse(m: M3): M3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}
const SRGB_TO_XYZ: M3 = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];
const BRADFORD_D65_TO_D50: M3 = [
  [1.0478112, 0.0228866, -0.050127],
  [0.0295424, 0.9904844, -0.0170491],
  [-0.0092345, 0.0150436, 0.7521316],
];
const PROPHOTO_TO_XYZ: M3 = [
  [0.7976749, 0.1351917, 0.0313534],
  [0.2880402, 0.7118741, 0.0000857],
  [0, 0, 0.82521],
];
/** Linear sRGB (D65) to linear ProPhoto (D50), where a DCP's tables work, and back. */
export const SRGB_TO_PROPHOTO = mul(inverse(PROPHOTO_TO_XYZ), mul(BRADFORD_D65_TO_D50, SRGB_TO_XYZ));
export const PROPHOTO_TO_SRGB = inverse(SRGB_TO_PROPHOTO);

const times = (m: M3, c: readonly number[]) => [0, 1, 2].map((i) => m[i][0] * c[0] + m[i][1] * c[1] + m[i][2] * c[2]);

/** A colour (linear ProPhoto) through a DCP hue/saturation/value table, as the DNG SDK draws one. */
function throughHueSat(t: NonNullable<Dcp['hueSat']>, rgb: number[]): void {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max <= 0) return;
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = (g - b) / delta;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    if (h < 0) h += 6;
  }
  let s = delta / max;
  let v = max;
  const [H, S, V] = t.dims;
  const hs = (h * H) / 6;
  const ss = s * (S - 1);
  const h0 = Math.floor(hs) % H;
  const h1 = (h0 + 1) % H;
  const fh = hs - Math.floor(hs);
  const s0 = Math.min(S - 2, Math.floor(ss));
  const fs = ss - s0;
  let v0 = 0;
  let fv = 0;
  if (V > 1) {
    const vv = (t.srgb ? srgbEncode(Math.min(v, 1)) : Math.min(v, 1)) * (V - 1);
    v0 = Math.min(V - 2, Math.floor(vv));
    fv = vv - v0;
  }
  // Stored value-hue-saturation, saturation fastest.
  const entry = (vi: number, hi: number, si: number, c: number) => t.data[((vi * H + hi) * S + si) * 3 + c];
  const pick = (c: number) => {
    const at = (vi: number) =>
      (entry(vi, h0, s0, c) * (1 - fs) + entry(vi, h0, s0 + 1, c) * fs) * (1 - fh) + (entry(vi, h1, s0, c) * (1 - fs) + entry(vi, h1, s0 + 1, c) * fs) * fh;
    return V > 1 ? at(v0) * (1 - fv) + at(v0 + 1) * fv : at(0);
  };
  h += (pick(0) * 6) / 360;
  s = Math.min(1, s * pick(1));
  v *= pick(2);
  h = ((h % 6) + 6) % 6;
  const i = Math.floor(h);
  const f = h - i;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const u = v * (1 - s * (1 - f));
  const out = [[v, u, p], [q, v, p], [p, v, u], [p, q, v], [u, p, v], [v, p, q]][i];
  rgb[0] = out[0];
  rgb[1] = out[1];
  rgb[2] = out[2];
}

/** A tone curve on RGB as the DNG SDK applies one: the largest and smallest through it, the middle kept in proportion, so hues hold. */
function rgbTone(curve: (x: number) => number, rgb: number[]): void {
  const order = [0, 1, 2].sort((a, b) => rgb[b] - rgb[a]);
  const [hi, mid, lo] = order.map((i) => clamp01(rgb[i]));
  const hiOut = curve(hi);
  const loOut = curve(lo);
  const midOut = hi > lo ? loOut + ((hiOut - loOut) * (mid - lo)) / (hi - lo) : loOut;
  rgb[order[0]] = hiOut;
  rgb[order[1]] = midOut;
  rgb[order[2]] = loOut;
}

/**
 * A DCP's whole rendering of a colour, linear sRGB as the editor develops a
 * RAW (its sensor white at 2) in, display linear sRGB out. Without a tone
 * curve of its own, Virgo Standard's curve stands in for Adobe's default.
 */
export function dcpRender(dcp: Dcp): (rgb: readonly number[]) => number[] {
  const lift = 2 ** RAW_LIFT_EV;
  const standard = toneCurve(lookTone(lookById('standard'), true, lift));
  const curve = dcp.toneCurve ? splineOf(dcp.toneCurve) : (x: number) => standard(x * lift);
  const gain = 2 ** dcp.exposureOffset / lift;
  return (rgb) => {
    const c = times(SRGB_TO_PROPHOTO, [rgb[0] * gain, rgb[1] * gain, rgb[2] * gain]).map((v) => Math.max(v, 0));
    if (dcp.hueSat) throughHueSat(dcp.hueSat, c);
    if (dcp.look) throughHueSat(dcp.look, c);
    rgbTone(curve, c);
    return times(PROPHOTO_TO_SRGB, c).map((v) => Math.max(v, 0));
  };
}

// ---------------------------------------------------------------- reading and baking

/** Which kind a file is, by its name and first bytes. */
export function profileKind(fileName: string, bytes: Uint8Array): UserProfileKind | null {
  const ext = fileName.toLowerCase().split('.').pop();
  if (ext === 'cube') return 'cube';
  if (ext === 'dcp') return 'dcp';
  const head = String.fromCharCode(...bytes.subarray(0, 4));
  if (head === 'IIRC' || head === 'MMCR') return 'dcp';
  return null;
}

/** Reads a profile file, throwing ProfileUnreadable with a reason people can act on. */
export function readProfile(fileName: string, bytes: Uint8Array): { info: ProfileInfo; cube?: Cube; dcp?: Dcp } {
  if (bytes.length > MAX_PROFILE_BYTES) throw new ProfileUnreadable('This file is too large to be a profile.');
  const kind = profileKind(fileName, bytes);
  if (!kind) throw new ProfileUnreadable('Virgo reads .cube and .dcp profiles.');
  if (kind === 'cube') {
    const cube = parseCube(new TextDecoder().decode(bytes));
    return { info: { kind, title: cube.title, camera: null }, cube };
  }
  const dcp = parseDcp(bytes);
  return { info: { kind, title: dcp.name, camera: dcp.camera }, dcp };
}

/**
 * The name a brought profile is kept by, and stored in a recipe's
 * `crs.CameraProfile` as Lightroom stores a custom profile's: its own title,
 * else the file's name. Never one of Virgo's own looks' names.
 */
export function profileName(info: ProfileInfo, fileName: string): string {
  const fromFile = fileName.replace(/^.*[\\/]/, '').replace(/\.(cube|dcp)$/i, '');
  const name =
    (info.title ?? fromFile)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'My profile';
  return isVirgoLook(name) || /^virgo\b/i.test(name) ? `${name} (mine)` : name;
}

/** A creative .cube as the engine's table: display colour in, display colour out. */
function bakeCube(cube: Cube): Float32Array {
  const n = USER_LUT;
  const lut = new Float32Array(n * n * n * 4);
  const out = [0, 0, 0];
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const at = (b * n * n + g * n + r) * 4;
        const rgb = [r, g, b].map((i) => srgbEncode((i / (n - 1)) ** GAMMA));
        applyCube(cube, rgb, out);
        for (let c = 0; c < 3; c++) lut[at + c] = clamp01(srgbDecode(clamp01(out[c]))) ** (1 / GAMMA);
        lut[at + 3] = 1;
      }
    }
  }
  return lut;
}

/**
 * A DCP split as the engine draws a profile: its tone on grey, as a table over
 * log₂ luminance, then a table that takes each toned colour to the DCP's own
 * rendering of the colour it came from.
 */
function bakeDcp(dcp: Dcp): { lut: Float32Array; tone: { table: number[]; ends: [number, number] } } {
  const render = dcpRender(dcp);
  const { lo, hi, knots } = FIT_TONE;
  const step = (hi - lo) / (knots - 1);
  const table: number[] = [];
  for (let i = 0; i < knots; i++) {
    const y = 2 ** (lo + i * step);
    const out = render([y, y, y]);
    let v = Math.log2(Math.max(lum(out[0], out[1], out[2]), 1e-7));
    // Never falling, so it can be undone below.
    if (i > 0) v = Math.max(v, table[i - 1] + 1e-4);
    table.push(v);
  }
  const ends: [number, number] = [Math.max(0.05, (table[1] - table[0]) / step), Math.max(0.01, (table[knots - 1] - table[knots - 2]) / step)];
  const untone = (logOut: number) => {
    if (logOut <= table[0]) return lo + (logOut - table[0]) / ends[0];
    if (logOut >= table[knots - 1]) return hi + (logOut - table[knots - 1]) / ends[1];
    let i = 0;
    while (table[i + 1] < logOut) i++;
    return lo + (i + (logOut - table[i]) / (table[i + 1] - table[i])) * step;
  };
  const n = USER_LUT;
  const lut = new Float32Array(n * n * n * 4);
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const at = (b * n * n + g * n + r) * 4;
        const toned = [r, g, b].map((i) => (i / (n - 1)) ** GAMMA);
        const yt = lum(toned[0], toned[1], toned[2]);
        let out = [0, 0, 0];
        if (yt > 1e-7) {
          const y = 2 ** untone(Math.log2(yt));
          const k = y / yt;
          out = render(toned.map((v) => v * k));
        }
        for (let c = 0; c < 3; c++) lut[at + c] = clamp01(out[c]) ** (1 / GAMMA);
        lut[at + 3] = 1;
      }
    }
  }
  return { lut, tone: { table, ends } };
}

/** A profile file ready to draw, under the name it is kept by. */
export function bakeProfile(name: string, fileName: string, bytes: Uint8Array): BakedProfile {
  const read = readProfile(fileName, bytes);
  if (read.cube) return { name, kind: 'cube', camera: null, lut: bakeCube(read.cube), tone: null };
  const { lut, tone } = bakeDcp(read.dcp!);
  return { name, kind: 'dcp', camera: read.dcp!.camera, lut, tone };
}

/** A baked table's output for a perceptual colour, trilinear as the GPU samples it (for tests). */
export function sampleLut(lut: Float32Array, p: readonly number[]): number[] {
  const n = USER_LUT;
  const at = p.map((v) => clamp01(v) * (n - 1));
  const i0 = at.map((v) => Math.min(n - 2, Math.floor(v)));
  const f = at.map((v, k) => v - i0[k]);
  const out = [0, 0, 0];
  for (let dz = 0; dz < 2; dz++) {
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const w = (dx ? f[0] : 1 - f[0]) * (dy ? f[1] : 1 - f[1]) * (dz ? f[2] : 1 - f[2]);
        const idx = ((i0[2] + dz) * n * n + (i0[1] + dy) * n + (i0[0] + dx)) * 4;
        for (let c = 0; c < 3; c++) out[c] += w * lut[idx + c];
      }
    }
  }
  return out;
}

/** Whether an imported camera profile was made for this camera (its UniqueCameraModel against the decoder's make and model). */
export function madeFor(profileCamera: string | null, make: string | null | undefined, model: string | null | undefined): boolean {
  if (!profileCamera) return true;
  const norm = (s: string) => s.toLowerCase().replace(/corporation|company|co\.,?\s*ltd\.?|imaging|optical/g, '').replace(/[^a-z0-9]+/g, '');
  const want = norm(profileCamera);
  const m = norm(model ?? '');
  const full = norm(`${make ?? ''} ${model ?? ''}`);
  return !!m && (want === full || want === m || want.endsWith(m) || full.endsWith(want));
}
