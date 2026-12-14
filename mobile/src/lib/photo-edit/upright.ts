/**
 * Upright (board 252): the Perspective sliders that level a photograph and
 * stand its upright lines straight, found from the lines in it.
 *
 * Every strong edge in a small grey copy is kept with its direction. A
 * setting of Rotate, Vertical and Horizontal moves those edges through the
 * same projective warp the shader draws with (geometry.ts, warpMatrix); the
 * setting that brings the most edge weight to exactly level or upright wins.
 * The search goes one slider at a time, coarse then fine, a few times over.
 *
 *   level     Rotate only: the horizon level, uprights upright.
 *   vertical  Rotate and Vertical: buildings stop leaning back.
 *   auto      As vertical, but only most of the way, so tall things still look tall.
 *   full      Rotate, Vertical and Horizontal.
 *
 * A photograph with too few such lines (a face, a field) gets no answer.
 */
import { FULL_CROP, type QuarterTurns } from './recipe';
import { NO_WARP, invert3, mul3, outputSize, project, sourceMapping, sourcePoint, warpMatrix, type Geometry, type Mat3, type Warp } from './geometry';

export type UprightMode = 'level' | 'vertical' | 'auto' | 'full';

export interface UprightResult {
  rotate: number;
  vertical: number;
  horizontal: number;
  /** PerspectiveScale (100–150) that keeps the warped picture filling the frame. */
  scale: number;
}

interface Edges {
  /** u, v, du, dv per edge: where it is and which way it runs, 0–1 of the copy. */
  at: Float32Array;
  weight: Float32Array;
  count: number;
  total: number;
}

/** Most edges kept; the strongest win. */
const MAX_EDGES = 4000;
/** How much the gradients round an edge must agree (0–1) for it to be part of a line. */
const COHERENT = 0.8;
/** Edges further than this from level or upright are not lines to straighten. */
const MAX_TILT = 20;
/** How close to level an edge must come to count fully, in degrees. */
const SHARP = 0.8;
/**
 * What each step of Vertical or Horizontal costs, as a share of the score. A
 * straight-on photo's lines barely care about perspective, and a 1% gain
 * from 9 steps of Horizontal is noise from the resampling, not a lean; a
 * leaning building gains far more than this costs. Horizontal costs more:
 * a straight-on photo's receding lines would otherwise pull it to one side.
 */
const TILT_COST = { vertical: 0.0025, horizontal: 0.005 };
/** The grey copy Upright looks for lines in: smaller misreads gently tilted lines as level. */
export const UPRIGHT_EDGE = 512;

/** Blurs `values` in place, across then down, with a 5-tap binomial. */
function blur(values: Float32Array, width: number, height: number): void {
  const k = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
  const row = new Float32Array(Math.max(width, height));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = -2; i <= 2; i++) sum += k[i + 2] * values[y * width + Math.min(width - 1, Math.max(0, x + i))];
      row[x] = sum;
    }
    values.set(row.subarray(0, width), y * width);
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let i = -2; i <= 2; i++) sum += k[i + 2] * values[Math.min(height - 1, Math.max(0, y + i)) * width + x];
      row[y] = sum;
    }
    for (let y = 0; y < height; y++) values[y * width + x] = row[y];
  }
}

/**
 * The straight edges in `grey`: where each is and which way it runs. A 3×3
 * gradient alone reads a gently tilted line as level (its pixels step), so
 * each edge's direction comes from the gradients round it (the structure
 * tensor), and only places where they agree, which is what a line is, count.
 */
function edgesOf(grey: Float32Array, width: number, height: number): Edges | null {
  const size = width * height;
  const xx = new Float32Array(size);
  const xy = new Float32Array(size);
  const yy = new Float32Array(size);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const at = (dx: number, dy: number) => grey[(y + dy) * width + x + dx];
      const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
      const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
      const i = y * width + x;
      xx[i] = gx * gx;
      xy[i] = gx * gy;
      yy[i] = gy * gy;
    }
  }
  blur(xx, width, height);
  blur(xy, width, height);
  blur(yy, width, height);
  const mags: number[] = [];
  const found: [number, number, number, number, number][] = [];
  let strongest = 0;
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      const trace = xx[i] + yy[i];
      if (trace <= 1e-9) continue;
      const spread = Math.sqrt((xx[i] - yy[i]) ** 2 + 4 * xy[i] ** 2);
      // 1 where every gradient round here points one way; a corner or texture is lower.
      if (spread / trace < COHERENT) continue;
      const mag = Math.sqrt((trace + spread) / 2);
      strongest = Math.max(strongest, mag);
      // The gradient's direction; the edge runs across it.
      const across = 0.5 * Math.atan2(2 * xy[i], xx[i] - yy[i]);
      const ax = -Math.sin(across);
      const ay = Math.cos(across);
      const along = (Math.atan2(ay, ax) * 180) / Math.PI;
      const tilt = ((((along + 45) % 90) + 90) % 90) - 45;
      if (Math.abs(tilt) > MAX_TILT) continue;
      found.push([x / width, y / height, ax / width, ay / height, mag]);
      mags.push(mag);
    }
  }
  if (strongest <= 0) return null;
  const floor = Math.max(strongest * 0.2, mags.length > MAX_EDGES ? mags.sort((a, b) => b - a)[MAX_EDGES - 1] : 0);
  const kept = found.filter((edge) => edge[4] >= floor).slice(0, MAX_EDGES);
  if (kept.length < 40) return null;
  const at = new Float32Array(kept.length * 4);
  const weight = new Float32Array(kept.length);
  let total = 0;
  kept.forEach(([u, v, du, dv, mag], i) => {
    at.set([u, v, du, dv], i * 4);
    weight[i] = mag;
    total += mag;
  });
  return { at, weight, count: kept.length, total };
}

/** How much edge weight `m` (plain picture → warped picture, 0–1) brings to level or upright, 0–1. */
function score(m: Mat3, edges: Edges, outWidth: number, outHeight: number): number {
  let sum = 0;
  const { at, weight, count } = edges;
  for (let i = 0; i < count; i++) {
    const u = at[i * 4];
    const v = at[i * 4 + 1];
    const du = at[i * 4 + 2] * 3;
    const dv = at[i * 4 + 3] * 3;
    const [px, py] = project(m, u, v);
    if (px < 0 || py < 0 || px > 1 || py > 1) continue;
    const [qx, qy] = project(m, u + du, v + dv);
    const angle = (Math.atan2((qy - py) * outHeight, (qx - px) * outWidth) * 180) / Math.PI;
    const tilt = ((((angle + 45) % 90) + 90) % 90) - 45;
    sum += weight[i] * Math.exp(-((tilt / SHARP) ** 2));
  }
  return sum / edges.total;
}

type Param = 'rotate' | 'vertical' | 'horizontal';
const RANGE: Record<Param, { min: number; max: number; coarse: number; fine: number }> = {
  rotate: { min: -10, max: 10, coarse: 0.5, fine: 0.05 },
  vertical: { min: -100, max: 100, coarse: 5, fine: 1 },
  horizontal: { min: -100, max: 100, coarse: 5, fine: 1 },
};
const PARAMS: Record<UprightMode, Param[]> = {
  level: ['rotate'],
  vertical: ['rotate', 'vertical'],
  auto: ['rotate', 'vertical'],
  full: ['rotate', 'vertical', 'horizontal'],
};

/**
 * Upright for a photograph whose brightness, turned and flipped as `frame`
 * says and otherwise plain, is `grey`. `width` and `height` are the
 * original's. Null when there aren't lines enough to go by.
 */
export function findUpright(
  grey: { grey: Float32Array; width: number; height: number },
  frame: { turns: QuarterTurns; flipH: boolean; flipV: boolean },
  width: number,
  height: number,
  mode: UprightMode,
): UprightResult | null {
  const edges = edgesOf(grey.grey, grey.width, grey.height);
  if (!edges) return null;
  const geometry: Geometry = { crop: { ...FULL_CROP }, angle: 0, ...frame };
  const toCentred = sourceMapping(geometry, NO_WARP, width, height).outToCentred;
  const back = invert3(toCentred);
  const out = outputSize(geometry, width, height);
  const warp: Warp = { ...NO_WARP };
  const scoreOf = (w: Warp) =>
    score(mul3(back, mul3(warpMatrix(w), toCentred)), edges, out.width, out.height) * (1 - TILT_COST.vertical * Math.abs(w.vertical) - TILT_COST.horizontal * Math.abs(w.horizontal));
  let best = scoreOf(warp);
  const start = best;
  const params = PARAMS[mode];
  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const param of params) {
      const range = RANGE[param];
      const tryRange = (from: number, to: number, step: number) => {
        let pick = warp[param];
        for (let value = from; value <= to + 1e-9; value += step) {
          const rounded = Number(value.toFixed(2));
          const s = scoreOf({ ...warp, [param]: rounded });
          if (s > best + 1e-6) {
            best = s;
            pick = rounded;
          }
        }
        if (pick !== warp[param]) moved = true;
        warp[param] = pick;
      };
      tryRange(range.min, range.max, range.coarse);
      tryRange(Math.max(range.min, warp[param] - range.coarse), Math.min(range.max, warp[param] + range.coarse), range.fine);
    }
    if (!moved) break;
  }
  // Too few edges come anywhere near level or upright: nothing worth going by.
  if (best < 0.03 && best <= start + 1e-4) return null;
  if (mode === 'auto') warp.vertical = Math.round(warp.vertical * 0.7);
  const result = { rotate: Number(warp.rotate.toFixed(1)), vertical: Math.round(warp.vertical), horizontal: Math.round(warp.horizontal) };
  return { ...result, scale: fillScale(geometry, { ...NO_WARP, ...result }, width, height) };
}

/**
 * The smallest PerspectiveScale (100–150) at which the warped picture still
 * covers its whole frame, so no empty corners show.
 */
export function fillScale(geometry: Geometry, warp: Warp, width: number, height: number): number {
  const covers = (scale: number) => {
    const mapping = sourceMapping(geometry, { ...warp, scale }, width, height);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      for (const [u, v] of [
        [t, 0],
        [t, 1],
        [0, t],
        [1, t],
      ]) {
        const [x, y] = sourcePoint(mapping, u, v);
        if (!(x >= -1e-4 && y >= -1e-4 && x <= 1 + 1e-4 && y <= 1 + 1e-4)) return false;
      }
    }
    return true;
  };
  if (covers(100)) return 100;
  if (!covers(150)) return 150;
  let lo = 100;
  let hi = 150;
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2;
    if (covers(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi);
}
