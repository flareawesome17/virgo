/**
 * A mask's brushes and gradients drawn into the layer the develop shader
 * reads: red is what they add, green what they take away. The computer's
 * web/src/lib/photo-edit/masks-raster.ts with Skia's drawing in place of
 * Canvas 2D; the shapes, falloffs and dab spacing are the same.
 *
 * A found subject, sky, background, people or object needs a model's matte, which only the
 * computer makes: it saves what it finds (web matte-share.ts) and the phone
 * draws from that. Until a computer has, those parts draw nothing, and the
 * editor says so (missingMattes) and will not save a copy that would lose them.
 *
 * An Auto Mask stroke reads the photo under each dab. The computer works
 * that out pixel by pixel; here each dab is a small Skia shader that reads
 * the photo (a guide) itself, with the same falloff and colour test.
 */
import { BlendMode, BlurStyle, FilterMode, MipmapMode, Skia, TileMode, type SkCanvas, type SkImage, type SkRuntimeEffect, type SkShader, type SkSurface } from '@shopify/react-native-skia';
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
} from './masks';

/** A computer's answer for this photo, decoded: white where the subject, sky, people or object is. */
export interface MatteImage {
  /** Changes whenever the picture does, so layers drawn from it are drawn again. */
  id: string;
  image: SkImage;
}

/** The mattes the computer saved for the photo being edited, by name (masks.ts matteKeys). */
export type MatteSet = Partial<Record<string, MatteImage>>;

export const MASK_EDGE = 1536;

/** The layer's size for a photograph of `width` × `height`. */
export function maskSize(width: number, height: number): { width: number; height: number } {
  const factor = MASK_EDGE / Math.max(width, height);
  return { width: Math.max(8, Math.round(width * factor)), height: Math.max(8, Math.round(height * factor)) };
}

/** The mattes masks' found parts need, by name, each once. */
export function mattesFor(masks: readonly Mask[]): string[] {
  const keys = new Set<string>();
  for (const mask of masks) for (const part of mask.parts) if (isDetected(part)) for (const key of matteKeys(part)) keys.add(key);
  return [...keys];
}

/** The mattes a shown mask needs that no computer has saved for this photo yet. */
export function missingMattes(masks: readonly Mask[], mattes: MatteSet): string[] {
  return mattesFor(masks.filter((mask) => !mask.off)).filter((key) => !mattes[key]);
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

/** One Auto Mask dab: the brush's falloff times how near each pixel's colour is to the one under its middle. */
const AUTO_DAB = `
uniform shader guide;
uniform float2 centre;
uniform float radius;
uniform float inner;
uniform float alpha;
uniform float value;

half4 main(float2 p) {
  float t = distance(p, centre) / radius;
  if (t >= 1.0) return half4(0.0);
  float f = 1.0;
  if (t > inner) {
    float s = (t - inner) / (1.0 - inner);
    f = 1.0 - s * s * (3.0 - 2.0 * s);
  }
  float3 d = guide.eval(p).rgb - guide.eval(centre).rgb;
  float keep = 1.0 - smoothstep(${AUTO_NEAR.toFixed(4)}, ${AUTO_FAR.toFixed(4)}, sqrt(dot(d, d) / 3.0));
  float a = alpha * f * keep;
  return half4(half3(value * a), half(a));
}`;

let autoEffect: SkRuntimeEffect | null | undefined;

function autoDab(): SkRuntimeEffect | null {
  if (autoEffect === undefined) autoEffect = Skia.RuntimeEffect.Make(AUTO_DAB);
  return autoEffect;
}

/**
 * Each stroke as dabs a quarter of its radius apart; a dab's alpha makes
 * `flow` across one width. A stroke below full Density is laid down whole on
 * its own layer, then put on at that Density, so passing over it again adds
 * nothing. With Auto Mask on and a `guide` (the photo, as a shader in the
 * layer's pixels), each dab keeps to colours like the one under its middle.
 */
function drawBrush(canvas: SkCanvas, part: BrushPart, width: number, height: number, guide?: SkShader): void {
  const long = Math.max(width, height);
  for (const stroke of part.strokes) {
    const points = unpackPoints(stroke.points);
    if (points.length < 2) continue;
    const r = Math.max(0.75, stroke.size * long);
    const alpha = dabAlpha(stroke, points.length === 2, r);
    const centres = dabCentres(points, width, height, r);
    const density = (stroke.density ?? 100) / 100;
    if (density < 1) {
      const layer = Skia.Paint();
      layer.setAlphaf(density);
      canvas.saveLayer(layer);
    }
    const effect = stroke.auto && guide ? autoDab() : null;
    if (effect && guide) {
      const inner = Math.min(0.999, Math.max(0, 1 - stroke.feather / 100));
      const value = stroke.erase ? 0 : 1;
      const paint = Skia.Paint();
      for (let i = 0; i < centres.length; i += 2) {
        const x = centres[i];
        const y = centres[i + 1];
        paint.setShader(effect.makeShaderWithChildren([x, y, r, inner, alpha, value], [guide]));
        canvas.drawRect(Skia.XYWHRect(x - r, y - r, 2 * r, 2 * r), paint);
      }
    } else {
      const paint = Skia.Paint();
      paint.setAlphaf(alpha);
      const dab = sprite(stroke.feather, stroke.erase);
      const whole = Skia.XYWHRect(0, 0, dab.width(), dab.height());
      for (let i = 0; i < centres.length; i += 2) canvas.drawImageRect(dab, whole, Skia.XYWHRect(centres[i] - r, centres[i + 1] - r, 2 * r, 2 * r), paint);
    }
    if (density < 1) canvas.restore();
  }
}

/** A lasso: its outline filled white, the edge blurred by its feather. */
function drawLasso(canvas: SkCanvas, part: LassoPart, width: number, height: number): void {
  const points = unpackPoints(part.points);
  if (points.length < 6) return;
  const path = Skia.Path.Make();
  path.moveTo(points[0] * width, points[1] * height);
  for (let i = 2; i + 1 < points.length; i += 2) path.lineTo(points[i] * width, points[i + 1] * height);
  path.close();
  const paint = Skia.Paint();
  paint.setColor(Skia.Color('white'));
  paint.setAntiAlias(true);
  const sigma = lassoSigma(part.feather, Math.max(width, height));
  if (sigma >= 0.5) paint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, sigma, false));
  canvas.drawPath(path, paint);
}

/**
 * The matte scaled onto the layer; the background is it turned around, and
 * areas of people are added together. Nothing until a computer found all of it.
 */
function drawDetected(canvas: SkCanvas, part: DetectedPart, width: number, height: number, mattes: MatteSet): void {
  const found = matteKeys(part).map((key) => mattes[key]);
  if (!found.length || found.some((matte) => !matte)) return;
  found.forEach((matte, i) => {
    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    if (i) paint.setBlendMode(BlendMode.Plus);
    const whole = Skia.XYWHRect(0, 0, matte!.image.width(), matte!.image.height());
    canvas.drawImageRectOptions(matte!.image, whole, Skia.XYWHRect(0, 0, width, height), FilterMode.Linear, MipmapMode.None, paint);
  });
  if (part.kind === 'background') {
    const flip = Skia.Paint();
    flip.setColor(Skia.Color('white'));
    flip.setBlendMode(BlendMode.Difference);
    canvas.drawRect(Skia.XYWHRect(0, 0, width, height), flip);
  }
}

function drawPart(canvas: SkCanvas, part: MaskPart, width: number, height: number, mattes: MatteSet, guide?: SkShader): void {
  if (part.kind === 'linear') drawLinear(canvas, part, width, height);
  else if (part.kind === 'radial') drawRadial(canvas, part, width, height);
  else if (part.kind === 'brush') drawBrush(canvas, part, width, height, guide);
  else if (part.kind === 'lasso') drawLasso(canvas, part, width, height);
  else if (isDetected(part)) drawDetected(canvas, part, width, height, mattes);
}

/** What a mask's layer depends on, to draw it again only when that changes. */
export function shapeKey(mask: Mask, mattes: MatteSet = {}): string {
  const drawn = mask.parts.filter(isDrawn);
  const found = [...new Set(drawn.filter(isDetected).flatMap(matteKeys))].map((key) => mattes[key]?.id ?? '-');
  return JSON.stringify(drawn) + found.join(',');
}

/** Keeps one channel of a grey picture in red (0) or green (1). */
function channelMatrix(into: 0 | 1): number[] {
  const row = [1, 0, 0, 0, 0];
  const none = [0, 0, 0, 0, 0];
  return [...(into === 0 ? row : none), ...(into === 1 ? row : none), ...none, 0, 0, 0, 1, 0];
}

/**
 * `mask`'s layer for the shader: red where its shapes add, green where they
 * take away. `photo` (upright, any size) is what Auto Mask strokes read;
 * without it they are drawn as plain ones.
 */
export function drawLayer(mask: Mask, width: number, height: number, mattes: MatteSet = {}, photo?: SkImage | null): SkImage {
  const auto = photo && mask.parts.some((p) => p.kind === 'brush' && p.strokes.some((s) => s.auto));
  const guide = auto
    ? photo.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None, Skia.Matrix().scale(width / photo.width(), height / photo.height()))
    : undefined;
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
    drawPart(canvas, piece, width, height, mattes, guide);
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
