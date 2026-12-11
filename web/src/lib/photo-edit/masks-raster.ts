/**
 * A mask's shapes drawn into one layer the shader reads: red is what the
 * brushes, gradients and found parts add, green what they take away. In the
 * photograph's own coordinates, at MASK_EDGE pixels on its longer side.
 *
 * Canvas 2D does the drawing: its gradients and soft brush dabs are exactly
 * what these shapes are, a lasso is a filled outline blurred by its feather,
 * and a found subject or sky is a greyscale picture (a matte) scaled onto
 * the layer. Colour and brightness ranges depend on each pixel's colour, so
 * the shader works those out itself. A stroke with Auto Mask on depends on
 * the colours under it too; it is worked out here from the photo (a Guide).
 */
import {
  AUTO_FAR,
  AUTO_NEAR,
  dabAlpha,
  dabCentres,
  isDetected,
  isDrawn,
  lassoSigma,
  matteKeys,
  unpackPoints,
  type BrushPart,
  type DetectedPart,
  type LassoPart,
  type LinearPart,
  type Mask,
  type MaskPart,
  type RadialPart,
  type Stroke,
} from './masks';

/** A model's answer for one photo: white where it found the subject, sky, people or object. */
export interface MatteImage {
  /** Changes whenever the picture does, so layers drawn from it are drawn again. */
  id: string;
  image: CanvasImageSource;
  /** The model's answer as found, one byte a pixel, to save for the phone (matte-png.ts). */
  grey?: { data: Uint8Array; width: number; height: number };
}

/** The mattes found so far for the photo being edited, by name (see matteKeys). */
export type MatteSet = Partial<Record<string, MatteImage>>;

/** A matte a mask needs: its name, and for an object the box it is found in. */
export interface MatteRequest {
  key: string;
  box?: [number, number, number, number];
}

/** The photo's own colours for Auto Mask: gamma-encoded RGBA, upright, any size. */
export interface Guide {
  /** Changes whenever the photo does, so strokes worked out from it are worked out again. */
  id: string;
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export const MASK_EDGE = 1536;

type Canvas2D = HTMLCanvasElement | OffscreenCanvas;
type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(width: number, height: number): Canvas2D {
  return typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
}

function context(canvas: Canvas2D): Context2D {
  const ctx = canvas.getContext('2d') as Context2D | null;
  if (!ctx) throw new Error('This computer could not draw a mask.');
  return ctx;
}

/** The layer's size for a photograph of `width` × `height`. */
export function maskSize(width: number, height: number): { width: number; height: number } {
  const factor = MASK_EDGE / Math.max(width, height);
  return { width: Math.max(8, Math.round(width * factor)), height: Math.max(8, Math.round(height * factor)) };
}

/** Smoothstep as gradient stops, so falloffs ease in and out as Lightroom's do. */
function smoothStops(gradient: CanvasGradient, from: number, to: number): void {
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const s = t * t * (3 - 2 * t);
    const v = Math.round(255 * (from + (to - from) * s));
    gradient.addColorStop(t, `rgb(${v},${v},${v})`);
  }
}

const sprites = new Map<string, Canvas2D>();

/** A soft round dab, white or black, its edge as soft as `feather`. */
function sprite(feather: number, erase: boolean): Canvas2D {
  const key = `${Math.round(feather / 5) * 5}:${erase}`;
  let found = sprites.get(key);
  if (found) return found;
  const size = 128;
  found = makeCanvas(size, size);
  const ctx = context(found);
  const inner = Math.min(0.999, Math.max(0, 1 - feather / 100));
  const gradient = ctx.createRadialGradient(size / 2, size / 2, (inner * size) / 2, size / 2, size / 2, size / 2);
  const colour = erase ? '0,0,0' : '255,255,255';
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const a = 1 - t * t * (3 - 2 * t);
    gradient.addColorStop(t, `rgba(${colour},${a.toFixed(3)})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  sprites.set(key, found);
  return found;
}

function drawLinear(ctx: Context2D, part: LinearPart, width: number, height: number): void {
  const gradient = ctx.createLinearGradient(part.x0 * width, part.y0 * height, part.x1 * width, part.y1 * height);
  smoothStops(gradient, 1, 0);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function drawRadial(ctx: Context2D, part: RadialPart, width: number, height: number): void {
  const long = Math.max(width, height);
  ctx.save();
  ctx.translate(part.cx * width, part.cy * height);
  ctx.rotate(part.angle);
  ctx.scale(Math.max(1e-3, part.rx * long), Math.max(1e-3, part.ry * long));
  const inner = Math.min(0.999, Math.max(0, 1 - part.feather / 100));
  const gradient = ctx.createRadialGradient(0, 0, inner, 0, 0, 1);
  smoothStops(gradient, 1, 0);
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/** A box around a stroke's dabs, in whole pixels inside the layer; null if it misses the layer. */
function dabBox(centres: readonly number[], r: number, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < centres.length; i += 2) {
    x0 = Math.min(x0, centres[i]);
    x1 = Math.max(x1, centres[i]);
    y0 = Math.min(y0, centres[i + 1]);
    y1 = Math.max(y1, centres[i + 1]);
  }
  const x = Math.max(0, Math.floor(x0 - r));
  const y = Math.max(0, Math.floor(y0 - r));
  const right = Math.min(width, Math.ceil(x1 + r));
  const bottom = Math.min(height, Math.ceil(y1 + r));
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

let scratch: Canvas2D | null = null;

/** A clear canvas at least `w` × `h`, for one stroke at a time. */
function strokeCanvas(w: number, h: number): Canvas2D {
  if (!scratch || scratch.width < w || scratch.height < h) scratch = makeCanvas(Math.max(w, scratch?.width ?? 0), Math.max(h, scratch?.height ?? 0));
  context(scratch).clearRect(0, 0, w, h);
  return scratch;
}

const autoStrokes = new Map<string, Canvas2D>();

/**
 * How much of each pixel of `box` an Auto Mask stroke covers, 0–1: its dabs
 * (centres in a `width` × `height` layer), each kept to colours like the one
 * under its middle, as Lightroom's Auto Mask does.
 */
export function autoCover(
  stroke: Pick<Stroke, 'feather'>,
  centres: readonly number[],
  r: number,
  alpha: number,
  box: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
  guide: Pick<Guide, 'data' | 'width' | 'height'>,
): Float32Array {
  const { data, width: gw, height: gh } = guide;
  const sx = gw / width;
  const sy = gh / height;
  const at = (x: number, y: number) => (Math.min(gh - 1, Math.max(0, Math.floor(y * sy))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(x * sx)))) * 4;
  const cover = new Float32Array(box.w * box.h);
  const inner = Math.min(0.999, Math.max(0, 1 - stroke.feather / 100));
  const span = AUTO_FAR - AUTO_NEAR;
  for (let c = 0; c < centres.length; c += 2) {
    const cx = centres[c];
    const cy = centres[c + 1];
    const m = at(cx, cy);
    const r0 = data[m];
    const g0 = data[m + 1];
    const b0 = data[m + 2];
    const top = Math.max(box.y, Math.floor(cy - r));
    const bottom = Math.min(box.y + box.h, Math.ceil(cy + r));
    const left = Math.max(box.x, Math.floor(cx - r));
    const right = Math.min(box.x + box.w, Math.ceil(cx + r));
    for (let py = top; py < bottom; py++) {
      const dy = py + 0.5 - cy;
      for (let px = left; px < right; px++) {
        const dx = px + 0.5 - cx;
        const t = Math.sqrt(dx * dx + dy * dy) / r;
        if (t >= 1) continue;
        let f = 1;
        if (t > inner) {
          const s = (t - inner) / (1 - inner);
          f = 1 - s * s * (3 - 2 * s);
        }
        const p = at(px + 0.5, py + 0.5);
        const d = Math.sqrt(((data[p] - r0) ** 2 + (data[p + 1] - g0) ** 2 + (data[p + 2] - b0) ** 2) / 3) / 255;
        let w = 1;
        if (d >= AUTO_FAR) continue;
        if (d > AUTO_NEAR) {
          const s = (d - AUTO_NEAR) / span;
          w = 1 - s * s * (3 - 2 * s);
        }
        const k = (py - box.y) * box.w + (px - box.x);
        cover[k] += (1 - cover[k]) * alpha * f * w;
      }
    }
  }
  return cover;
}

/** An Auto Mask stroke drawn: white (or black, erasing) with its coverage as alpha, the size of `box`. */
function autoStroke(stroke: Stroke, centres: readonly number[], r: number, alpha: number, box: { x: number; y: number; w: number; h: number }, width: number, height: number, guide: Guide): Canvas2D {
  const key = `${guide.id}|${width}x${height}|${JSON.stringify(stroke)}`;
  const kept = autoStrokes.get(key);
  if (kept) return kept;
  const cover = autoCover(stroke, centres, r, alpha, box, width, height, guide);
  const canvas = makeCanvas(box.w, box.h);
  const ctx = context(canvas);
  const image = ctx.createImageData(box.w, box.h);
  const value = stroke.erase ? 0 : 255;
  for (let k = 0, i = 0; k < cover.length; k++, i += 4) {
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = Math.round(cover[k] * 255);
  }
  ctx.putImageData(image, 0, 0);
  if (autoStrokes.size > 200) autoStrokes.delete(autoStrokes.keys().next().value!);
  autoStrokes.set(key, canvas);
  return canvas;
}

/**
 * Each stroke as dabs a quarter of its radius apart; a dab's alpha makes
 * `flow` across one width. A stroke below full Density is laid down whole
 * first, then put on at that Density, so passing over it again adds nothing.
 */
function drawBrush(ctx: Context2D, part: BrushPart, width: number, height: number, guide?: Guide): void {
  const long = Math.max(width, height);
  for (const stroke of part.strokes) {
    const points = unpackPoints(stroke.points);
    if (points.length < 2) continue;
    const r = Math.max(0.75, stroke.size * long);
    const alpha = dabAlpha(stroke, points.length === 2, r);
    const centres = dabCentres(points, width, height, r);
    const density = (stroke.density ?? 100) / 100;
    if (stroke.auto && guide) {
      const box = dabBox(centres, r, width, height);
      if (!box) continue;
      ctx.globalAlpha = density;
      ctx.drawImage(autoStroke(stroke, centres, r, alpha, box, width, height, guide), box.x, box.y);
      ctx.globalAlpha = 1;
      continue;
    }
    const dab = sprite(stroke.feather, stroke.erase);
    if (density >= 1) {
      ctx.globalAlpha = alpha;
      for (let i = 0; i < centres.length; i += 2) ctx.drawImage(dab, centres[i] - r, centres[i + 1] - r, 2 * r, 2 * r);
      ctx.globalAlpha = 1;
      continue;
    }
    const box = dabBox(centres, r, width, height);
    if (!box) continue;
    const layer = strokeCanvas(box.w, box.h);
    const lctx = context(layer);
    lctx.globalAlpha = alpha;
    for (let i = 0; i < centres.length; i += 2) lctx.drawImage(dab, centres[i] - r - box.x, centres[i + 1] - r - box.y, 2 * r, 2 * r);
    lctx.globalAlpha = 1;
    ctx.globalAlpha = density;
    ctx.drawImage(layer, 0, 0, box.w, box.h, box.x, box.y, box.w, box.h);
    ctx.globalAlpha = 1;
  }
}

/**
 * A lasso: its outline filled white, the edge blurred by its feather. The
 * blur is the fill's shadow cast from a copy drawn off to one side, Canvas
 * 2D's own Gaussian, which every browser and the desktop app draw.
 */
function drawLasso(ctx: Context2D, part: LassoPart, width: number, height: number): void {
  const points = unpackPoints(part.points);
  if (points.length < 6) return;
  const sigma = lassoSigma(part.feather, Math.max(width, height));
  const away = sigma < 0.5 ? 0 : width + height + sigma * 8;
  ctx.save();
  ctx.fillStyle = '#fff';
  if (away) {
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = sigma * 2;
    ctx.shadowOffsetX = away;
  }
  ctx.beginPath();
  ctx.moveTo(points[0] * width - away, points[1] * height);
  for (let i = 2; i + 1 < points.length; i += 2) ctx.lineTo(points[i] * width - away, points[i + 1] * height);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * The matte scaled onto the layer; the background is it turned around, and
 * areas of people are added together. Nothing until all of it is found.
 */
function drawDetected(ctx: Context2D, part: DetectedPart, width: number, height: number, mattes: MatteSet): void {
  const found = matteKeys(part).map((key) => mattes[key]);
  if (!found.length || found.some((matte) => !matte)) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  found.forEach((matte, i) => {
    ctx.globalCompositeOperation = i ? 'lighter' : 'source-over';
    ctx.drawImage(matte!.image, 0, 0, width, height);
  });
  ctx.globalCompositeOperation = 'source-over';
  if (part.kind === 'background') {
    ctx.globalCompositeOperation = 'difference';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
}

function drawPart(ctx: Context2D, part: MaskPart, width: number, height: number, mattes: MatteSet, guide?: Guide): void {
  if (part.kind === 'linear') drawLinear(ctx, part, width, height);
  else if (part.kind === 'radial') drawRadial(ctx, part, width, height);
  else if (part.kind === 'brush') drawBrush(ctx, part, width, height, guide);
  else if (part.kind === 'lasso') drawLasso(ctx, part, width, height);
  else if (isDetected(part)) drawDetected(ctx, part, width, height, mattes);
}

/** What a mask's layer depends on, to draw it again only when that changes. */
export function shapeKey(mask: Mask, mattes: MatteSet = {}): string {
  const drawn = mask.parts.filter(isDrawn);
  const found = [...new Set(drawn.filter(isDetected).flatMap(matteKeys))].map((key) => mattes[key]?.id ?? '-');
  return JSON.stringify(drawn) + found.join(',');
}

/** The mattes masks' found parts need, each once. */
export function mattesFor(masks: readonly Mask[]): MatteRequest[] {
  const wanted = new Map<string, MatteRequest>();
  for (const mask of masks) {
    for (const part of mask.parts) {
      if (!isDetected(part)) continue;
      for (const key of matteKeys(part)) if (!wanted.has(key)) wanted.set(key, part.kind === 'object' ? { key, box: part.box } : { key });
    }
  }
  return [...wanted.values()];
}

/**
 * Draws `mask`'s brushes and gradients: `adds` and `subtracts` grey (white is
 * full), and `layer`, red for adds and green for subtracts, for the shader.
 * Without a `guide`, Auto Mask strokes are drawn as plain ones.
 */
export function drawShapes(mask: Mask, width: number, height: number, mattes: MatteSet = {}, guide?: Guide): { layer: Canvas2D; adds: Canvas2D; subtracts: Canvas2D } {
  const adds = makeCanvas(width, height);
  const subtracts = makeCanvas(width, height);
  const part = makeCanvas(width, height);
  const addCtx = context(adds);
  const subCtx = context(subtracts);
  const partCtx = context(part);
  for (const ctx of [addCtx, subCtx]) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
  }
  for (const piece of mask.parts) {
    if (!isDrawn(piece) || piece.mode === 'intersect') continue;
    partCtx.globalCompositeOperation = 'source-over';
    partCtx.fillStyle = '#000';
    partCtx.fillRect(0, 0, width, height);
    drawPart(partCtx, piece, width, height, mattes, guide);
    const into = piece.mode === 'subtract' ? subCtx : addCtx;
    into.globalCompositeOperation = 'lighten';
    into.drawImage(part, 0, 0);
    into.globalCompositeOperation = 'source-over';
  }
  const layer = makeCanvas(width, height);
  const ctx = context(layer);
  const tinted = (source: Canvas2D, colour: string) => {
    partCtx.globalCompositeOperation = 'source-over';
    partCtx.drawImage(source, 0, 0);
    partCtx.globalCompositeOperation = 'multiply';
    partCtx.fillStyle = colour;
    partCtx.fillRect(0, 0, width, height);
    partCtx.globalCompositeOperation = 'source-over';
    return part;
  };
  ctx.drawImage(tinted(adds, '#f00'), 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(tinted(subtracts, '#0f0'), 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  return { layer, adds, subtracts };
}

/**
 * A small black-and-white picture of what a mask's shapes cover, for the
 * list of masks. Null for a mask made only of colour or brightness ranges.
 */
export function shapeThumbnail(mask: Mask, width: number, height: number, mattes: MatteSet = {}): string | null {
  if (!mask.parts.some((p) => isDrawn(p) && p.mode === 'add')) return null;
  const size = { width: Math.max(8, Math.round(width)), height: Math.max(8, Math.round(height)) };
  const { adds, subtracts } = drawShapes(mask, size.width, size.height, mattes);
  const canvas = document.createElement('canvas');
  Object.assign(canvas, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(adds, 0, 0);
  // Take away what the subtracts cover: multiply by their inverse.
  const inverse = makeCanvas(size.width, size.height);
  const ictx = context(inverse);
  ictx.drawImage(subtracts, 0, 0);
  ictx.globalCompositeOperation = 'difference';
  ictx.fillStyle = '#fff';
  ictx.fillRect(0, 0, size.width, size.height);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(inverse, 0, 0);
  if (mask.invert) {
    ctx.globalCompositeOperation = 'difference';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size.width, size.height);
  }
  return canvas.toDataURL('image/png');
}
