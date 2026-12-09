/**
 * Remove: spots healed or cloned away (board 182).
 *
 * A spot is a dot or a short painted stroke over something unwanted (sensor
 * dust, a blemish, a stray wire) with a second place on the photograph to
 * take pixels from: the source, `dx`/`dy` away. Clone copies the source
 * exactly. Heal copies its texture but takes its colour and brightness from
 * the ring around the spot, so the patch disappears into what is around it.
 *
 * Spots sit on the original photograph (0–1 of its width and height, before
 * any crop or turn), like masks, and are drawn in order, so a later spot may
 * take from an earlier one. The engine applies them to the photograph itself
 * before anything else (engine.ts, `retouch`).
 */

import { newId, packPoints, unpackPoints } from './masks';

export type SpotKind = 'heal' | 'clone';

export interface Spot {
  id: string;
  kind: SpotKind;
  /** The dot or stroke, packed (see packPoints): one point for a dot, up to MAX_SPOT_POINTS for a stroke. */
  points: string;
  /** Radius, a fraction of the photograph's longer side. */
  size: number;
  /** 0 hard edge to 100 soft. */
  feather: number;
  /** 1–100. */
  opacity: number;
  /** Where the source is, from the spot: 0–1 of the width and height. */
  dx: number;
  dy: number;
}

export const MAX_SPOTS = 150;
export const MAX_SPOT_POINTS = 64;
export const SPOT_SIZE = { min: 0.002, max: 0.15 };
export const SPOT_DEFAULTS = { kind: 'heal' as SpotKind, size: 0.012, feather: 50, opacity: 100 };

/** The brush's sliders, as the panel shows them: size in the panel's 1–100 steps. */
export const SPOT_SIZE_STEPS = 100;

/** The panel's Size (1–100) as a radius, and back; finer at the small end, where dust is. */
export function sizeFromSteps(steps: number): number {
  const t = Math.min(1, Math.max(0, (steps - 1) / (SPOT_SIZE_STEPS - 1)));
  return SPOT_SIZE.min * Math.pow(SPOT_SIZE.max / SPOT_SIZE.min, t);
}

export function stepsFromSize(size: number): number {
  const t = Math.log(Math.min(SPOT_SIZE.max, Math.max(SPOT_SIZE.min, size)) / SPOT_SIZE.min) / Math.log(SPOT_SIZE.max / SPOT_SIZE.min);
  return Math.round(1 + t * (SPOT_SIZE_STEPS - 1));
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const round = (v: number, places = 5) => Number(v.toFixed(places));
/** Packed text for MAX_SPOT_POINTS points: 4 bytes a point, base64. */
const MAX_POINTS_TEXT = Math.ceil((MAX_SPOT_POINTS * 4) / 3) * 4;

function spotFrom(value: unknown): Spot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.points !== 'string' || !raw.points || raw.points.length > MAX_POINTS_TEXT) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(raw.points)) return null;
  if (unpackPoints(raw.points).length < 2) return null;
  return {
    id: typeof raw.id === 'string' && /^[a-z0-9]{1,16}$/i.test(raw.id) ? raw.id : newId(),
    kind: raw.kind === 'clone' ? 'clone' : 'heal',
    points: raw.points,
    size: round(clamp(num(raw.size, SPOT_DEFAULTS.size), SPOT_SIZE.min, SPOT_SIZE.max)),
    feather: Math.round(clamp(num(raw.feather, SPOT_DEFAULTS.feather), 0, 100)),
    opacity: Math.round(clamp(num(raw.opacity, SPOT_DEFAULTS.opacity), 1, 100)),
    dx: round(clamp(num(raw.dx, 0.05), -1, 1)),
    dy: round(clamp(num(raw.dy, 0), -1, 1)),
  };
}

/** Spots from anywhere: capped, clamped, and the unreadable dropped. */
export function normaliseSpots(value: unknown): Spot[] {
  if (!Array.isArray(value)) return [];
  const spots: Spot[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (spots.length >= MAX_SPOTS) break;
    const spot = spotFrom(item);
    if (!spot) continue;
    while (ids.has(spot.id)) spot.id = newId();
    ids.add(spot.id);
    spots.push(spot);
  }
  return spots;
}

export function sameSpots(a: readonly Spot[], b: readonly Spot[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** A key that changes whenever the spots would draw differently. */
export function spotsKey(spots: readonly Spot[]): string {
  return spots.length ? JSON.stringify(spots) : '';
}

export function spotPoints(spot: Pick<Spot, 'points'>): number[] {
  return unpackPoints(spot.points);
}

export function isStroke(spot: Pick<Spot, 'points'>): boolean {
  return unpackPoints(spot.points).length > 2;
}

/** What the list calls a spot: "Spot 3 · Heal", "Stroke 4 · Clone". */
export function spotName(spots: readonly Spot[], index: number): string {
  const spot = spots[index];
  return `${isStroke(spot) ? 'Stroke' : 'Spot'} ${index + 1} · ${spot.kind === 'heal' ? 'Heal' : 'Clone'}`;
}

/**
 * A painted stroke made light enough to keep: points closer than a third of
 * the brush are dropped, then every other one until it fits. `points` are
 * 0–1 of the width and height; `aspect` is width over height.
 */
export function simplifyStroke(points: readonly number[], size: number, aspect: number): number[] {
  if (points.length <= 2) return points.slice(0, 2);
  const long = Math.max(aspect, 1);
  const sx = aspect / long;
  const sy = 1 / long;
  const gap = size / 3;
  const kept = [points[0], points[1]];
  for (let i = 2; i < points.length; i += 2) {
    const lx = kept[kept.length - 2];
    const ly = kept[kept.length - 1];
    if (Math.hypot((points[i] - lx) * sx, (points[i + 1] - ly) * sy) >= gap) kept.push(points[i], points[i + 1]);
  }
  const lastX = points[points.length - 2];
  const lastY = points[points.length - 1];
  if (kept[kept.length - 2] !== lastX || kept[kept.length - 1] !== lastY) kept.push(lastX, lastY);
  let result = kept;
  while (result.length / 2 > MAX_SPOT_POINTS) {
    const thinner: number[] = [];
    for (let i = 0; i < result.length; i += 4) thinner.push(result[i], result[i + 1]);
    if (thinner[thinner.length - 2] !== lastX || thinner[thinner.length - 1] !== lastY) thinner.push(lastX, lastY);
    result = thinner;
  }
  return result;
}

/** A new spot from a click or a stroke; the source comes from findSources. */
export function makeSpot(points: readonly number[], brush: Pick<Spot, 'kind' | 'size' | 'feather' | 'opacity'>, aspect: number): Spot {
  return {
    id: newId(),
    kind: brush.kind,
    points: packPoints(simplifyStroke(points, brush.size, aspect)),
    size: brush.size,
    feather: brush.feather,
    opacity: brush.opacity,
    dx: 0,
    dy: 0,
  };
}

/** The box a spot covers, with its source: 0–1, [x0, y0, x1, y1]. */
export function spotBounds(spot: Spot, aspect: number, withSource = true): [number, number, number, number] {
  const points = spotPoints(spot);
  const long = Math.max(aspect, 1);
  const rx = (spot.size * long) / aspect;
  const ry = spot.size * long;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    for (const [ox, oy] of withSource ? [[0, 0], [spot.dx, spot.dy]] : [[0, 0]]) {
      x0 = Math.min(x0, points[i] + ox - rx);
      x1 = Math.max(x1, points[i] + ox + rx);
      y0 = Math.min(y0, points[i + 1] + oy - ry);
      y1 = Math.max(y1, points[i + 1] + oy + ry);
    }
  }
  return [x0, y0, x1, y1];
}

/** Moves a whole spot: its points by (mx, my), its source staying where it was if `keepSource`. */
export function moveSpot(spot: Spot, mx: number, my: number, keepSource: boolean): Spot {
  const points = spotPoints(spot).map((v, i) => v + (i % 2 === 0 ? mx : my));
  return {
    ...spot,
    points: packPoints(points),
    dx: keepSource ? round(clamp(spot.dx - mx, -1, 1)) : spot.dx,
    dy: keepSource ? round(clamp(spot.dy - my, -1, 1)) : spot.dy,
  };
}

// ---------------------------------------------------------------- source

export interface Pixels {
  /** RGBA, top row first. */
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

export interface SourceChoice {
  /** Offset in pixels of `pixels`. */
  ox: number;
  oy: number;
  cost: number;
}

/**
 * Where a spot could take its pixels from, best first.
 *
 * Tries places all round the spot, a little past where the two would touch,
 * and scores each by how well the ring around the source matches the ring
 * around the spot (so the patch looks like what it replaces) and by how even
 * the source is inside (so it doesn't bring dust or an edge of its own).
 * `points` and `radius` are in pixels of `pixels`.
 */
export function findSources(pixels: Pixels, points: readonly number[], radius: number): SourceChoice[] {
  const { data, width, height } = pixels;
  const r = Math.max(1, radius);
  const at = (x: number, y: number, out: number[]) => {
    const i = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4;
    out[0] = data[i];
    out[1] = data[i + 1];
    out[2] = data[i + 2];
  };
  const inside = (x: number, y: number, grow: number) => {
    for (let i = 0; i < points.length; i += 2) if (Math.hypot(x - points[i], y - points[i + 1]) < r * grow) return true;
    return false;
  };

  // The ring just outside the spot, and points inside it: no more than a few hundred of each.
  const ring: number[] = [];
  const fill: number[] = [];
  const stride = Math.max(1, Math.ceil(points.length / 2 / 24)) * 2;
  for (let i = 0; i < points.length; i += stride) {
    const px = points[i];
    const py = points[i + 1];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = px + Math.cos(a) * r * 1.35;
      const y = py + Math.sin(a) * r * 1.35;
      if (!inside(x, y, 1.2)) ring.push(x, y);
      fill.push(px + Math.cos(a) * r * 0.6, py + Math.sin(a) * r * 0.6);
    }
    fill.push(px, py);
  }
  if (!ring.length) return [];
  const want: number[] = [];
  const c: number[] = [0, 0, 0];
  for (let i = 0; i < ring.length; i += 2) {
    at(ring[i], ring[i + 1], c);
    want.push(c[0], c[1], c[2]);
  }

  const choices: SourceChoice[] = [];
  const s: number[] = [0, 0, 0];
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    // How far the shape reaches along this direction: the source must clear it.
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      const d = points[i] * ux + points[i + 1] * uy;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    for (const extra of [2.3, 3.2, 4.5]) {
      const dist = hi - lo + r * extra;
      const ox = ux * dist;
      const oy = uy * dist;
      let fits = true;
      for (let i = 0; i < points.length && fits; i += 2) {
        const x = points[i] + ox;
        const y = points[i + 1] + oy;
        fits = x - r * 1.4 >= 0 && y - r * 1.4 >= 0 && x + r * 1.4 <= width - 1 && y + r * 1.4 <= height - 1;
      }
      if (!fits) continue;
      let ringCost = 0;
      for (let i = 0, j = 0; i < ring.length; i += 2, j += 3) {
        at(ring[i] + ox, ring[i + 1] + oy, s);
        ringCost += (s[0] - want[j]) ** 2 + (s[1] - want[j + 1]) ** 2 + (s[2] - want[j + 2]) ** 2;
      }
      ringCost /= ring.length / 2;
      let mean = 0;
      let sq = 0;
      for (let i = 0; i < fill.length; i += 2) {
        at(fill[i] + ox, fill[i + 1] + oy, s);
        const l = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
        mean += l;
        sq += l * l;
      }
      const n = fill.length / 2;
      mean /= n;
      const variance = Math.max(0, sq / n - mean * mean);
      // A little in favour of near: texture changes across a photograph.
      const cost = ringCost + variance * 1.5 + (dist / r) * 6;
      choices.push({ ox, oy, cost });
    }
  }
  choices.sort((p, q) => p.cost - q.cost);
  // Keep the best of each direction, so "New source" moves somewhere new.
  const kept: SourceChoice[] = [];
  for (const choice of choices) {
    if (kept.some((k) => Math.hypot(k.ox - choice.ox, k.oy - choice.oy) < r * 1.5)) continue;
    kept.push(choice);
  }
  return kept;
}

// ---------------------------------------------------------------- history

/** What the history list calls a change to the spots. */
export function describeSpotChange(before: readonly Spot[], after: readonly Spot[]): string {
  if (after.length > before.length) {
    if (after.length - before.length > 1) return 'Paste spots';
    const added = after.find((s) => !before.some((b) => b.id === s.id));
    return added ? `${added.kind === 'heal' ? 'Heal' : 'Clone'} a ${isStroke(added) ? 'stroke' : 'spot'}` : 'New spot';
  }
  if (after.length < before.length) return after.length === 0 ? 'Remove all spots' : 'Delete a spot';
  const changed = after.filter((s, i) => JSON.stringify(s) !== JSON.stringify(before[i]));
  if (changed.length !== 1) return 'Spots';
  const b = changed[0];
  const a = before[after.indexOf(b)];
  if (a.id !== b.id) return 'Spots';
  if (a.kind !== b.kind) return `Spot: ${b.kind === 'heal' ? 'heal' : 'clone'}`;
  if (a.points !== b.points) return 'Move a spot';
  if (a.dx !== b.dx || a.dy !== b.dy) return 'Spot source';
  if (a.size !== b.size) return 'Spot size';
  if (a.feather !== b.feather) return `Spot feather ${b.feather}`;
  if (a.opacity !== b.opacity) return `Spot opacity ${b.opacity}`;
  return 'Spots';
}

/** The part of the photograph findSources looks through for `spot`: far enough round it for every place it tries. */
export function searchBox(spot: Spot, aspect: number): [number, number, number, number] {
  const [x0, y0, x1, y1] = spotBounds(spot, aspect, false);
  const long = Math.max(aspect, 1);
  const gx = x1 - x0 + ((spot.size * long) / aspect) * 5;
  const gy = y1 - y0 + spot.size * long * 5;
  return [x0 - gx, y0 - gy, x1 + gx, y1 + gy];
}

/**
 * findSources on part of the photograph read back from the engine (`left`,
 * `top` within a picture `width` × `height`), as offsets 0–1 of the photograph.
 */
export function sourcesIn(region: { pixels: Pixels; left: number; top: number; width: number; height: number }, spot: Spot): [number, number][] {
  const points = spotPoints(spot);
  const px: number[] = [];
  for (let i = 0; i < points.length; i += 2) px.push(points[i] * region.width - region.left, points[i + 1] * region.height - region.top);
  const radius = spot.size * Math.max(region.width, region.height);
  return findSources(region.pixels, px, radius).map((c) => [round(c.ox / region.width), round(c.oy / region.height)]);
}

/** A source when none could be scored: beside the spot, on whichever side has room. */
export function fallbackSource(spot: Spot, aspect: number): [number, number] {
  const [x0, , x1] = spotBounds(spot, aspect, false);
  const shift = (x1 - x0) * 1.25;
  return [round(x1 + shift <= 1 ? shift : -shift), 0];
}
