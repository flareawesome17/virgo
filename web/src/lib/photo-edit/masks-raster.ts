/**
 * A mask's shapes drawn into one layer the shader reads: red is what the
 * brushes, gradients and found parts add, green what they take away. In the
 * photograph's own coordinates, at MASK_EDGE pixels on its longer side.
 *
 * Canvas 2D does the drawing: its gradients and soft brush dabs are exactly
 * what these shapes are, and a found subject or sky is a greyscale picture
 * (a matte) scaled onto the layer. Colour and brightness ranges depend on
 * each pixel's colour, so the shader works those out itself.
 */
import {
  isDetected,
  isDrawn,
  modelFor,
  unpackPoints,
  type BrushPart,
  type DetectedPart,
  type LinearPart,
  type Mask,
  type MaskPart,
  type RadialPart,
} from './masks';

/** A model's answer for one photo: white where it found the subject or sky. */
export interface MatteImage {
  /** Changes whenever the picture does, so layers drawn from it are drawn again. */
  id: string;
  image: CanvasImageSource;
  /** The model's answer as found, one byte a pixel, to save for the phone (matte-png.ts). */
  grey?: { data: Uint8Array; width: number; height: number };
}

/** The mattes found so far for the photo being edited. */
export type MatteSet = Partial<Record<'subject' | 'sky', MatteImage>>;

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

/** Each stroke as dabs a quarter of its radius apart; a dab's alpha makes `flow` across one width. */
function drawBrush(ctx: Context2D, part: BrushPart, width: number, height: number): void {
  const long = Math.max(width, height);
  for (const stroke of part.strokes) {
    const points = unpackPoints(stroke.points);
    if (points.length < 2) continue;
    const r = Math.max(0.75, stroke.size * long);
    const spacing = Math.max(0.5, r * 0.25);
    const flow = stroke.flow / 100;
    const overlaps = (2 * r) / spacing;
    ctx.globalAlpha = points.length === 2 ? flow : 1 - (1 - flow) ** (1 / overlaps);
    const dab = sprite(stroke.feather, stroke.erase);
    const put = (x: number, y: number) => ctx.drawImage(dab, x - r, y - r, 2 * r, 2 * r);
    let px = points[0] * width;
    let py = points[1] * height;
    put(px, py);
    let carry = 0;
    for (let i = 2; i < points.length; i += 2) {
      const x = points[i] * width;
      const y = points[i + 1] * height;
      const length = Math.hypot(x - px, y - py);
      let at = spacing - carry;
      while (at <= length) {
        const t = at / length;
        put(px + (x - px) * t, py + (y - py) * t);
        at += spacing;
      }
      carry = length - (at - spacing);
      px = x;
      py = y;
    }
  }
  ctx.globalAlpha = 1;
}

/** The matte scaled onto the layer; the background is it turned around. Nothing until it is found. */
function drawDetected(ctx: Context2D, part: DetectedPart, width: number, height: number, mattes: MatteSet): void {
  const matte = mattes[modelFor(part.kind)];
  if (!matte) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(matte.image, 0, 0, width, height);
  if (part.kind === 'background') {
    ctx.globalCompositeOperation = 'difference';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
}

function drawPart(ctx: Context2D, part: MaskPart, width: number, height: number, mattes: MatteSet): void {
  if (part.kind === 'linear') drawLinear(ctx, part, width, height);
  else if (part.kind === 'radial') drawRadial(ctx, part, width, height);
  else if (part.kind === 'brush') drawBrush(ctx, part, width, height);
  else if (isDetected(part)) drawDetected(ctx, part, width, height, mattes);
}

/** What a mask's layer depends on, to draw it again only when that changes. */
export function shapeKey(mask: Mask, mattes: MatteSet = {}): string {
  const drawn = mask.parts.filter(isDrawn);
  const found = [...new Set(drawn.filter(isDetected).map((p) => modelFor(p.kind)))].map((model) => mattes[model]?.id ?? '-');
  return JSON.stringify(drawn) + found.join(',');
}

/** The models a mask's found parts need. */
export function modelsFor(masks: readonly Mask[]): ('subject' | 'sky')[] {
  const models = new Set<'subject' | 'sky'>();
  for (const mask of masks) for (const part of mask.parts) if (isDetected(part)) models.add(modelFor(part.kind));
  return [...models];
}

/**
 * Draws `mask`'s brushes and gradients: `adds` and `subtracts` grey (white is
 * full), and `layer`, red for adds and green for subtracts, for the shader.
 */
export function drawShapes(mask: Mask, width: number, height: number, mattes: MatteSet = {}): { layer: Canvas2D; adds: Canvas2D; subtracts: Canvas2D } {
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
    drawPart(partCtx, piece, width, height, mattes);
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
