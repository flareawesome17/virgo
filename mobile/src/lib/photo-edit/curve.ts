/**
 * Tone curves, baked into a table the shader looks up.
 *
 * The parametric curve (Highlights, Lights, Darks, Shadows and the three
 * splits) bends the straight line region by region; the point curve then
 * goes through its points, smoothly and never turning back on itself; and
 * the red, green and blue curves act on each channel after that. All of it
 * becomes one table: for each input level, the red, green and blue output.
 */
import { CURVE_KEYS, crsCurve, crsNumber, type CurveKey } from './crs';
import type { CrsSettings } from './recipe';

/** Entries in the baked table. */
export const CURVE_SIZE = 1024;

/**
 * A smooth curve through `points` ([x0, y0, x1, y1…] on 0–255) that never
 * dips between two rising points: Fritsch–Carlson monotone cubic, so a
 * curve dragged into an S keeps its order of tones.
 */
export function pointCurve(points: readonly number[]): (x: number) => number {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    xs.push(points[i] / 255);
    ys.push(points[i + 1] / 255);
  }
  const n = xs.length;
  if (n < 2) return (x) => x;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) slopes.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  const tangents: number[] = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const a = tangents[i] / slopes[i];
    const b = tangents[i + 1] / slopes[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      tangents[i] = t * a * slopes[i];
      tangents[i + 1] = t * b * slopes[i];
    }
  }
  return (x: number) => {
    // Flat past the end points, the way Lightroom draws them.
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * tangents[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * tangents[i + 1]
    );
  };
}

/** The parametric curve's sliders; zero everywhere is the straight line. */
export interface Parametric {
  shadows: number;
  darks: number;
  lights: number;
  highlights: number;
  /** 0–100, left to right. */
  shadowSplit: number;
  midtoneSplit: number;
  highlightSplit: number;
}

export function parametricFrom(crs: CrsSettings): Parametric {
  return {
    shadows: crsNumber(crs, 'ParametricShadows'),
    darks: crsNumber(crs, 'ParametricDarks'),
    lights: crsNumber(crs, 'ParametricLights'),
    highlights: crsNumber(crs, 'ParametricHighlights'),
    shadowSplit: crsNumber(crs, 'ParametricShadowSplit'),
    midtoneSplit: crsNumber(crs, 'ParametricMidtoneSplit'),
    highlightSplit: crsNumber(crs, 'ParametricHighlightSplit'),
  };
}

/** How far a region's slider at ±100 moves the line, as a share of the range. */
const PARAMETRIC_REACH = 0.22;

/** A smooth hump over [from, to], reaching a little past both ends. */
function hump(x: number, from: number, to: number): number {
  const centre = (from + to) / 2;
  const half = ((to - from) / 2) * 1.35;
  const d = Math.abs(x - centre) / Math.max(1e-6, half);
  if (d >= 1) return 0;
  const c = Math.cos((d * Math.PI) / 2);
  return c * c;
}

export function parametricCurve(p: Parametric): (x: number) => number {
  if (!p.shadows && !p.darks && !p.lights && !p.highlights) return (x) => x;
  const a = p.shadowSplit / 100;
  const b = Math.max(a, p.midtoneSplit / 100);
  const c = Math.max(b, p.highlightSplit / 100);
  return (x: number) => {
    let offset =
      (p.shadows / 100) * hump(x, -a * 0.3, a) +
      (p.darks / 100) * hump(x, a, b) +
      (p.lights / 100) * hump(x, b, c) +
      (p.highlights / 100) * hump(x, c, 1 + (1 - c) * 0.3);
    // The ends stay put: black is black and white is white.
    offset *= Math.min(1, x * 12) * Math.min(1, (1 - x) * 12);
    return Math.min(1, Math.max(0, x + offset * PARAMETRIC_REACH));
  };
}

function hasPoints(crs: CrsSettings, key: CurveKey): boolean {
  return Array.isArray(crs[key]);
}

/** Whether the recipe bends any curve at all. */
export function curvesInUse(crs: CrsSettings): boolean {
  const p = parametricFrom(crs);
  return CURVE_KEYS.some((key) => hasPoints(crs, key)) || Boolean(p.shadows || p.darks || p.lights || p.highlights);
}

/**
 * The whole curve as a table: CURVE_SIZE entries of red, green, blue and the
 * master alone, each 0–1. Input i is level i / (CURVE_SIZE - 1).
 */
export function bakeCurves(crs: CrsSettings): Float32Array {
  const parametric = parametricCurve(parametricFrom(crs));
  const master = pointCurve(crsCurve(crs, 'ToneCurvePV2012'));
  const channels = (['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'] as const).map((key) =>
    hasPoints(crs, key) ? pointCurve(crsCurve(crs, key)) : (x: number) => x,
  );
  const table = new Float32Array(CURVE_SIZE * 4);
  let floor = 0;
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = i / (CURVE_SIZE - 1);
    // Never falling, even where opposite region sliders meet.
    const m = Math.max(floor, master(parametric(x)));
    floor = m;
    table[i * 4] = channels[0](m);
    table[i * 4 + 1] = channels[1](m);
    table[i * 4 + 2] = channels[2](m);
    table[i * 4 + 3] = m;
  }
  return table;
}

/** The master curve alone, as an SVG path on a 100 × 100 box (y down). */
export function curvePath(fn: (x: number) => number, samples = 64): string {
  let d = '';
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    const y = Math.min(1, Math.max(0, fn(x)));
    d += `${i === 0 ? 'M' : 'L'}${(x * 100).toFixed(2)} ${(100 - y * 100).toFixed(2)}`;
  }
  return d;
}
