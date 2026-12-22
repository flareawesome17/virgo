/**
 * The phone's photo engine: draws a recipe with Skia, as the computer's
 * engine (web/src/lib/photo-edit/engine.ts) draws it with WebGL.
 *
 * The shader (skia-shader.ts) is the computer's, step for step. What the
 * computer works out on the graphics card in passes of its own, the phone
 * works out here, once, and hands the shader as small pictures:
 *
 * - the brightness base: the photograph at BASE_EDGE, its log brightness
 *   blurred, packed into two 8-bit channels (high, low) and its darkest
 *   channel in the third;
 * - the curve table, packed the same way, one row high and one row low;
 * - four copies of the photograph, each half the last, in place of mipmaps;
 * - a layer per mask with brushes or gradients (skia-masks.ts);
 * - Remove's spots, healed into the pixels (cpu-spots.ts).
 *
 * The base is always built from the preview, whatever size is drawn, so the
 * editor and a saved full-size copy agree. Arithmetic is in linear light,
 * the photograph taken to be sRGB.
 */
import {
  AlphaType,
  ColorType,
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  TileMode,
  processUniforms,
  type SkCanvas,
  type SkImage,
  type SkPicture,
  type SkRuntimeEffect,
  type SkShader,
  type SkSurface,
} from '@shopify/react-native-skia';
import { levelAngle } from './auto-straighten';
import { applySpots } from './cpu-spots';
import { CURVE_SIZE, bakeCurves, curvesInUse } from './curve';
import { TABLE_HEIGHT, TABLE_WIDTH, phoneLook, type PhoneLook } from './skia-looks';
import type { LookId } from './looks';
import { calibrationMatrix, effectsFrom, gradingFrom, mixerFrom, needsNeighbours, whiteBalanceGains } from './develop';
import { type Geometry, mat3ToGl, outputSize, sourceMapping, sourcePoint, warpFrom } from './geometry';
import { lensWarp, type LensProfile, type LensWarp } from './lens';
import { countPixels, type Histogram } from './histogram';
import { MASK_TABLE_HEIGHT, MASK_TABLE_WIDTH, MAX_MASKS, maskTable, maskUniforms, type Mask } from './masks';
import { FULL_CROP, freshRecipe, type Recipe } from './recipe';
import { drawLayer, maskSize, shapeKey, type MatteSet } from './skia-masks';
import { LOG_FLOOR, LOG_SPAN, SOURCE_LEVELS, developSource } from './skia-shader';
import { spotsKey, type Pixels, type Spot } from './spots';

/** Long edge of the brightness base. */
const BASE_EDGE = 160;
/** Long edge of the copy the histogram is counted on. */
const HISTOGRAM_EDGE = 256;
/** Long edge of the copy the pickers read. */
const PICK_EDGE = 384;
/** Side of the squares a full-size copy is drawn in. */
const EXPORT_TILE = 2048;
/**
 * The longest side a saved copy is drawn from. Larger originals are scaled
 * to this first: a graphics card cannot hold a bigger picture whole, and a
 * 48-megapixel phone photograph (8064 wide) still fits.
 */
export const MAX_SAVE_EDGE = 8192;
/** The mask overlay's colours: a warm red (the computer's), green, blue, or the mask itself in black and white. */
export type OverlayColour = 'red' | 'green' | 'blue' | 'bw';
const OVERLAY_COLOURS: Record<OverlayColour, [number, number, number, number]> = {
  red: [0.92, 0.22, 0.2, 0],
  green: [0.18, 0.7, 0.42, 0],
  blue: [0.23, 0.48, 0.94, 0],
  bw: [0, 0, 0, 1],
};

/** Extra ways to draw the picture on screen. */
export interface DrawExtras {
  /** Only this part of the finished picture (0–1: left, top, width, height), drawn at the detail it needs: zoomed in. */
  tile?: [number, number, number, number];
  overlayColour?: OverlayColour;
  /** Clipped highlights in red, clipped shadows in blue. */
  clip?: { highlights: boolean; shadows: boolean };
}

export interface Size {
  width: number;
  height: number;
}

const CENTRES = [0, 30, 60, 120, 180, 240, 270, 300, 360];
const RGBA = { colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };

function rasterSurface(width: number, height: number): SkSurface {
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new Error('This phone ran out of room to draw the photo.');
  return surface;
}

function readRgba(image: SkImage): Uint8Array {
  const pixels = image.readPixels(0, 0, { width: image.width(), height: image.height(), ...RGBA });
  if (!(pixels instanceof Uint8Array)) throw new Error('This phone could not read the photo’s pixels.');
  return pixels;
}

function imageFrom(pixels: Uint8Array, width: number, height: number): SkImage {
  const image = Skia.Image.MakeImage(
    { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque },
    Skia.Data.fromBytes(pixels),
    width * 4,
  );
  if (!image) throw new Error('This phone could not make a picture.');
  return image;
}

/** `image` drawn at `width` × `height`, smoothly. */
export function resized(image: SkImage, width: number, height: number): SkImage {
  const surface = rasterSurface(width, height);
  surface
    .getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, image.width(), image.height()),
      Skia.XYWHRect(0, 0, width, height),
      FilterMode.Linear,
      MipmapMode.Linear,
      null,
    );
  return surface.makeImageSnapshot();
}

/** Halved until the long side is at most `edge`, then drawn at exactly that. */
export function scaledTo(image: SkImage, edge: number): SkImage {
  let current = image;
  while (Math.max(current.width(), current.height()) >= edge * 2) {
    current = resized(current, Math.max(1, Math.round(current.width() / 2)), Math.max(1, Math.round(current.height() / 2)));
  }
  const factor = edge / Math.max(current.width(), current.height());
  if (factor >= 1) return current;
  return resized(current, Math.max(1, Math.round(current.width() * factor)), Math.max(1, Math.round(current.height() * factor)));
}

/** The photograph and three copies, each half the one before. */
function levelsOf(image: SkImage): SkImage[] {
  const levels = [image];
  while (levels.length < SOURCE_LEVELS) {
    const last = levels[levels.length - 1];
    levels.push(resized(last, Math.max(1, Math.round(last.width() / 2)), Math.max(1, Math.round(last.height() / 2))));
  }
  return levels;
}

function linear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => linear(i));

function gaussianWeights(sigma: number, taps: number): Float32Array {
  const weights = new Float32Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    weights[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += i === 0 ? weights[i] : 2 * weights[i];
  }
  for (let i = 0; i < taps; i++) weights[i] /= sum;
  return weights;
}

const BLUR_WEIGHTS = gaussianWeights(3.5, 9);

function blur(values: Float32Array, width: number, height: number, horizontal: boolean): Float32Array {
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = values[y * width + x] * BLUR_WEIGHTS[0];
      for (let i = 1; i < BLUR_WEIGHTS.length; i++) {
        if (horizontal) {
          sum += (values[y * width + Math.min(width - 1, x + i)] + values[y * width + Math.max(0, x - i)]) * BLUR_WEIGHTS[i];
        } else {
          sum += (values[Math.min(height - 1, y + i) * width + x] + values[Math.max(0, y - i) * width + x]) * BLUR_WEIGHTS[i];
        }
      }
      out[y * width + x] = sum;
    }
  }
  return out;
}

/** Row-major to the column-major order a shader's mat3 takes. */
function columns(m: readonly number[]): number[] {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

function curveKey(recipe: Recipe): string {
  const parts: unknown[] = [];
  for (const [name, value] of Object.entries(recipe.crs)) {
    if (/^(ToneCurvePV2012|Parametric)/.test(name)) parts.push(name, value);
  }
  return JSON.stringify(parts);
}

function masksNeedNeighbours(masks: readonly Mask[]): boolean {
  return masks.some((mask) => !mask.off && ['texture', 'sharpness', 'noise'].some((key) => (mask.adjust[key as 'texture'] ?? 0) !== 0));
}

/** The mixer's eight colours with the first again at the end, as the shader reads them. */
function wrapped(list: Float32Array): number[] {
  return [...Array.from(list), list[0]];
}

const effects = new Map<number, SkRuntimeEffect>();

function effectFor(maskLayers: number): SkRuntimeEffect {
  const found = effects.get(maskLayers);
  if (found) return found;
  const made = Skia.RuntimeEffect.Make(developSource(maskLayers));
  if (!made) throw new Error('This phone could not start the photo editor’s graphics.');
  effects.set(maskLayers, made);
  return made;
}

function shaderOf(image: SkImage): SkShader {
  return image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None);
}

/** The pictures one draw reads, kept until what they were made from changes. */
interface Sources {
  levels: SkImage[];
  shaders: SkShader[];
  width: number;
  height: number;
  /** How many of the levels are real, less one: 0 when only the first is. */
  maxLod: number;
}

let tile: SkSurface | null = null;
let histogramSurface: SkSurface | null = null;

/**
 * A graphics surface for drawing off screen, kept and reused: in a browser
 * each one is a WebGL context of its own, and a page may hold only a few.
 */
function offscreen(kind: 'tile' | 'histogram'): SkSurface {
  const side = kind === 'tile' ? EXPORT_TILE : HISTOGRAM_EDGE;
  const existing = kind === 'tile' ? tile : histogramSurface;
  if (existing) return existing;
  const made = Skia.Surface.MakeOffscreen(side, side) ?? Skia.Surface.Make(side, side);
  if (!made) throw new Error('This phone could not draw the photo off screen.');
  if (kind === 'tile') tile = made;
  else histogramSurface = made;
  return made;
}

export class PhotoEngine {
  private preview: SkImage | null = null;
  private previewPixels: Uint8Array | null = null;
  private original: Size = { width: 1, height: 1 };
  private sources: Sources | null = null;
  private sourcesKey = '-';
  private base: { image: SkImage; shader: SkShader; width: number; height: number } | null = null;
  private baseKey = '';
  private curve: SkShader | null = null;
  private lookTable: SkShader | null = null;
  /** The masks' own curves and mixers (masks.ts maskTable), and what they were baked from. */
  private maskTable: SkShader | null = null;
  private maskTableBaked = '';
  private maskTableUsed = false;
  private lookBaked: LookId | null = null;
  private curveBaked = '';
  private maskLayers: { key: string; shader: SkShader }[] = [];
  private mattes: MatteSet = {};
  private blank: SkShader | null = null;
  private picks: { data: Float32Array; width: number; height: number } | null = null;

  /**
   * The subject and sky a computer found on this photo, for Subject, Sky and
   * Background masks. Layers that use them are drawn again when they change.
   */
  setMattes(mattes: MatteSet): void {
    this.mattes = mattes;
  }

  private lensProfile: LensProfile | null = null;

  /**
   * The lens profile for this photo (lens.ts), or null. The recipe's
   * LensProfileEnable and amounts say whether and how much it corrects.
   */
  setLensProfile(profile: LensProfile | null): void {
    this.lensProfile = profile;
  }

  /** What the lens profile does to `recipe`'s picture, or null. */
  lensWarp(recipe: Recipe): LensWarp | null {
    return lensWarp(this.lensProfile, recipe.crs, this.original.width, this.original.height);
  }

  /** The photograph to edit (upright, any size) and its original's size. */
  setSource(preview: SkImage, original: Size): void {
    this.preview = preview;
    this.previewPixels = null;
    this.original = { ...original };
    this.sources = null;
    this.sourcesKey = '-';
    this.baseKey = '';
    this.maskLayers = [];
    const pick = scaledTo(preview, PICK_EDGE);
    const rgba = readRgba(pick);
    const data = new Float32Array(pick.width() * pick.height() * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      data[j] = LINEAR[rgba[i]];
      data[j + 1] = LINEAR[rgba[i + 1]];
      data[j + 2] = LINEAR[rgba[i + 2]];
    }
    this.picks = { data, width: pick.width(), height: pick.height() };
  }

  get hasSource(): boolean {
    return this.preview !== null;
  }

  get previewSize(): Size {
    return this.preview ? { width: this.preview.width(), height: this.preview.height() } : { width: 1, height: 1 };
  }

  /** The preview with `spots` healed in, and its smaller copies. */
  private previewSources(spots: readonly Spot[]): Sources {
    const key = spotsKey(spots);
    if (this.sources && key === this.sourcesKey) return this.sources;
    const preview = this.preview!;
    let image = preview;
    if (key) {
      this.previewPixels ??= readRgba(preview);
      const pixels = this.previewPixels.slice();
      applySpots(pixels, preview.width(), preview.height(), spots);
      image = imageFrom(pixels, preview.width(), preview.height());
    }
    const levels = levelsOf(image);
    this.sources = {
      levels,
      shaders: levels.map(shaderOf),
      width: image.width(),
      height: image.height(),
      maxLod: SOURCE_LEVELS - 1,
    };
    this.sourcesKey = key;
    this.baseKey = '';
    return this.sources;
  }

  /** The brightness base for this white balance, from the (retouched) preview. */
  private baseFor(gains: [number, number, number], sources: Sources): NonNullable<PhotoEngine['base']> {
    const key = `${gains.map((g) => g.toFixed(5)).join()}|${this.sourcesKey}`;
    if (this.base && key === this.baseKey) return this.base;
    const small = scaledTo(sources.levels[0], BASE_EDGE);
    const width = small.width();
    const height = small.height();
    const rgba = readRgba(small);
    let v: Float32Array = new Float32Array(width * height);
    let dark: Float32Array = new Float32Array(width * height);
    for (let i = 0; i < v.length; i++) {
      const r = LINEAR[rgba[i * 4]] * gains[0];
      const g = LINEAR[rgba[i * 4 + 1]] * gains[1];
      const b = LINEAR[rgba[i * 4 + 2]] * gains[2];
      const l = Math.log2(Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-5));
      v[i] = Math.min(1, Math.max(0, (l - LOG_FLOOR) / LOG_SPAN));
      dark[i] = Math.sqrt(Math.min(1, Math.max(0, Math.min(r, g, b))));
    }
    v = blur(blur(v, width, height, true), width, height, false);
    dark = blur(blur(dark, width, height, true), width, height, false);
    const packed = new Uint8Array(width * height * 4);
    for (let i = 0; i < v.length; i++) {
      const scaled = Math.min(1, Math.max(0, v[i])) * 255;
      const hi = Math.floor(scaled);
      packed[i * 4] = hi;
      packed[i * 4 + 1] = Math.round((scaled - hi) * 255);
      packed[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, dark[i])) * 255);
      packed[i * 4 + 3] = 255;
    }
    const image = imageFrom(packed, width, height);
    this.base = { image, shader: shaderOf(image), width, height };
    this.baseKey = key;
    return this.base;
  }

  /** The curve table, one row of high bytes and one of low. */
  private curveShader(recipe: Recipe): SkShader {
    const key = curveKey(recipe);
    if (this.curve && key === this.curveBaked) return this.curve;
    const table = bakeCurves(recipe.crs);
    const packed = new Uint8Array(CURVE_SIZE * 2 * 4);
    for (let i = 0; i < CURVE_SIZE; i++) {
      for (let k = 0; k < 3; k++) {
        const scaled = Math.min(1, Math.max(0, table[i * 4 + k])) * 255;
        const hi = Math.floor(scaled);
        packed[i * 4 + k] = hi;
        packed[(CURVE_SIZE + i) * 4 + k] = Math.round((scaled - hi) * 255);
      }
      packed[i * 4 + 3] = 255;
      packed[(CURVE_SIZE + i) * 4 + 3] = 255;
    }
    this.curve = shaderOf(imageFrom(packed, CURVE_SIZE, 2));
    this.curveBaked = key;
    return this.curve;
  }

  /** The masks' curves and mixers as a table, baked again only when one changed; null when no mask has either. */
  private maskTableShader(masks: readonly Mask[]): SkShader | null {
    const key = JSON.stringify(masks.filter((mask) => !mask.off).slice(0, MAX_MASKS).map((mask) => mask.crs ?? null));
    if (key === this.maskTableBaked) return this.maskTableUsed ? this.maskTable : null;
    const table = maskTable(masks);
    this.maskTableBaked = key;
    this.maskTableUsed = table !== null;
    if (table) this.maskTable = shaderOf(imageFrom(table, MASK_TABLE_WIDTH, MASK_TABLE_HEIGHT));
    return table ? this.maskTable : null;
  }

  /** The profile's colour table (skia-looks.ts), made again only for another look. */
  private lookShader(profile: PhoneLook): SkShader | null {
    if (!profile.table || !profile.id) return null;
    if (this.lookTable && this.lookBaked === profile.id) return this.lookTable;
    this.lookTable = shaderOf(imageFrom(profile.table, TABLE_WIDTH, TABLE_HEIGHT));
    this.lookBaked = profile.id;
    return this.lookTable;
  }

  private blankShader(): SkShader {
    if (!this.blank) this.blank = shaderOf(imageFrom(Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 255 : 0)), 8, 8));
    return this.blank;
  }

  /** The masks' layers, drawn again only when their shapes change. */
  private maskShaders(masks: readonly Mask[], uniforms: ReturnType<typeof maskUniforms>): SkShader[] {
    const size = maskSize(this.original.width, this.original.height);
    return uniforms.slots.map((index, slot) => {
      const drawn = uniforms.detail[slot * 4 + 2] + uniforms.detail[slot * 4 + 3] > 0;
      if (!drawn) return this.blankShader();
      const key = `${size.width}x${size.height}:${shapeKey(masks[index], this.mattes)}`;
      const kept = this.maskLayers[slot];
      if (kept && kept.key === key) return kept.shader;
      const shader = shaderOf(drawLayer(masks[index], size.width, size.height, this.mattes, this.preview));
      this.maskLayers[slot] = { key, shader };
      return shader;
    });
  }

  /** The develop shader for `recipe`, drawing `view` pixels from `sources`. */
  private shader(
    recipe: Recipe,
    geometry: Geometry,
    sources: Sources,
    options: {
      before: boolean;
      background: [number, number, number];
      /** The pixels drawn, and where they sit in the whole picture (0–1). */
      view: Size;
      tile?: [number, number, number, number];
      /** The whole finished picture's size in pixels, as this draw makes it. */
      render: Size;
      /** Which of recipe.masks to tint red, as the Masks tab shows the one being made; -1 for none. */
      overlay?: number;
      overlayColour?: OverlayColour;
      clip?: { highlights: boolean; shadows: boolean };
    },
  ): SkShader {
    const gains = whiteBalanceGains(recipe.temp, recipe.tint);
    const preview = this.previewSources(recipe.spots);
    const base = this.baseFor(gains, preview);
    const curveOn = curvesInUse(recipe.crs);
    const curve = curveOn ? this.curveShader(recipe) : base.shader;
    const profile = phoneLook(recipe.crs);
    const lookTable = this.lookShader(profile) ?? base.shader;
    const masks = maskUniforms(recipe.masks);
    const maskChildren = this.maskShaders(recipe.masks, masks);
    const maskTableChild = this.maskTableShader(recipe.masks);
    const effect = effectFor(maskChildren.length);
    const fx = effectsFrom(recipe.crs);
    const mixer = mixerFrom(recipe.crs);
    const grading = gradingFrom(recipe.crs);
    // Lens corrections are part of the edit: Before shows the photo without them.
    const lens = options.before ? null : this.lensWarp(recipe);
    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height, lens);
    const size = outputSize(geometry, this.original.width, this.original.height);
    const px = (i: number): [number, number] => [sources.levels[i].width(), sources.levels[i].height()];
    const uniforms = {
      uOutToCentred: Array.from(mat3ToGl(mapping.outToCentred)),
      uCentredToSource: Array.from(mat3ToGl(mapping.centredToSource)),
      uHalf: mapping.half,
      uBarrel: mapping.barrel,
      uTile: options.tile ?? [0, 0, 1, 1],
      uView: [options.view.width, options.view.height],
      uGains: gains,
      uBackground: options.background,
      uExposure: recipe.exposure,
      uBrightness: recipe.brightness / 100,
      uContrast: recipe.contrast / 100,
      uHighlights: recipe.highlights / 100,
      uShadows: recipe.shadows / 100,
      uWhites: recipe.whites / 100,
      uBlacks: recipe.blacks / 100,
      uVibrance: recipe.vibrance / 100,
      uSaturation: recipe.saturation / 100,
      uMono: recipe.mono ? 1 : 0,
      uBypass: options.before ? 1 : 0,
      uSrcPx: px(0),
      uSrc1Px: px(1),
      uSrc2Px: px(2),
      uSrc3Px: px(3),
      uMaxLod: sources.maxLod,
      uViewLod: Math.max(0, Math.min(sources.maxLod, Math.log2(((sources.width / this.original.width) * size.width) / options.render.width))),
      uSrcScale: sources.width / this.original.width,
      uSharpen: fx.sharpen,
      uNoise: fx.noise,
      uColourNoise: fx.colourNoise,
      uTexture: fx.texture,
      uFringe: fx.fringe,
      uFringeHues: fx.fringeHues,
      uCalibration: columns(calibrationMatrix(recipe.crs)),
      uShadowTint: fx.shadowTint,
      uLensVignette: fx.lensVignette,
      uLensMain: [lens ? lens.fill : 0, lens?.g ?? 0, lens?.poly[4] ?? 0, lens?.vignettingAmount ?? 0],
      uLensPoly: lens ? lens.poly.slice(0, 4) : [1, 0, 0, 0],
      uLensRed: lens?.red ?? [1, 0, 0],
      uLensBlue: lens?.blue ?? [1, 0, 0],
      uLensVig: [lens?.gv ?? 0, ...(lens?.vignetting ?? [0, 0, 0])],
      uDehaze: fx.dehaze,
      uLookTone: profile.tone,
      uLook: profile.look,
      uClarity: fx.clarity,
      uBasePx: [base.width, base.height],
      uCurveOn: curveOn ? 1 : 0,
      uCurveN: CURVE_SIZE,
      uCentres: CENTRES,
      uMixHue: wrapped(mixer.hue),
      uMixSat: wrapped(mixer.saturation),
      uMixLum: wrapped(mixer.luminance),
      uGrey: wrapped(mixer.grey),
      uMixOn: mixer.inUse ? 1 : 0,
      uGrade: Array.from(grading.zones),
      uGradeShape: [grading.blending, grading.balance, grading.inUse ? 1 : 0],
      uVignette: fx.vignette,
      uVignetteHighlights: fx.vignetteHighlights,
      uOutAspect: size.width / size.height,
      uGrain: fx.grain,
      uOutPx: [options.render.width, options.render.height],
      uRenderScale: options.render.width / size.width,
      uMaskCount: masks.count,
      uOverlay: options.overlay !== undefined && options.overlay >= 0 ? masks.slots.indexOf(options.overlay) : -1,
      uOverlayColour: OVERLAY_COLOURS[options.overlayColour ?? 'red'],
      uClip: [options.clip?.highlights ? 1 : 0, options.clip?.shadows ? 1 : 0],
      uMaskPx: [maskSize(this.original.width, this.original.height).width, maskSize(this.original.width, this.original.height).height],
      uMaskInfo: Array.from(masks.info),
      uMaskLight: Array.from(masks.light),
      uMaskLight2: Array.from(masks.light2),
      uMaskTone: Array.from(masks.tone),
      uMaskLook: Array.from(masks.look),
      uMaskDetail: Array.from(masks.detail),
      uMaskBright: Array.from(masks.brightness),
      uMaskColour: Array.from(masks.colour),
      uMaskSamples: Array.from(masks.samples),
      uMaskGrade0: Array.from(masks.grade0),
      uMaskGrade1: Array.from(masks.grade1),
      uMaskGrade2: Array.from(masks.grade2),
      uMaskGradeOn: masks.gradeOn ? 1 : 0,
      uMaskTableOn: maskTableChild ? 1 : 0,
    };
    return effect.makeShaderWithChildren(processUniforms(effect, uniforms), [...sources.shaders, base.shader, curve, lookTable, maskTableChild ?? base.shader, ...maskChildren]);
  }

  /**
   * Draws the finished picture at 0, 0, `view` units across, onto `canvas`.
   * `density` is the screen's pixels per unit, so a phone's canvas (in
   * points) reads the photograph at the detail its pixels show.
   */
  draw(canvas: SkCanvas, recipe: Recipe, geometry: Geometry, view: Size, before = false, background: [number, number, number] = [0, 0, 0], density = 1, overlay = -1, extras: DrawExtras = {}): void {
    if (!this.preview) return;
    const sources = this.previewSources(recipe.spots);
    const paint = Skia.Paint();
    const { tile } = extras;
    // Zoomed in, the whole picture is drawn as big as the part on screen needs, so it is sharp.
    const render = tile ? { width: (view.width * density) / tile[2], height: (view.height * density) / tile[3] } : { width: view.width * density, height: view.height * density };
    paint.setShader(this.shader(recipe, geometry, sources, { before, background, view, render, overlay, tile, overlayColour: extras.overlayColour, clip: extras.clip }));
    canvas.drawRect(Skia.XYWHRect(0, 0, view.width, view.height), paint);
  }

  /** The finished picture as a Skia picture, for the editor's canvas. */
  picture(recipe: Recipe, geometry: Geometry, view: Size, before = false, background: [number, number, number] = [0, 0, 0], density = 1, overlay = -1, extras: DrawExtras = {}): SkPicture {
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, view.width, view.height));
    this.draw(canvas, recipe, geometry, view, before, background, density, overlay, extras);
    return recorder.finishRecordingAsPicture();
  }

  /** The finished picture's histogram, counted on a small copy. */
  histogram(recipe: Recipe, before = false): Histogram | null {
    if (!this.preview) return null;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const factor = HISTOGRAM_EDGE / Math.max(size.width, size.height);
    const width = Math.max(1, Math.round(size.width * factor));
    const height = Math.max(1, Math.round(size.height * factor));
    const surface = offscreen('histogram');
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color('black'));
    this.draw(canvas, recipe, recipe, { width, height }, before);
    surface.flush();
    const pixels = canvas.readPixels(0, 0, { width, height, ...RGBA });
    return pixels instanceof Uint8Array ? countPixels(pixels) : null;
  }

  /**
   * The Straighten angle that levels the photograph as it is turned and
   * flipped in `recipe`; null when it has no lines to level by.
   */
  straightenAngle(recipe: Recipe): number | null {
    const plain = this.plainGrey(recipe, 0);
    return plain ? levelAngle(plain.grey, plain.width, plain.height) : null;
  }

  /**
   * The photograph's brightness (0–1, top row first) in a small copy, turned
   * and flipped as in `recipe`, levelled by `angle`, uncropped and unwarped:
   * what Auto straighten and Upright look for lines in. `edge` is its longer
   * side: up to 256 on the histogram's surface, larger on the export's.
   */
  plainGrey(recipe: Recipe, angle: number, edge = HISTOGRAM_EDGE): { grey: Float32Array; width: number; height: number } | null {
    if (!this.preview) return null;
    const plain: Recipe = { ...freshRecipe(), crop: { ...FULL_CROP }, aspect: 'original', angle, turns: recipe.turns, flipH: recipe.flipH, flipV: recipe.flipV };
    const size = outputSize(plain, this.original.width, this.original.height);
    const side = Math.min(edge, EXPORT_TILE);
    const factor = side / Math.max(size.width, size.height);
    const width = Math.max(8, Math.round(size.width * factor));
    const height = Math.max(8, Math.round(size.height * factor));
    const surface = offscreen(side > HISTOGRAM_EDGE ? 'tile' : 'histogram');
    const canvas = surface.getCanvas();
    canvas.clear(Skia.Color('black'));
    this.draw(canvas, plain, plain, { width, height }, true);
    surface.flush();
    const pixels = canvas.readPixels(0, 0, { width, height, ...RGBA });
    if (!(pixels instanceof Uint8Array)) return null;
    const grey = new Float32Array(width * height);
    for (let i = 0; i < grey.length; i++) grey[i] = (0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2]) / 255;
    return { grey, width, height };
  }

  /**
   * Part of the preview (`box`, 0–1 of the photograph: x0, y0, x1, y1) with
   * `spots` healed in, as 8-bit pixels: where Remove looks for a new spot's
   * source. `width` and `height` are the whole preview's.
   */
  retouchedPixels(spots: readonly Spot[], box: readonly [number, number, number, number]): { pixels: Pixels; left: number; top: number; width: number; height: number } | null {
    if (!this.preview) return null;
    const { width, height } = this.previewSize;
    this.previewPixels ??= readRgba(this.preview);
    let whole = this.previewPixels;
    if (spots.length) {
      whole = whole.slice();
      applySpots(whole, width, height, spots);
    }
    const left = Math.max(0, Math.min(width - 1, Math.floor(box[0] * width)));
    const top = Math.max(0, Math.min(height - 1, Math.floor(box[1] * height)));
    const right = Math.max(left + 1, Math.min(width, Math.ceil(box[2] * width)));
    const bottom = Math.max(top + 1, Math.min(height, Math.ceil(box[3] * height)));
    const w = right - left;
    const h = bottom - top;
    const data = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row++) data.set(whole.subarray(((top + row) * width + left) * 4, ((top + row) * width + right) * 4), row * w * 4);
    return { pixels: { data, width: w, height: h }, left, top, width, height };
  }

  /**
   * The photograph's own colour (linear RGB, before any edit) under a point
   * of the picture as drawn with `geometry`, averaged over a small patch.
   * Null off the picture. For the white balance and colour pickers.
   */
  sourceColour(recipe: Recipe, geometry: Geometry, u: number, v: number): [number, number, number] | null {
    const picks = this.picks;
    if (!picks) return null;
    const mapping = sourceMapping(geometry, warpFrom(recipe.crs), this.original.width, this.original.height, this.lensWarp(recipe));
    const [x, y] = sourcePoint(mapping, u, v);
    if (!(x >= 0 && y >= 0 && x <= 1 && y <= 1)) return null;
    const cx = Math.min(picks.width - 1, Math.floor(x * picks.width));
    const cy = Math.min(picks.height - 1, Math.floor(y * picks.height));
    const sum: [number, number, number] = [0, 0, 0];
    let count = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || py < 0 || px >= picks.width || py >= picks.height) continue;
        const i = (py * picks.width + px) * 3;
        sum[0] += picks.data[i];
        sum[1] += picks.data[i + 1];
        sum[2] += picks.data[i + 2];
        count++;
      }
    }
    return count ? [sum[0] / count, sum[1] / count, sum[2] / count] : null;
  }

  /**
   * The whole photograph's average colour (linear RGB, before any edit):
   * what Auto white balance makes grey.
   */
  averageColour(): [number, number, number] | null {
    const picks = this.picks;
    if (!picks) return null;
    const sum: [number, number, number] = [0, 0, 0];
    const count = picks.width * picks.height;
    for (let i = 0; i < count * 3; i += 3) {
      sum[0] += picks.data[i];
      sum[1] += picks.data[i + 1];
      sum[2] += picks.data[i + 2];
    }
    return [sum[0] / count, sum[1] / count, sum[2] / count];
  }

  /**
   * The finished picture at full size as a JPEG, drawn from `full`: the
   * whole original, upright. `onProgress` hears 0–1 as the tiles are drawn.
   */
  async saveJpeg(full: SkImage, recipe: Recipe, quality = 95, onProgress?: (share: number) => void): Promise<{ bytes: Uint8Array; width: number; height: number }> {
    if (!this.preview) throw new Error('The photo is not open.');
    let source = full;
    if (Math.max(source.width(), source.height()) > MAX_SAVE_EDGE) source = scaledTo(source, MAX_SAVE_EDGE);
    if (recipe.spots.length) {
      const pixels = readRgba(source);
      applySpots(pixels, source.width(), source.height(), recipe.spots);
      source = imageFrom(pixels, source.width(), source.height());
    }
    const scale = source.width() / this.original.width;
    const size = outputSize(recipe, this.original.width, this.original.height);
    const width = Math.max(1, Math.round(size.width * Math.min(1, scale)));
    const height = Math.max(1, Math.round(size.height * Math.min(1, scale)));
    const neighbours = needsNeighbours(effectsFrom(recipe.crs)) || masksNeedNeighbours(recipe.masks) || scale < 0.8;
    const levels = neighbours ? levelsOf(source) : [source, source, source, source];
    const sources: Sources = {
      levels,
      shaders: levels.map(shaderOf),
      width: source.width(),
      height: source.height(),
      maxLod: neighbours ? SOURCE_LEVELS - 1 : 0,
    };
    const out = new Uint8Array(width * height * 4);
    const surface = offscreen('tile');
    const tiles = Math.ceil(width / EXPORT_TILE) * Math.ceil(height / EXPORT_TILE);
    let done = 0;
    for (let y0 = 0; y0 < height; y0 += EXPORT_TILE) {
      for (let x0 = 0; x0 < width; x0 += EXPORT_TILE) {
        const tw = Math.min(EXPORT_TILE, width - x0);
        const th = Math.min(EXPORT_TILE, height - y0);
        const canvas = surface.getCanvas();
        canvas.clear(Skia.Color('black'));
        const paint = Skia.Paint();
        paint.setShader(
          this.shader(recipe, recipe, sources, {
            before: false,
            background: [0, 0, 0],
            view: { width: tw, height: th },
            tile: [x0 / width, y0 / height, tw / width, th / height],
            render: { width, height },
          }),
        );
        canvas.drawRect(Skia.XYWHRect(0, 0, tw, th), paint);
        surface.flush();
        const pixels = canvas.readPixels(0, 0, { width: tw, height: th, ...RGBA });
        if (!(pixels instanceof Uint8Array)) throw new Error('This phone could not draw the saved copy.');
        for (let row = 0; row < th; row++) {
          out.set(pixels.subarray(row * tw * 4, (row + 1) * tw * 4), ((y0 + row) * width + x0) * 4);
        }
        done++;
        onProgress?.(done / tiles);
        // A frame between tiles, so the progress shows and the phone answers.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    const bytes = imageFrom(out, width, height).encodeToBytes(ImageFormat.JPEG, quality);
    if (!bytes || bytes.length === 0) throw new Error('This phone could not make the JPEG.');
    return { bytes, width, height };
  }

  dispose(): void {
    this.preview = null;
    this.previewPixels = null;
    this.sources = null;
    this.base = null;
    this.curve = null;
    this.lookTable = null;
    this.lookBaked = null;
    this.maskLayers = [];
    this.mattes = {};
    this.picks = null;
  }
}
