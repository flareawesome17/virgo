/**
 * Camera RAW files in the editor (Phase 5b).
 *
 * LibRaw (compiled to WebAssembly, run in raw.worker.ts) develops the
 * sensor's data into linear sRGB at 16 bits. The sensor's white is placed a
 * stop above the screen's white, as a camera's own JPEG would be, and the
 * pixels go to the graphics card as half-floats, so the stop above white is
 * kept: Exposure −1 brings back a sky that looks blown at first.
 *
 * The pixels are stored sRGB-encoded (the same curve carried on past 1.0),
 * so every shader reads them exactly as it reads a JPEG's.
 */
import type { CameraDetails } from './lens';

/** RAW kinds Virgo takes, by file extension. Keep in step with the API's list. */
export const RAW_TYPES: Readonly<Record<string, string>> = {
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  cr3: 'image/x-canon-cr3',
  nef: 'image/x-nikon-nef',
  nrw: 'image/x-nikon-nrw',
  arw: 'image/x-sony-arw',
  raf: 'image/x-fuji-raf',
  orf: 'image/x-olympus-orf',
  rw2: 'image/x-panasonic-rw2',
  pef: 'image/x-pentax-pef',
  srw: 'image/x-samsung-srw',
  rwl: 'image/x-leica-rwl',
  '3fr': 'image/x-hasselblad-3fr',
  iiq: 'image/x-phaseone-iiq',
};

const RAW_TYPE_SET = new Set(Object.values(RAW_TYPES));

/** The RAW type a file name says it is, or null for anything else. */
export function rawTypeForName(name: string | null | undefined): string | null {
  const ext = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return (ext && RAW_TYPES[ext]) || null;
}

export function isRawType(contentType: string | null | undefined): boolean {
  return !!contentType && RAW_TYPE_SET.has(contentType.toLowerCase());
}

/** For `accept=` on file inputs: browsers rarely know RAW types, so by extension. */
export const RAW_ACCEPT = Object.keys(RAW_TYPES).map((ext) => `.${ext}`).join(',');

/** How far the sensor's white sits above the screen's, in stops. */
export const RAW_LIFT_EV = 1;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** A number as the bits of a half-float (IEEE 754 binary16), rounded to nearest. */
export function toHalf(value: number): number {
  f32[0] = value;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
  const mant = x & 0x7fffff;
  if (exp >= 31) return sign | 0x7c00;
  if (exp <= 0) {
    if (exp < -10) return sign;
    const m = (mant | 0x800000) >> (1 - exp);
    return sign | ((m + 0x1000) >> 13);
  }
  // A carry out of the mantissa rounds up into the exponent, as it should.
  return (sign | (exp << 10) | (mant >> 13)) + ((mant >> 12) & 1);
}

export function fromHalf(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exp = (bits >> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) return sign * mant * 2 ** -24;
  if (exp === 31) return mant ? NaN : sign * Infinity;
  return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

function encode(linear: number): number {
  return linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
}

export interface RawTables {
  /** LibRaw's 16-bit linear value → half-float bits, sRGB-encoded, lifted. */
  half: Uint16Array;
  /** The same, clipped to 8 bits, for the pickers, the finders and computers without float drawing. */
  byte: Uint8Array;
}

let tables: RawTables | null = null;

export function rawTables(): RawTables {
  if (tables) return tables;
  const half = new Uint16Array(65536);
  const byte = new Uint8Array(65536);
  const lift = 2 ** RAW_LIFT_EV;
  for (let i = 0; i < 65536; i++) {
    const value = encode((i / 65535) * lift);
    half[i] = toHalf(value);
    byte[i] = Math.round(Math.min(1, Math.max(0, value)) * 255);
  }
  tables = { half, byte };
  return tables;
}

/** The parts of LibRaw's interface used here (so tests can pass the real one). */
export interface LibRawLike {
  open(buffer: Uint8Array): void;
  unpack(): void;
  dcrawProcess(): void;
  dcrawMakeMemImage(): { width: number; height: number; colors: number; bits: number; data: Uint8Array };
  getIWidth(): number;
  getIHeight(): number;
  getFlip(): number;
  setHalfSize(value: number): void;
  setOutputBps(value: number): void;
  setGamma(index: number, value: number): void;
  setNoAutoBright(value: number): void;
  setOutputColor(value: number): void;
  setUseCameraWb(value: number): void;
  setHighlight(value: number): void;
  setBright(value: number): void;
  dispose(): void;
  /** What the file says about the camera and lens; read after open. */
  getIParams?(): { make: string; model: string; normalized_make?: string; normalized_model?: string };
  getLensInfo?(): { Lens: string; LensMake: string; FocalLengthIn35mmFormat: number };
  getImgOther?(): { aperture: number; focal_len: number };
}

export interface DevelopOptions {
  /** Half size: no demosaic, a quarter of the pixels; for editing. */
  half: boolean;
  /** The long edge to fit within, or 0 for as decoded. */
  maxEdge: number;
  /** Half-float RGBA, keeping the stop above white. */
  deep: boolean;
  /** 8-bit RGBA, clipped at white. */
  rgba: boolean;
}

export interface Developed {
  width: number;
  height: number;
  /** The photograph's full developed size, upright — what crops and spots are measured in. */
  full: { width: number; height: number };
  deep?: Uint16Array<ArrayBuffer>;
  rgba?: Uint8ClampedArray<ArrayBuffer>;
  /** The camera and lens, for lens corrections. */
  camera?: CameraDetails;
}

/** The camera and lens LibRaw read from the file, or undefined when it read none. */
export function rawCameraDetails(raw: LibRawLike): CameraDetails | undefined {
  const details: CameraDetails = {};
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
  const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);
  try {
    const params = raw.getIParams?.();
    details.make = text(params?.make);
    details.model = text(params?.model);
    const lens = raw.getLensInfo?.();
    details.lens = text(lens?.Lens);
    details.lensMake = text(lens?.LensMake);
    details.focal35 = positive(lens?.FocalLengthIn35mmFormat);
    const other = raw.getImgOther?.();
    details.focal = positive(other?.focal_len);
    details.aperture = positive(other?.aperture);
  } catch {
    return undefined;
  }
  for (const key of Object.keys(details) as (keyof CameraDetails)[]) if (details[key] === undefined) delete details[key];
  return Object.keys(details).length ? details : undefined;
}

/** LibRaw's orientation codes 5 and 6 are quarter turns. */
function upright(width: number, height: number, flip: number): { width: number; height: number } {
  return flip & 4 ? { width: height, height: width } : { width, height };
}

/** Develops `bytes` with `raw`, a LibRaw that is ready and is disposed of here. */
export function developRaw(raw: LibRawLike, bytes: Uint8Array, options: DevelopOptions): Developed {
  try {
    raw.setHalfSize(0);
    raw.open(bytes);
    const full = upright(raw.getIWidth(), raw.getIHeight(), raw.getFlip());
    const camera = rawCameraDetails(raw);
    if (options.half) {
      // Half size is decided when the file is opened.
      raw.setHalfSize(1);
      raw.open(bytes);
    }
    raw.setOutputBps(16);
    raw.setGamma(0, 1);
    raw.setGamma(1, 1);
    raw.setNoAutoBright(1);
    raw.setBright(1);
    raw.setOutputColor(1);
    raw.setUseCameraWb(1);
    // Clip each channel at the sensor's white, so highlights stay neutral.
    raw.setHighlight(0);
    raw.unpack();
    raw.dcrawProcess();
    const image = raw.dcrawMakeMemImage();
    if (image.bits !== 16 || (image.colors !== 3 && image.colors !== 1)) {
      throw new Error('LibRaw gave back pixels it was not asked for.');
    }
    const source = new Uint16Array(image.data.buffer, image.data.byteOffset, image.width * image.height * image.colors);
    const shrunk = shrink(source, image.width, image.height, image.colors, options.maxEdge);
    return { width: shrunk.width, height: shrunk.height, full, ...pack(shrunk, image.colors, options), ...(camera ? { camera } : {}) };
  } finally {
    raw.dispose();
  }
}

interface Plane {
  data: Uint16Array;
  width: number;
  height: number;
}

/** Box-averages `data` down so its long edge fits `maxEdge`. */
export function shrink(data: Uint16Array, width: number, height: number, colors: number, maxEdge: number): Plane {
  const long = Math.max(width, height);
  if (!maxEdge || long <= maxEdge) return { data, width, height };
  const factor = maxEdge / long;
  const outW = Math.max(1, Math.round(width * factor));
  const outH = Math.max(1, Math.round(height * factor));
  const out = new Uint16Array(outW * outH * colors);
  const sums = new Float64Array(outW * colors);
  const xFrom = new Int32Array(outW + 1);
  for (let x = 0; x <= outW; x++) xFrom[x] = Math.min(width, Math.round((x * width) / outW));
  for (let oy = 0; oy < outH; oy++) {
    const y0 = Math.round((oy * height) / outH);
    const y1 = Math.max(y0 + 1, Math.round(((oy + 1) * height) / outH));
    sums.fill(0);
    for (let y = y0; y < y1; y++) {
      const row = y * width * colors;
      for (let ox = 0; ox < outW; ox++) {
        for (let x = xFrom[ox]; x < Math.max(xFrom[ox] + 1, xFrom[ox + 1]); x++) {
          for (let c = 0; c < colors; c++) sums[ox * colors + c] += data[row + x * colors + c];
        }
      }
    }
    for (let ox = 0; ox < outW; ox++) {
      const count = (y1 - y0) * Math.max(1, xFrom[ox + 1] - xFrom[ox]);
      for (let c = 0; c < colors; c++) out[(oy * outW + ox) * colors + c] = Math.round(sums[ox * colors + c] / count);
    }
  }
  return { data: out, width: outW, height: outH };
}

function pack(plane: Plane, colors: number, options: DevelopOptions): Pick<Developed, 'deep' | 'rgba'> {
  const { half, byte } = rawTables();
  const pixels = plane.width * plane.height;
  const deep = options.deep ? new Uint16Array(pixels * 4) : undefined;
  const rgba = options.rgba ? new Uint8ClampedArray(pixels * 4) : undefined;
  const one = toHalf(1);
  for (let i = 0, j = 0; i < pixels; i++, j += 4) {
    const at = i * colors;
    const r = plane.data[at];
    const g = colors === 3 ? plane.data[at + 1] : r;
    const b = colors === 3 ? plane.data[at + 2] : r;
    if (deep) {
      deep[j] = half[r];
      deep[j + 1] = half[g];
      deep[j + 2] = half[b];
      deep[j + 3] = one;
    }
    if (rgba) {
      rgba[j] = byte[r];
      rgba[j + 1] = byte[g];
      rgba[j + 2] = byte[b];
      rgba[j + 3] = 255;
    }
  }
  return { deep, rgba };
}

/** What a LibRaw error means to the person editing. */
export function rawProblem(err: unknown): string {
  const code = typeof err === 'object' && err && 'code' in err ? Number((err as { code: unknown }).code) : NaN;
  // LIBRAW_FILE_UNSUPPORTED, LIBRAW_UNSUFFICIENT_MEMORY or LIBRAW_TOO_BIG, LIBRAW_DATA_ERROR, LIBRAW_IO_ERROR.
  if (code === -2) return 'This camera’s RAW files can’t be opened in the editor yet.';
  if (code === -100007 || code === -100012) return 'This RAW file is too big to open on this computer.';
  if (code === -100008 || code === -100009) return 'This RAW file looks damaged; it could not be read.';
  if (err instanceof RangeError || (err instanceof Error && /memory|allocate/i.test(err.message))) {
    return 'This RAW file is too big to open on this computer.';
  }
  return 'This RAW file could not be opened.';
}
