/**
 * A mask's brushes and gradients drawn into the layer the develop shader
 * reads: red is what they add, green what they take away. The computer's
 * web/src/lib/photo-edit/masks-raster.ts with Skia's drawing in place of
 * Canvas 2D; the shapes, falloffs and dab spacing are the same.
 *
 * A found subject, sky or background needs the model's matte, which only the
 * computer makes: it saves what it finds (web matte-share.ts) and the phone
 * draws from that. Until a computer has, those parts draw nothing, and the
 * editor says so (missingMattes) and will not save a copy that would lose them.
 */
import { BlendMode, FilterMode, MipmapMode, Skia, TileMode, type SkCanvas, type SkImage, type SkSurface } from '@shopify/react-native-skia';
import { isDetected, isDrawn, modelFor, unpackPoints, type BrushPart, type DetectedPart, type LinearPart, type Mask, type MaskPart, type RadialPart } from './masks';

/** A computer's answer for this photo, decoded: white where the subject or sky is. */
export interface MatteImage {
  /** Changes whenever the picture does, so layers drawn from it are drawn again. */
  id: string;
  image: SkImage;
}

/** The mattes the computer saved for the photo being edited. */
export type MatteSet = Partial<Record<'subject' | 'sky', MatteImage>>;

export const MASK_EDGE = 1536;

/** The layer's size for a photograph of `width` × `height`. */
export function maskSize(width: number, height: number): { width: number; height: number } {
  const factor = MASK_EDGE / Math.max(width, height);
  return { width: Math.max(8, Math.round(width * factor)), height: Math.max(8, Math.round(height * factor)) };
}

/** The models a mask's found parts need. */
export function modelsFor(masks: readonly Mask[]): ('subject' | 'sky')[] {
  const models = new Set<'subject' | 'sky'>();
  for (const mask of masks) for (const part of mask.parts) if (isDetected(part)) models.add(modelFor(part.kind));
  return [...models];
}

/** The models a shown mask needs that no computer has saved for this photo yet. */
export function missingMattes(masks: readonly Mask[], mattes: MatteSet): ('subject' | 'sky')[] {
  return modelsFor(masks.filter((mask) => !mask.off)).filter((model) => !mattes[model]);
}

function surface(width: number, height: number): SkSurface {
  const made = Skia.Surface.Make(width, height);
  if (!made) throw new Error('This phone could not draw a mask.');
  return made;
}

const BLACK = Skia.Color('black');

/** Smoothstep as gradient stops, so falloffs ease in and out as Lightroom's do. */
function smoothStops(from: number, to: number): { colors: ReturnType<typeof Skia.Color>[]; positions: number[] } {
  const colors: ReturnType<typeof Skia.Color>[] = [];
  const positions: number[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const s = t * t * (3 - 2 * t);
    const v = Math.round(255 * (from + (to - from) * s));
    colors.push(Skia.Color(`rgb(${v},${v},${v})`));
    positions.push(t);
  }
  return { colors, positions };
}

const sprites = new Map<string, SkImage>();

/** A soft round dab, white or black, its edge as soft as `feather`. */
function sprite(feather: number, erase: boolean): SkImage {
  const key = `${Math.round(feather / 5) * 5}:${erase}`;
  const found = sprites.get(key);
  if (found) return found;
  const size = 128;
  const target = surface(size, size);
  const canvas = target.getCanvas();
  canvas.clear(Skia.Color('transparent'));
  const inner = Math.min(0.999, Math.max(0, 1 - feather / 100));
  const colour = erase ? '0,0,0' : '255,255,255';
  const colors: ReturnType<typeof Skia.Color>[] = [];
  const positions: number[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const a = 1 - t * t * (3 - 2 * t);
    colors.push(Skia.Color(`rgba(${colour},${a.toFixed(3)})`));
    positions.push(t);
  }
  const centre = { x: size / 2, y: size / 2 };
  const paint = Skia.Paint();
  paint.setShader(Skia.Shader.MakeTwoPointConicalGradient(centre, (inner * size) / 2, centre, size / 2, colors, positions, TileMode.Clamp));
  canvas.drawRect(Skia.XYWHRect(0, 0, size, size), paint);
  const image = target.makeImageSnapshot();
  sprites.set(key, image);
  return image;
}

function drawLinear(canvas: SkCanvas, part: LinearPart, width: number, height: number): void {
  const { colors, positions } = smoothStops(1, 0);
  const paint = Skia.Paint();
  paint.setShader(
    Skia.Shader.MakeLinearGradient(
      { x: part.x0 * width, y: part.y0 * height },
      { x: part.x1 * width, y: part.y1 * height },
      colors,
      positions,
      TileMode.Clamp,
    ),
  );
  canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint);
}

function drawRadial(canvas: SkCanvas, part: RadialPart, width: number, height: number): void {
  const long = Math.max(width, height);
  const inner = Math.min(0.999, Math.max(0, 1 - part.feather / 100));
  const { colors, positions } = smoothStops(1, 0);
  const centre = { x: 0, y: 0 };
  const paint = Skia.Paint();
  paint.setShader(Skia.Shader.MakeTwoPointConicalGradient(centre, inner, centre, 1, colors, positions, TileMode.Clamp));
  canvas.save();
  canvas.translate(part.cx * width, part.cy * height);
  canvas.rotate((part.angle * 180) / Math.PI, 0, 0);
  canvas.scale(Math.max(1e-3, part.rx * long), Math.max(1e-3, part.ry * long));
  canvas.drawRect(Skia.XYWHRect(-1, -1, 2, 2), paint);
  canvas.restore();
}

/** Each stroke as dabs a quarter of its radius apart; a dab's alpha makes `flow` across one width. */
function drawBrush(canvas: SkCanvas, part: BrushPart, width: number, height: number): void {
  const long = Math.max(width, height);
  for (const stroke of part.strokes) {
    const points = unpackPoints(stroke.points);
    if (points.length < 2) continue;
    const r = Math.max(0.75, stroke.size * long);
    const spacing = Math.max(0.5, r * 0.25);
    const flow = stroke.flow / 100;
    const overlaps = (2 * r) / spacing;
    const paint = Skia.Paint();
    paint.setAlphaf(points.length === 2 ? flow : 1 - (1 - flow) ** (1 / overlaps));
    const dab = sprite(stroke.feather, stroke.erase);
    const whole = Skia.XYWHRect(0, 0, dab.width(), dab.height());
    const put = (x: number, y: number) => canvas.drawImageRect(dab, whole, Skia.XYWHRect(x - r, y - r, 2 * r, 2 * r), paint);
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
}

/** The matte scaled onto the layer; the background is it turned around. Nothing until a computer found it. */
function drawDetected(canvas: SkCanvas, part: DetectedPart, width: number, height: number, mattes: MatteSet): void {
  const matte = mattes[modelFor(part.kind)];
  if (!matte) return;
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  const whole = Skia.XYWHRect(0, 0, matte.image.width(), matte.image.height());
  canvas.drawImageRectOptions(matte.image, whole, Skia.XYWHRect(0, 0, width, height), FilterMode.Linear, MipmapMode.None, paint);
  if (part.kind === 'background') {
    const flip = Skia.Paint();
    flip.setColor(Skia.Color('white'));
    flip.setBlendMode(BlendMode.Difference);
    canvas.drawRect(Skia.XYWHRect(0, 0, width, height), flip);
  }
}

function drawPart(canvas: SkCanvas, part: MaskPart, width: number, height: number, mattes: MatteSet): void {
  if (part.kind === 'linear') drawLinear(canvas, part, width, height);
  else if (part.kind === 'radial') drawRadial(canvas, part, width, height);
  else if (part.kind === 'brush') drawBrush(canvas, part, width, height);
  else if (isDetected(part)) drawDetected(canvas, part, width, height, mattes);
}

/** What a mask's layer depends on, to draw it again only when that changes. */
export function shapeKey(mask: Mask, mattes: MatteSet = {}): string {
  const drawn = mask.parts.filter(isDrawn);
  const found = [...new Set(drawn.filter(isDetected).map((p) => modelFor(p.kind)))].map((model) => mattes[model]?.id ?? '-');
  return JSON.stringify(drawn) + found.join(',');
}

/** Keeps one channel of a grey picture in red (0) or green (1). */
function channelMatrix(into: 0 | 1): number[] {
  const row = [1, 0, 0, 0, 0];
  const none = [0, 0, 0, 0, 0];
  return [...(into === 0 ? row : none), ...(into === 1 ? row : none), ...none, 0, 0, 0, 1, 0];
}

/** `mask`'s layer for the shader: red where its shapes add, green where they take away. */
export function drawLayer(mask: Mask, width: number, height: number, mattes: MatteSet = {}): SkImage {
  const adds = surface(width, height);
  const subtracts = surface(width, height);
  const part = surface(width, height);
  adds.getCanvas().clear(BLACK);
  subtracts.getCanvas().clear(BLACK);
  const lighten = Skia.Paint();
  lighten.setBlendMode(BlendMode.Lighten);
  for (const piece of mask.parts) {
    if (!isDrawn(piece) || piece.mode === 'intersect') continue;
    const canvas = part.getCanvas();
    canvas.clear(BLACK);
    drawPart(canvas, piece, width, height, mattes);
    const drawn = part.makeImageSnapshot();
    (piece.mode === 'subtract' ? subtracts : adds).getCanvas().drawImage(drawn, 0, 0, lighten);
  }
  const layer = surface(width, height);
  const canvas = layer.getCanvas();
  canvas.clear(BLACK);
  const red = Skia.Paint();
  red.setColorFilter(Skia.ColorFilter.MakeMatrix(channelMatrix(0)));
  canvas.drawImage(adds.makeImageSnapshot(), 0, 0, red);
  const green = Skia.Paint();
  green.setColorFilter(Skia.ColorFilter.MakeMatrix(channelMatrix(1)));
  green.setBlendMode(BlendMode.Plus);
  canvas.drawImage(subtracts.makeImageSnapshot(), 0, 0, green);
  return layer.makeImageSnapshot();
}
