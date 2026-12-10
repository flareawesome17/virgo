/**
 * Camera Matching (camera-profiles plan, step 2): a profile fitted so a RAW
 * looks the way its own camera rendered it.
 *
 * Every RAW carries the camera's JPEG, made with whatever picture style was
 * set. Virgo develops the same photo plain (looks.ts' Virgo Plain), and fits
 * the difference, over a few dozen photos from one camera:
 *
 * - a tone curve on luminance, free-form, as a table over log₂ luminance;
 * - then a colour table over hue × saturation × brightness. Each cell holds a
 *   gain for the colour's grey part and a complex gain for its chroma (the part
 *   off the grey axis): turning the hue and scaling saturation at once. With
 *   the cells interpolated as the shader does, the whole table is linear in its
 *   cells, so it is fitted as one least-squares problem (conjugate gradients),
 *   with a smoothness term so colours seldom seen borrow from their neighbours.
 *
 * Guards: the frame's edge is left out (in-camera lens corrections move it),
 * as are clipped pixels on either side and sharp edges, where a fraction of a
 * pixel of misalignment would count as colour. A photo far worse than the rest
 * after a first fit (black and white, or the camera's dynamic-range tools on)
 * is dropped. The fit is then judged on photos it did not see: the mean
 * CIEDE2000 colour difference to the camera's JPEG, and offered only under
 * MAX_DELTA_E.
 *
 * Pure: the Library's fitting worker feeds it pixels, the tests synthetic ones.
 */

export const FIT_VERSION = 1;
/** The working size: each pair is compared at this long edge. */
export const FIT_EDGE = 192;
export const MIN_PHOTOS = 6;
export const MAX_PHOTOS = 40;
/** Offered only when photos left out of the fit match this closely (mean CIEDE2000). */
export const MAX_DELTA_E = 3;
/** The colour table's size: hue, saturation, brightness. */
export const FIT_DIMS: readonly [number, number, number] = [36, 8, 8];
/** The tone curve's knots, over log₂ of the plain develop's luminance (sensor white is log₂ 2 = 1). */
export const FIT_TONE = { lo: -10, hi: 1.25, knots: 64 } as const;
/** The frame's edge left out, as a share of each side. */
const BORDER = 0.08;
const GAMMA = 2.2;

/** A fitted camera, as the catalog keeps it and the engine draws it. */
export interface CameraFit {
  v: number;
  /** The camera as the decoder names it (lens.ts cameraKey): what the editor looks a fit up by. */
  camera: string;
  /** As people say it: "Sony A7 III". */
  name: string;
  /** The picture style, when known; '' for all of them together. */
  style: string;
  /** log₂ output luminance at each knot of FIT_TONE. */
  tone: number[];
  /** The curve's slope (in stops per stop) below its first knot and above its last. */
  toneEnds: [number, number];
  dims: [number, number, number];
  /** Per cell, hue fastest, then saturation, then brightness: chroma gain (real, imaginary), grey gain. */
  table: number[];
  /** Photos fitted from. */
  photos: number;
  /** Mean CIEDE2000 to the camera's JPEG on photos left out of the fit. */
  deltaE: number;
  /** Photos dropped, by why. */
  dropped: { id: number; why: 'black-and-white' | 'unlike-the-rest' }[];
  fittedAt: string;
}

/** Linear RGB, three floats a pixel. */
export interface Rgb {
  data: Float32Array;
  width: number;
  height: number;
}

/** One photo: the plain develop (lifted, sensor white at 2) and the camera's JPEG (linear sRGB), the same size. */
export interface Pair {
  id: number;
  plain: Float32Array;
  jpeg: Float32Array;
  width: number;
  height: number;
}

// ---------------------------------------------------------------- colour

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function hueOf(r: number, g: number, b: number): number {
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const d = hi - lo;
  if (d < 1e-5) return 0;
  let h;
  if (hi === r) h = (((g - b) / d) % 6 + 6) % 6;
  else if (hi === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return h * 60;
}

export function satOf(r: number, g: number, b: number): number {
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  return hi > 1e-5 ? (hi - lo) / hi : 0;
}

const SQ2 = Math.SQRT2;
const SQ6 = Math.sqrt(6);

/** Linear sRGB (D65) to CIELAB. */
export function toLab(r: number, g: number, b: number): [number, number, number] {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389) / 27 / 116 + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIEDE2000 between two Lab colours. */
export function deltaE2000(a: readonly number[], b: readonly number[]): number {
  const [L1, a1, b1] = a;
  const [L2, a2, b2] = b;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = C1p === 0 ? 0 : (Math.atan2(b1, a1p) / rad + 360) % 360;
  const h2p = C2p === 0 ? 0 : (Math.atan2(b2, a2p) / rad + 360) % 360;
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * rad) / 2);
  const Lm = (L1 + L2) / 2;
  const Cmp = (C1p + C2p) / 2;
  let hm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hm += h1p + h2p < 360 ? 360 : -360;
    hm /= 2;
  }
  const T =
    1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp;
  const Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

/** The engine's last step: a colour past white is pulled toward its own luminance (engine.ts softClip). */
function softClip(out: number[]): void {
  const r = Math.max(out[0], 0);
  const g = Math.max(out[1], 0);
  const b = Math.max(out[2], 0);
  const l = lum(r, g, b);
  if (l >= 1) {
    out[0] = out[1] = out[2] = 1;
    return;
  }
  const m = Math.max(r, g, b);
  if (m <= 1) {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return;
  }
  const k = (1 - l) / (m - l);
  out[0] = l + (r - l) * k;
  out[1] = l + (g - l) * k;
  out[2] = l + (b - l) * k;
}

// ---------------------------------------------------------------- pairing

/** `src` scaled to width × height by averaging (in linear light), optionally turned a number of quarter turns clockwise first. */
export function resize(src: Rgb, width: number, height: number, turns = 0): Float32Array {
  const out = new Float32Array(width * height * 3);
  const counts = new Float32Array(width * height);
  const turned = turns % 2 === 1;
  const sw = turned ? src.height : src.width;
  const sh = turned ? src.width : src.height;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      // Where (x, y) lands once turned.
      let tx = x;
      let ty = y;
      if (turns === 1) {
        tx = src.height - 1 - y;
        ty = x;
      } else if (turns === 2) {
        tx = src.width - 1 - x;
        ty = src.height - 1 - y;
      } else if (turns === 3) {
        tx = y;
        ty = src.width - 1 - x;
      }
      const ox = Math.min(width - 1, Math.floor(((tx + 0.5) * width) / sw));
      const oy = Math.min(height - 1, Math.floor(((ty + 0.5) * height) / sh));
      const o = oy * width + ox;
      const i = (y * src.width + x) * 3;
      out[o * 3] += src.data[i];
      out[o * 3 + 1] += src.data[i + 1];
      out[o * 3 + 2] += src.data[i + 2];
      counts[o]++;
    }
  }
  for (let o = 0; o < counts.length; o++) {
    const n = counts[o] || 1;
    out[o * 3] /= n;
    out[o * 3 + 1] /= n;
    out[o * 3 + 2] /= n;
  }
  return out;
}

function logLum(data: Float32Array, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.log2(Math.max(lum(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]), 1e-5));
  return out;
}

function correlation(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    ab += da * db;
    aa += da * da;
    bb += db * db;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/**
 * The plain develop and the camera's JPEG at the working size, the JPEG turned
 * whichever way matches (a preview is often stored the sensor's way round);
 * null when no way round matches, as when the preview is a different crop.
 */
export function pairUp(id: number, plain: Rgb, jpeg: Rgb): Pair | null {
  const scale = FIT_EDGE / Math.max(plain.width, plain.height);
  const width = Math.max(8, Math.round(plain.width * scale));
  const height = Math.max(8, Math.round(plain.height * scale));
  const small = resize(plain, width, height);
  const plainLog = logLum(small, width * height);
  const aspect = plain.width / plain.height;
  let best: { score: number; data: Float32Array } | null = null;
  for (let turns = 0; turns < 4; turns++) {
    const turned = turns % 2 === 1;
    const a = turned ? jpeg.height / jpeg.width : jpeg.width / jpeg.height;
    if (Math.abs(a / aspect - 1) > 0.04) continue;
    const data = resize(jpeg, width, height, turns);
    const score = correlation(plainLog, logLum(data, width * height));
    if (!best || score > best.score) best = { score, data };
  }
  if (!best || best.score < 0.8) return null;
  return { id, plain: small, jpeg: best.data, width, height };
}

/** The pixels a fit may learn from: inside the border, unclipped on both sides, away from sharp edges. Indices into the pair. */
export function usable(pair: Pair): Uint32Array {
  const { width, height, plain, jpeg } = pair;
  const logs = logLum(plain, width * height);
  const bx = Math.ceil(width * BORDER);
  const by = Math.ceil(height * BORDER);
  const out: number[] = [];
  for (let y = by; y < height - by; y++) {
    for (let x = bx; x < width - bx; x++) {
      const i = y * width + x;
      const p = i * 3;
      if (Math.max(plain[p], plain[p + 1], plain[p + 2]) > 1.9) continue;
      if (Math.max(jpeg[p], jpeg[p + 1], jpeg[p + 2]) > 0.95) continue;
      if (lum(plain[p], plain[p + 1], plain[p + 2]) < 1e-4 || lum(jpeg[p], jpeg[p + 1], jpeg[p + 2]) < 4e-4) continue;
      let lo = logs[i];
      let hi = logs[i];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const v = logs[i + dy * width + dx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (hi - lo > 0.6) continue;
      out.push(i);
    }
  }
  return Uint32Array.from(out);
}

// ---------------------------------------------------------------- tone

/** log₂ luminance through a fitted tone curve. */
export function toneAt(tone: readonly number[], ends: readonly [number, number], logY: number): number {
  const { lo, hi, knots } = FIT_TONE;
  if (logY <= lo) return tone[0] + (logY - lo) * ends[0];
  if (logY >= hi) return tone[knots - 1] + (logY - hi) * ends[1];
  const t = ((logY - lo) / (hi - lo)) * (knots - 1);
  const i = Math.min(knots - 2, Math.floor(t));
  const f = t - i;
  return tone[i] * (1 - f) + tone[i + 1] * f;
}

/** The weighted median of `values`. */
function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const m = values.length >> 1;
  return values.length % 2 ? values[m] : (values[m - 1] + values[m]) / 2;
}

/** A non-decreasing fit to `y` (pool adjacent violators), weighted. */
function monotone(y: number[], w: number[]): number[] {
  const blocks: { sum: number; weight: number; count: number }[] = [];
  for (let i = 0; i < y.length; i++) {
    blocks.push({ sum: y[i] * w[i], weight: w[i], count: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sum / a.weight <= b.sum / b.weight) break;
      a.sum += b.sum;
      a.weight += b.weight;
      a.count += b.count;
      blocks.pop();
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.count; k++) out.push(b.sum / b.weight);
  return out;
}

/** The tone curve: the median camera luminance at each plain luminance, made smooth and never falling. */
export function fitTone(pairs: readonly Pair[], use: readonly Uint32Array[]): { tone: number[]; ends: [number, number] } {
  const { lo, hi, knots } = FIT_TONE;
  const step = (hi - lo) / (knots - 1);
  const bins: number[][] = Array.from({ length: knots }, () => []);
  pairs.forEach((pair, n) => {
    for (const i of use[n]) {
      const p = i * 3;
      const x = Math.log2(lum(pair.plain[p], pair.plain[p + 1], pair.plain[p + 2]));
      const y = Math.log2(lum(pair.jpeg[p], pair.jpeg[p + 1], pair.jpeg[p + 2]));
      const k = Math.round((x - lo) / step);
      if (k >= 0 && k < knots) bins[k].push(y);
    }
  });
  const enough = 12;
  const known = bins.map((b) => (b.length >= enough ? median(b) : NaN));
  const first = known.findIndex((v) => !Number.isNaN(v));
  if (first < 0) throw new Error('Too few usable pixels to fit a tone curve.');
  let last = known.length - 1;
  while (Number.isNaN(known[last])) last--;
  // Between known knots, a straight line.
  const tone = known.slice();
  for (let i = first + 1; i < last; i++) {
    if (!Number.isNaN(tone[i])) continue;
    let j = i + 1;
    while (Number.isNaN(tone[j])) j++;
    for (let k = i; k < j; k++) tone[k] = tone[i - 1] + ((tone[j] - tone[i - 1]) * (k - i + 1)) / (j - i + 1);
    i = j;
  }
  // Below the darkest knot seen, the same scale (slope 1 in stops); above the
  // brightest, the slope of the last few, no steeper than 1.
  const tail = Math.max(first, last - 4);
  const top = last > tail ? Math.min(1, Math.max(0.15, (tone[last] - tone[tail]) / ((last - tail) * step))) : 1;
  for (let i = 0; i < first; i++) tone[i] = tone[first] - (first - i) * step;
  for (let i = last + 1; i < knots; i++) tone[i] = tone[last] + (i - last) * step * top;
  const weights = bins.map((b) => Math.max(1, b.length));
  let smooth = monotone(tone, weights);
  for (let pass = 0; pass < 2; pass++) {
    smooth = smooth.map((v, i) => (i === 0 || i === knots - 1 ? v : 0.25 * smooth[i - 1] + 0.5 * v + 0.25 * smooth[i + 1]));
  }
  return { tone: smooth, ends: [1, top] };
}

// ---------------------------------------------------------------- colour table

/** Where a colour sits in the table: the 8 cells round it and their weights. */
function cellsOf(r: number, g: number, b: number, dims: readonly [number, number, number], cells: Int32Array, weights: Float64Array): void {
  const [H, S, V] = dims;
  const h = (hueOf(r, g, b) / 360) * H;
  const s = Math.min(1, satOf(r, g, b)) * (S - 1);
  const v = Math.min(1, Math.max(0, Math.max(r, g, b))) * (V - 1);
  const h0 = Math.floor(h) % H;
  const s0 = Math.min(S - 2, Math.floor(s));
  const v0 = Math.min(V - 2, Math.floor(v));
  const fh = h - Math.floor(h);
  const fs = s - s0;
  const fv = v - v0;
  let k = 0;
  for (let dv = 0; dv < 2; dv++) {
    for (let ds = 0; ds < 2; ds++) {
      for (let dh = 0; dh < 2; dh++) {
        cells[k] = (v0 + dv) * S * H + (s0 + ds) * H + ((h0 + dh) % H);
        weights[k] = (dh ? fh : 1 - fh) * (ds ? fs : 1 - fs) * (dv ? fv : 1 - fv);
        k++;
      }
    }
  }
}

/** A colour (perceptual, gamma 2.2) through the table: grey part times its gain, chroma times its complex gain. */
function throughTable(pc: number[], table: ArrayLike<number>, dims: readonly [number, number, number], amount: number, cells: Int32Array, weights: Float64Array): void {
  const [r, g, b] = pc;
  if (Math.max(r, g, b) < 1e-5) return;
  cellsOf(r, g, b, dims, cells, weights);
  let cr = 0;
  let ci = 0;
  let m = 0;
  for (let k = 0; k < 8; k++) {
    const c = cells[k] * 3;
    cr += weights[k] * table[c];
    ci += weights[k] * table[c + 1];
    m += weights[k] * table[c + 2];
  }
  cr = 1 + (cr - 1) * amount;
  ci *= amount;
  m = 1 + (m - 1) * amount;
  const grey = (r + g + b) / 3;
  const x = r - grey;
  const y = g - grey;
  const z = b - grey;
  // k̂ × chroma, k̂ = (1, 1, 1)/√3.
  const s = 1 / Math.sqrt(3);
  const qx = s * (z - y);
  const qy = s * (x - z);
  const qz = s * (y - x);
  pc[0] = m * grey + cr * x + ci * qx;
  pc[1] = m * grey + cr * y + ci * qy;
  pc[2] = m * grey + cr * z + ci * qz;
}

/** The plain develop's colour through a fit, then the engine's soft clip: what the editor shows, linear. */
const scratchCells = new Int32Array(8);
const scratchWeights = new Float64Array(8);

export function applyFit(fit: Pick<CameraFit, 'tone' | 'toneEnds' | 'table' | 'dims'>, rgb: readonly number[], amount = 1, out: number[] = [0, 0, 0]): number[] {
  const cells = scratchCells;
  const weights = scratchWeights;
  let [r, g, b] = rgb;
  const y = Math.max(lum(r, g, b), 1e-6);
  const ly = Math.log2(y);
  const k = 2 ** (amount * (toneAt(fit.tone, fit.toneEnds, ly) - ly));
  r *= k;
  g *= k;
  b *= k;
  const pc = [Math.max(r, 0) ** (1 / GAMMA), Math.max(g, 0) ** (1 / GAMMA), Math.max(b, 0) ** (1 / GAMMA)];
  throughTable(pc, fit.table, fit.dims, amount, cells, weights);
  out[0] = Math.max(pc[0], 0) ** GAMMA;
  out[1] = Math.max(pc[1], 0) ** GAMMA;
  out[2] = Math.max(pc[2], 0) ** GAMMA;
  softClip(out);
  return out;
}

/** Neighbour offsets in a cell's row of the normal matrix: dh, ds, dv each -1, 0 or 1. */
const OFFSETS = 27;
const offsetOf = (dh: number, ds: number, dv: number) => (dh + 1) * 9 + (ds + 1) * 3 + (dv + 1);

class Normal {
  readonly a: Float64Array;
  readonly n: number;
  readonly dims: readonly [number, number, number];
  constructor(n: number, dims: readonly [number, number, number]) {
    this.n = n;
    this.dims = dims;
    this.a = new Float64Array(n * OFFSETS);
  }
  /** The cell at offset `o` from `cell`, or -1 off the table (hue wraps round). */
  neighbour(cell: number, o: number): number {
    const [H, S, V] = this.dims;
    const h = cell % H;
    const s = Math.floor(cell / H) % S;
    const v = Math.floor(cell / (H * S));
    const dh = Math.floor(o / 9) - 1;
    const ds = (Math.floor(o / 3) % 3) - 1;
    const dv = (o % 3) - 1;
    const ns = s + ds;
    const nv = v + dv;
    if (ns < 0 || ns >= S || nv < 0 || nv >= V) return -1;
    return nv * S * H + ns * H + ((h + dh + H) % H);
  }
  times(x: Float64Array, out: Float64Array): void {
    for (let c = 0; c < this.n; c++) {
      let sum = 0;
      for (let o = 0; o < OFFSETS; o++) {
        const v = this.a[c * OFFSETS + o];
        if (v === 0) continue;
        sum += v * x[this.neighbour(c, o)];
      }
      out[c] = sum;
    }
  }
  diagonal(): Float64Array {
    const d = new Float64Array(this.n);
    for (let c = 0; c < this.n; c++) d[c] = this.a[c * OFFSETS + 13];
    return d;
  }
}

/** Offset of cell b seen from cell a, where both are corners of one sample's box. */
function offsetBetween(a: number, b: number, dims: readonly [number, number, number]): number {
  const [H, S] = dims;
  let dh = (b % H) - (a % H);
  if (dh > 1) dh -= H;
  if (dh < -1) dh += H;
  const ds = (Math.floor(b / H) % S) - (Math.floor(a / H) % S);
  const dv = Math.floor(b / (H * S)) - Math.floor(a / (H * S));
  return offsetOf(dh, ds, dv);
}

/** Jacobi-preconditioned conjugate gradients for A x = b, from x. */
function solve(A: Normal, b: Float64Array, x: Float64Array, iterations = 400): void {
  const n = A.n;
  const d = A.diagonal();
  const r = new Float64Array(n);
  const z = new Float64Array(n);
  const p = new Float64Array(n);
  const q = new Float64Array(n);
  A.times(x, q);
  let bb = 0;
  for (let i = 0; i < n; i++) {
    r[i] = b[i] - q[i];
    z[i] = r[i] / (d[i] || 1);
    p[i] = z[i];
    bb += b[i] * b[i];
  }
  let rz = 0;
  for (let i = 0; i < n; i++) rz += r[i] * z[i];
  for (let it = 0; it < iterations; it++) {
    A.times(p, q);
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i] * q[i];
    if (pq <= 0) break;
    const alpha = rz / pq;
    let rr = 0;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * q[i];
      rr += r[i] * r[i];
    }
    if (rr <= 1e-20 * Math.max(bb, 1e-30)) break;
    let next = 0;
    for (let i = 0; i < n; i++) {
      z[i] = r[i] / (d[i] || 1);
      next += r[i] * z[i];
    }
    const beta = next / rz;
    rz = next;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
}

/** How strongly the table is held smooth, and toward changing nothing, against the photos. */
const SMOOTH = 0.02;
const RIDGE = 0.002;

/** The colour table that takes the toned plain develop to the camera's JPEG. */
export function fitTable(
  pairs: readonly Pair[],
  use: readonly Uint32Array[],
  tone: { tone: number[]; ends: [number, number] },
  dims: readonly [number, number, number] = FIT_DIMS,
): number[] {
  const n = dims[0] * dims[1] * dims[2];
  const grey = new Normal(n, dims);
  const chroma = new Normal(n, dims);
  const bGrey = new Float64Array(n);
  const bRe = new Float64Array(n);
  const bIm = new Float64Array(n);
  const cells = new Int32Array(8);
  const weights = new Float64Array(8);
  const e1 = [1 / SQ2, -1 / SQ2, 0];
  const e2 = [1 / SQ6, 1 / SQ6, -2 / SQ6];
  pairs.forEach((pair, index) => {
    for (const i of use[index]) {
      const p = i * 3;
      let r = pair.plain[p];
      let g = pair.plain[p + 1];
      let b = pair.plain[p + 2];
      const ly = Math.log2(Math.max(lum(r, g, b), 1e-6));
      const k = 2 ** (toneAt(tone.tone, tone.ends, ly) - ly);
      r = (r * k) ** (1 / GAMMA);
      g = (g * k) ** (1 / GAMMA);
      b = (b * k) ** (1 / GAMMA);
      const jr = pair.jpeg[p] ** (1 / GAMMA);
      const jg = pair.jpeg[p + 1] ** (1 / GAMMA);
      const jb = pair.jpeg[p + 2] ** (1 / GAMMA);
      cellsOf(r, g, b, dims, cells, weights);
      const gt = (r + g + b) / 3;
      const gj = (jr + jg + jb) / 3;
      const zt = [(r - gt) * e1[0] + (g - gt) * e1[1] + (b - gt) * e1[2], (r - gt) * e2[0] + (g - gt) * e2[1] + (b - gt) * e2[2]];
      const zj = [(jr - gj) * e1[0] + (jg - gj) * e1[1] + (jb - gj) * e1[2], (jr - gj) * e2[0] + (jg - gj) * e2[1] + (jb - gj) * e2[2]];
      const greyEnergy = 3 * gt * gt;
      const chromaEnergy = zt[0] * zt[0] + zt[1] * zt[1];
      // conj(zt) · zj
      const re = zt[0] * zj[0] + zt[1] * zj[1];
      const im = zt[0] * zj[1] - zt[1] * zj[0];
      for (let a = 0; a < 8; a++) {
        const wa = weights[a];
        if (wa === 0) continue;
        const ca = cells[a];
        bGrey[ca] += wa * 3 * gt * gj;
        bRe[ca] += wa * re;
        bIm[ca] += wa * im;
        for (let c = 0; c < 8; c++) {
          const wc = weights[c];
          if (wc === 0) continue;
          const o = ca * OFFSETS + offsetBetween(ca, cells[c], dims);
          grey.a[o] += wa * wc * greyEnergy;
          chroma.a[o] += wa * wc * chromaEnergy;
        }
      }
    }
  });
  // Smoothness (neighbours alike, hue wrapping round) and a little pull toward
  // changing nothing, scaled to how much the photos say on average.
  for (const [A, target] of [
    [grey, bGrey],
    [chroma, bRe],
  ] as const) {
    let trace = 0;
    for (let c = 0; c < n; c++) trace += A.a[c * OFFSETS + 13];
    const mean = trace / n || 1;
    const mu = SMOOTH * mean;
    const eps = RIDGE * mean;
    for (let c = 0; c < n; c++) {
      for (const o of [offsetOf(1, 0, 0), offsetOf(0, 1, 0), offsetOf(0, 0, 1)]) {
        const d = A.neighbour(c, o);
        if (d < 0) continue;
        A.a[c * OFFSETS + 13] += mu;
        A.a[d * OFFSETS + 13] += mu;
        A.a[c * OFFSETS + o] -= mu;
        A.a[d * OFFSETS + (OFFSETS - 1 - o)] -= mu;
      }
      A.a[c * OFFSETS + 13] += eps;
      // Toward a gain of 1; the imaginary part's target is 0, so bIm needs nothing.
      target[c] += eps;
    }
  }
  const mGain = new Float64Array(n).fill(1);
  const cRe = new Float64Array(n).fill(1);
  const cIm = new Float64Array(n);
  solve(grey, bGrey, mGain);
  solve(chroma, bRe, cRe);
  solve(chroma, bIm, cIm);
  const table: number[] = new Array(n * 3);
  for (let c = 0; c < n; c++) {
    table[c * 3] = cRe[c];
    table[c * 3 + 1] = cIm[c];
    table[c * 3 + 2] = mGain[c];
  }
  return table;
}

// ---------------------------------------------------------------- fitting a camera

/** Mean CIEDE2000 between a fit's rendering and the camera's JPEG over a pair's usable pixels. */
export function pairDeltaE(fit: Pick<CameraFit, 'tone' | 'toneEnds' | 'table' | 'dims'>, pair: Pair, use: Uint32Array): number {
  if (use.length === 0) return Infinity;
  const out = [0, 0, 0];
  let sum = 0;
  for (const i of use) {
    const p = i * 3;
    applyFit(fit, [pair.plain[p], pair.plain[p + 1], pair.plain[p + 2]], 1, out);
    sum += deltaE2000(toLab(out[0], out[1], out[2]), toLab(pair.jpeg[p], pair.jpeg[p + 1], pair.jpeg[p + 2]));
  }
  return sum / use.length;
}

/** Whether a pair's JPEG is black and white while its plain develop is not. */
function blackAndWhite(pair: Pair, use: Uint32Array): boolean {
  let plain = 0;
  let jpeg = 0;
  for (const i of use) {
    const p = i * 3;
    plain += satOf(pair.plain[p], pair.plain[p + 1], pair.plain[p + 2]);
    jpeg += satOf(pair.jpeg[p], pair.jpeg[p + 1], pair.jpeg[p + 2]);
  }
  return use.length > 0 && plain / use.length > 0.08 && jpeg / use.length < 0.02;
}

function fitOn(pairs: readonly Pair[], use: readonly Uint32Array[], dims: readonly [number, number, number]): Pick<CameraFit, 'tone' | 'toneEnds' | 'table' | 'dims'> {
  const tone = fitTone(pairs, use);
  return { tone: tone.tone, toneEnds: tone.ends, table: fitTable(pairs, use, tone, dims), dims: [dims[0], dims[1], dims[2]] };
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * A camera's fit from its pairs: black-and-white JPEGs and photos unlike the
 * rest dropped, judged on photos held out, then fitted on all that are left.
 * `onProgress` hears 0–1.
 */
export function fitCamera(
  camera: { key: string; name: string },
  style: string,
  pairs: readonly Pair[],
  options: { dims?: readonly [number, number, number]; folds?: number; onProgress?: (done: number) => void } = {},
): CameraFit {
  const dims = options.dims ?? FIT_DIMS;
  const dropped: CameraFit['dropped'] = [];
  let kept = pairs.map((pair) => ({ pair, use: usable(pair) })).filter(({ pair, use }) => {
    if (!blackAndWhite(pair, use)) return true;
    dropped.push({ id: pair.id, why: 'black-and-white' });
    return false;
  });
  kept = kept.filter(({ use }) => use.length >= 200);
  if (kept.length < MIN_PHOTOS) throw new Error(`Needs ${MIN_PHOTOS} usable photos from this camera; has ${kept.length}.`);

  // A first fit on all, to find the photos it can't explain.
  const first = fitOn(
    kept.map((k) => k.pair),
    kept.map((k) => k.use),
    dims,
  );
  options.onProgress?.(0.15);
  const errors = kept.map(({ pair, use }) => pairDeltaE(first, pair, use));
  const sorted = [...errors].sort((a, b) => a - b);
  const mid = sorted[sorted.length >> 1];
  const limit = Math.max(2 * mid, mid + 3);
  const unlike = new Set(kept.filter((_, i) => errors[i] > limit).map((k) => k.pair.id));
  // Never more than a third: that many unlike photos means mixed styles, and
  // the held-out check below will say so.
  if (unlike.size <= kept.length / 3) {
    for (const id of unlike) dropped.push({ id, why: 'unlike-the-rest' });
    kept = kept.filter((k) => !unlike.has(k.pair.id));
  }

  // Held out: each fold fitted without its photos, then judged on them.
  const folds = Math.min(options.folds ?? 5, kept.length);
  const held: number[] = [];
  for (let f = 0; f < folds; f++) {
    const train = kept.filter((_, i) => i % folds !== f);
    const test = kept.filter((_, i) => i % folds === f);
    const fit = fitOn(
      train.map((k) => k.pair),
      train.map((k) => k.use),
      dims,
    );
    for (const { pair, use } of test) held.push(pairDeltaE(fit, pair, use));
    options.onProgress?.(0.15 + (0.75 * (f + 1)) / folds);
  }
  const final = fitOn(
    kept.map((k) => k.pair),
    kept.map((k) => k.use),
    dims,
  );
  options.onProgress?.(1);
  return {
    v: FIT_VERSION,
    camera: camera.key,
    name: camera.name,
    style,
    tone: final.tone.map(round),
    toneEnds: [round(final.toneEnds[0]), round(final.toneEnds[1])],
    dims: final.dims,
    table: final.table.map(round),
    photos: kept.length,
    deltaE: Math.round((held.reduce((a, b) => a + b, 0) / held.length) * 100) / 100,
    dropped,
    fittedAt: new Date().toISOString(),
  };
}

/** Whether a fit is good enough to offer. */
export function fitUsable(fit: Pick<CameraFit, 'v' | 'deltaE'> | null | undefined): boolean {
  return !!fit && fit.v === FIT_VERSION && Number.isFinite(fit.deltaE) && fit.deltaE < MAX_DELTA_E;
}
