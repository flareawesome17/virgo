/**
 * Where each pixel of an edit comes from.
 *
 * Turns and flips give the photograph a new frame (a portrait turned once is
 * landscape). Straighten rotates the picture inside that frame about its
 * centre, and the crop is a rectangle in the frame. So for any point of the
 * finished picture there is one point of the original it shows, and that
 * mapping is affine: one 3×3 matrix the shader multiplies by.
 *
 * Coordinates are 0–1 with y down, the way the photograph is stored.
 */
import type { CropAspect, CropRect, QuarterTurns } from './recipe';
import { lensOutput, lensSource, type LensWarp } from './lens';

/**
 * Width over height for a fixed aspect, turned to match the picture: 4:5 is
 * tall on a portrait and wide on a landscape, as in other editors. Null for
 * 'free'.
 */
export function aspectRatio(aspect: CropAspect, originalRatio: number, portrait: boolean): number | null {
  if (aspect === 'free') return null;
  if (aspect === 'original') return portrait ? Math.min(originalRatio, 1 / originalRatio) : Math.max(originalRatio, 1 / originalRatio);
  const [a, b] = aspect.split(':').map(Number);
  const wide = Math.max(a, b) / Math.min(a, b);
  return portrait ? 1 / wide : wide;
}

/** The photograph's width and height after its quarter turns. */
export function turnedSize(width: number, height: number, turns: QuarterTurns): { width: number; height: number } {
  return turns % 2 === 0 ? { width, height } : { width: height, height: width };
}

/** x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const IDENTITY: Affine = Object.freeze({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });

/** `outer` after `inner`: the point goes through `inner` first. */
export function compose(outer: Affine, inner: Affine): Affine {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

export function apply(m: Affine, x: number, y: number): [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

function scale(sx: number, sy: number): Affine {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

function translate(tx: number, ty: number): Affine {
  return { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
}

/** Rotation by `radians`, clockwise on screen (y points down). */
function rotate(radians: number): Affine {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

/** Column-major, for uniformMatrix3fv. */
export function toMat3(m: Affine): Float32Array {
  return new Float32Array([m.a, m.b, 0, m.c, m.d, 0, m.e, m.f, 1]);
}

export interface Geometry {
  crop: CropRect;
  /** Degrees, clockwise. */
  angle: number;
  turns: QuarterTurns;
  flipH: boolean;
  flipV: boolean;
}

/**
 * From the turned frame (0–1) to the original photograph (0–1).
 *
 * Flips are applied in the turned frame, so "flip horizontal" always flips
 * the picture as it is seen, whichever way it has been turned.
 */
function frameToSource(geometry: Pick<Geometry, 'turns' | 'flipH' | 'flipV'>): Affine {
  const flip: Affine = {
    a: geometry.flipH ? -1 : 1,
    b: 0,
    c: 0,
    d: geometry.flipV ? -1 : 1,
    e: geometry.flipH ? 1 : 0,
    f: geometry.flipV ? 1 : 0,
  };
  // A quarter turn clockwise puts the original's top-left at the frame's
  // top-right, so a frame point (u, v) shows the original's (v, 1 - u).
  const turn: Affine = [
    IDENTITY,
    { a: 0, b: -1, c: 1, d: 0, e: 0, f: 1 },
    { a: -1, b: 0, c: 0, d: -1, e: 1, f: 1 },
    { a: 0, b: 1, c: -1, d: 0, e: 1, f: 0 },
  ][geometry.turns];
  return compose(turn, flip);
}

/**
 * From the frame in pixels to the frame in pixels before straightening:
 * the picture is drawn turned by `angle`, so a point is looked up turned back.
 */
function unstraighten(angle: number, width: number, height: number): Affine {
  const radians = (-angle * Math.PI) / 180;
  return compose(translate(width / 2, height / 2), compose(rotate(radians), translate(-width / 2, -height / 2)));
}

/**
 * The matrix the shader uses: from the finished picture (0–1) to the
 * original (0–1).
 *
 * `width` and `height` are the original's, before turns.
 */
export function outputToSource(geometry: Geometry, width: number, height: number): Affine {
  const frame = turnedSize(width, height, geometry.turns);
  const { crop } = geometry;
  const outputToFramePx: Affine = {
    a: crop.w * frame.width,
    b: 0,
    c: 0,
    d: crop.h * frame.height,
    e: crop.x * frame.width,
    f: crop.y * frame.height,
  };
  const straightened = compose(unstraighten(geometry.angle, frame.width, frame.height), outputToFramePx);
  const frameUv = compose(scale(1 / frame.width, 1 / frame.height), straightened);
  return compose(frameToSource(geometry), frameUv);
}

// ---------------------------------------------------------------- transform

/**
 * Geometry's perspective sliders and Optics' distortion, as numbers the
 * drawing uses. Camera Raw's own ranges: Vertical, Horizontal, Aspect and the
 * offsets -100 to 100, Rotate ±10°, Scale 50–150 %, Distortion -100 to 100.
 */
export interface Warp {
  vertical: number;
  horizontal: number;
  rotate: number;
  aspect: number;
  scale: number;
  x: number;
  y: number;
  distortion: number;
}

export const NO_WARP: Warp = Object.freeze({ vertical: 0, horizontal: 0, rotate: 0, aspect: 0, scale: 100, x: 0, y: 0, distortion: 0 });

type Settings = Record<string, unknown>;

function warpNumber(crs: Settings, name: string, start: number): number {
  const value = crs[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : start;
}

export function warpFrom(crs: Settings): Warp {
  return {
    vertical: warpNumber(crs, 'PerspectiveVertical', 0),
    horizontal: warpNumber(crs, 'PerspectiveHorizontal', 0),
    rotate: warpNumber(crs, 'PerspectiveRotate', 0),
    aspect: warpNumber(crs, 'PerspectiveAspect', 0),
    scale: warpNumber(crs, 'PerspectiveScale', 100),
    x: warpNumber(crs, 'PerspectiveX', 0),
    y: warpNumber(crs, 'PerspectiveY', 0),
    distortion: warpNumber(crs, 'LensManualDistortionAmount', 0),
  };
}

/** Row-major 3×3: [a, b, c, d, e, f, g, h, i]; a point is (x, y, 1). */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

function fromAffine(m: Affine): Mat3 {
  return [m.a, m.c, m.e, m.b, m.d, m.f, 0, 0, 1];
}

export function mul3(p: Mat3, q: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += p[r * 3 + k] * q[k * 3 + c];
  return out;
}

export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const k = 1 / det;
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ];
}

export function project(m: Mat3, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** Column-major, for uniformMatrix3fv. */
export function mat3ToGl(m: Mat3): Float32Array {
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

/** How far ±100 Vertical or Horizontal tilts the picture. */
const KEYSTONE = 0.4;
/** How far ±100 Distortion bends the corners, as a share of their distance. */
const BARREL = 0.3;

/**
 * Where the picture's points go when transformed, in centred units (the
 * frame's centre at 0, its longer half-side 1): tilt, rotate, stretch,
 * scale, then move. Negative Vertical widens the top, which is what
 * straightens a building photographed from below.
 */
export function warpMatrix(warp: Warp): Mat3 {
  const kv = (warp.vertical / 100) * KEYSTONE;
  const kh = (warp.horizontal / 100) * KEYSTONE;
  // w = 1 − kh·x − kv·y: where w < 1 the picture is spread wider. With y
  // down, Vertical −100 gives the top (y = −1) w = 0.6.
  const keystone: Mat3 = [1, 0, 0, 0, 1, 0, -kh, -kv, 1];
  const radians = (warp.rotate * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rotation: Mat3 = [cos, -sin, 0, sin, cos, 0, 0, 0, 1];
  const stretch = 2 ** ((warp.aspect / 100) * 0.5);
  const aspect: Mat3 = [stretch, 0, 0, 0, 1 / stretch, 0, 0, 0, 1];
  const k = warp.scale / 100;
  const scaling: Mat3 = [k, 0, 0, 0, k, 0, 0, 0, 1];
  const move: Mat3 = [1, 0, (warp.x / 100) * 0.5, 0, 1, (warp.y / 100) * 0.5, 0, 0, 1];
  return mul3(move, mul3(scaling, mul3(aspect, mul3(rotation, keystone))));
}

export function warpInUse(warp: Warp): boolean {
  return (
    warp.vertical !== 0 ||
    warp.horizontal !== 0 ||
    warp.rotate !== 0 ||
    warp.aspect !== 0 ||
    warp.scale !== 100 ||
    warp.x !== 0 ||
    warp.y !== 0 ||
    warp.distortion !== 0
  );
}

/**
 * Everything the shader needs to find a finished pixel's source:
 *
 *   outToCentred  finished picture (0–1) → the frame in centred units, before
 *                 the transform (projective, so divide by the third term)
 *   then Distortion, radially, about the centre
 *   then the lens profile (lens.ts), radially too
 *   centredToSource  → the original photograph (0–1)
 *
 * `half` is the frame's half width and height in centred units, so the
 * corners sit at length(half).
 */
export interface SourceMapping {
  outToCentred: Mat3;
  centredToSource: Mat3;
  half: [number, number];
  /** Distortion's strength: r → r · (1 − barrel · (r / corner)²). */
  barrel: number;
  /** The lens profile's correction, or null. */
  lens: LensWarp | null;
}

export function sourceMapping(geometry: Geometry, warp: Warp, width: number, height: number, lens: LensWarp | null = null): SourceMapping {
  const frame = turnedSize(width, height, geometry.turns);
  const { crop } = geometry;
  const outputToFramePx: Affine = {
    a: crop.w * frame.width,
    b: 0,
    c: 0,
    d: crop.h * frame.height,
    e: crop.x * frame.width,
    f: crop.y * frame.height,
  };
  const straightened = compose(unstraighten(geometry.angle, frame.width, frame.height), outputToFramePx);
  const radius = Math.max(frame.width, frame.height) / 2;
  const toCentred = compose(scale(1 / radius, 1 / radius), translate(-frame.width / 2, -frame.height / 2));
  const fromCentred = compose(translate(frame.width / 2, frame.height / 2), scale(radius, radius));
  const outToCentred = mul3(invert3(warpMatrix(warp)), fromAffine(compose(toCentred, straightened)));
  const centredToSource = fromAffine(compose(frameToSource(geometry), compose(scale(1 / frame.width, 1 / frame.height), fromCentred)));
  return {
    outToCentred,
    centredToSource,
    half: [frame.width / 2 / radius, frame.height / 2 / radius],
    barrel: (warp.distortion / 100) * BARREL,
    lens,
  };
}

/** The original's point (0–1) that a finished picture's point shows, as the shader finds it. */
export function sourcePoint(mapping: SourceMapping, u: number, v: number): [number, number] {
  let [x, y] = project(mapping.outToCentred, u, v);
  if (mapping.barrel !== 0) {
    const corner2 = mapping.half[0] ** 2 + mapping.half[1] ** 2;
    const factor = 1 - mapping.barrel * ((x * x + y * y) / corner2);
    x *= factor;
    y *= factor;
  }
  if (mapping.lens) [x, y] = lensSource(mapping.lens, x, y);
  return project(mapping.centredToSource, x, y);
}

/**
 * The finished picture's point (0–1) that shows the original's point (x, y):
 * sourcePoint backwards, for drawing a mask's handles where its shape is.
 * Null when that point is not on the picture's plane.
 */
export function outputPoint(mapping: SourceMapping, x: number, y: number): [number, number] | null {
  let [px, py] = project(invert3(mapping.centredToSource), x, y);
  if (mapping.lens) {
    const back = lensOutput(mapping.lens, px, py);
    if (!back) return null;
    [px, py] = back;
  }
  if (mapping.barrel !== 0) {
    // r · (1 − k r²) = target, solved for r by Newton's method from r = target.
    const corner2 = mapping.half[0] ** 2 + mapping.half[1] ** 2;
    const k = mapping.barrel / corner2;
    const target = Math.hypot(px, py);
    if (target > 1e-9) {
      let r = target;
      for (let i = 0; i < 12; i++) {
        const f = r * (1 - k * r * r) - target;
        const slope = 1 - 3 * k * r * r;
        if (Math.abs(slope) < 1e-6) break;
        r -= f / slope;
      }
      px *= r / target;
      py *= r / target;
    }
  }
  const back = invert3(mapping.outToCentred);
  const w = back[6] * px + back[7] * py + back[8];
  if (!(Math.abs(w) > 1e-9)) return null;
  const point = project(back, px, py);
  // The point must come back through the forward map's own side of the plane.
  const forward = mapping.outToCentred;
  if (forward[6] * point[0] + forward[7] * point[1] + forward[8] <= 0) return null;
  return point;
}

/** Whether every corner of `crop` falls on the picture once straightened. */
export function cropFits(crop: CropRect, angle: number, frameWidth: number, frameHeight: number): boolean {
  const back = unstraighten(angle, frameWidth, frameHeight);
  const corners: [number, number][] = [
    [crop.x, crop.y],
    [crop.x + crop.w, crop.y],
    [crop.x, crop.y + crop.h],
    [crop.x + crop.w, crop.y + crop.h],
  ];
  const slack = 1e-6;
  return corners.every(([u, v]) => {
    const [x, y] = apply(back, u * frameWidth, v * frameHeight);
    return x >= -slack && y >= -slack && x <= frameWidth + slack && y <= frameHeight + slack;
  });
}

function scaledAbout(crop: CropRect, factor: number, cx: number, cy: number): CropRect {
  const w = crop.w * factor;
  const h = crop.h * factor;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/**
 * `crop` made to fit the straightened picture: shrunk about its centre (its
 * shape kept) until no corner shows the empty space a rotation leaves, and
 * its centre pulled in first if even a point there would show it.
 */
export function fitCrop(crop: CropRect, angle: number, frameWidth: number, frameHeight: number): CropRect {
  let cx = crop.x + crop.w / 2;
  let cy = crop.y + crop.h / 2;
  const point = { x: cx, y: cy, w: 0, h: 0 };
  if (!cropFits(point, angle, frameWidth, frameHeight)) {
    // Walk the centre toward the middle until it is on the picture.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const t = (lo + hi) / 2;
      const px = cx + (0.5 - cx) * t;
      const py = cy + (0.5 - cy) * t;
      if (cropFits({ x: px, y: py, w: 0, h: 0 }, angle, frameWidth, frameHeight)) hi = t;
      else lo = t;
    }
    cx += (0.5 - cx) * hi;
    cy += (0.5 - cy) * hi;
  }
  const centred = scaledAbout(crop, 1, cx, cy);
  if (cropFits(centred, angle, frameWidth, frameHeight)) return clampToFrame(centred);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const t = (lo + hi) / 2;
    if (cropFits(scaledAbout(crop, t, cx, cy), angle, frameWidth, frameHeight)) lo = t;
    else hi = t;
  }
  return clampToFrame(scaledAbout(crop, lo, cx, cy));
}

function clampToFrame(crop: CropRect): CropRect {
  const w = Math.min(1, Math.max(0.01, crop.w));
  const h = Math.min(1, Math.max(0.01, crop.h));
  return {
    x: Math.min(1 - w, Math.max(0, crop.x)),
    y: Math.min(1 - h, Math.max(0, crop.y)),
    w,
    h,
  };
}

/**
 * The largest crop of `aspect` centred on the picture, fitted to the
 * straightened picture. Picking a shape in the crop panel starts from this.
 */
export function cropForAspect(
  aspect: CropAspect,
  angle: number,
  width: number,
  height: number,
  turns: QuarterTurns,
  /** The other way round from the picture: a wide crop of a tall picture. */
  swapped = false,
): CropRect {
  const frame = turnedSize(width, height, turns);
  const portrait = (frame.height > frame.width) !== swapped;
  const ratio = aspectRatio(aspect, frame.width / frame.height, portrait);
  let crop: CropRect = { x: 0, y: 0, w: 1, h: 1 };
  if (ratio !== null) {
    const frameRatio = frame.width / frame.height;
    if (ratio > frameRatio) {
      const h = frameRatio / ratio;
      crop = { x: 0, y: (1 - h) / 2, w: 1, h };
    } else {
      const w = ratio / frameRatio;
      crop = { x: (1 - w) / 2, y: 0, w, h: 1 };
    }
  }
  return fitCrop(crop, angle, frame.width, frame.height);
}

/** The finished picture's size in pixels of the original. */
export function outputSize(geometry: Geometry, width: number, height: number): { width: number; height: number } {
  const frame = turnedSize(width, height, geometry.turns);
  return {
    width: Math.max(1, Math.round(geometry.crop.w * frame.width)),
    height: Math.max(1, Math.round(geometry.crop.h * frame.height)),
  };
}

/** A crop in the turned frame, carried through one more quarter turn clockwise. */
export function turnCrop(crop: CropRect): CropRect {
  return { x: 1 - crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w };
}

export function flipCrop(crop: CropRect, horizontal: boolean): CropRect {
  return horizontal ? { ...crop, x: 1 - crop.x - crop.w } : { ...crop, y: 1 - crop.y - crop.h };
}
