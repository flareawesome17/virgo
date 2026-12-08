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
