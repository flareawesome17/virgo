/**
 * Camera RAW files in the editor (Phase 5b; desktop only since L2b).
 *
 * The desktop app's server develops them with virgo-raw (LibRaw, built into a
 * program of its own: desktop/raw, run by native-raw.ts) into linear sRGB at
 * 16 bits. The website has no RAW decoder; a RAW opened there says it opens
 * in the desktop app.
 *
 * Here the sensor's white is placed a stop above the screen's white, as a
 * camera's own JPEG would be, and the pixels go to the graphics card as
 * half-floats, so the stop above white is kept: Exposure −1 brings back a sky
 * that looks blown at first.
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

/**
 * Older RAW kinds the desktop Library opens from the computer (its decoder
 * reads them) but that can't be uploaded, so they stay out of RAW_TYPES.
 */
export const LIBRARY_RAW_TYPES: Readonly<Record<string, string>> = {
  crw: 'image/x-canon-crw',
  erf: 'image/x-epson-erf',
  mos: 'image/x-leaf-mos',
  sr2: 'image/x-sony-sr2',
  srf: 'image/x-sony-srf',
};

const RAW_TYPE_SET = new Set([...Object.values(RAW_TYPES), ...Object.values(LIBRARY_RAW_TYPES)]);

/** The RAW type a file name says it is, or null for anything else. */
export function rawTypeForName(name: string | null | undefined): string | null {
  const ext = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return (ext && RAW_TYPES[ext]) || null;
}

/** The RAW type of a photo in the desktop Library, which opens a few more kinds than can be uploaded. */
export function libraryRawType(name: string | null | undefined): string | null {
  const ext = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return (ext && (RAW_TYPES[ext] ?? LIBRARY_RAW_TYPES[ext])) || null;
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

export interface DevelopOptions {
  /** Half size: a quarter of the pixels, for editing. */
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

/** What virgo-raw says before its pixels (see native-raw.ts). */
export interface DevelopedHeader {
  width: number;
  height: number;
  colors: number;
  full: { width: number; height: number };
  camera?: CameraDetails;
}

/**
 * The desktop server's answer as the editor's pixels: `bytes` holds
 * width × height × colors 16-bit values, little-endian.
 */
export function readDeveloped(header: DevelopedHeader, bytes: ArrayBuffer, options: Pick<DevelopOptions, 'deep' | 'rgba'>): Developed {
  const count = header.width * header.height * header.colors;
  if (bytes.byteLength !== count * 2) throw new Error('This RAW file could not be opened.');
  const plane = { data: new Uint16Array(bytes), width: header.width, height: header.height };
  return {
    width: header.width,
    height: header.height,
    full: header.full,
    ...pack(plane, header.colors, options),
    ...(header.camera ? { camera: header.camera } : {}),
  };
}

interface Plane {
  data: Uint16Array;
  width: number;
  height: number;
}

function pack(plane: Plane, colors: number, options: Pick<DevelopOptions, 'deep' | 'rgba'>): Pick<Developed, 'deep' | 'rgba'> {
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

/** What a LibRaw error code (virgo-raw's) means to the person editing. */
export function rawProblem(code: number): string {
  // LIBRAW_FILE_UNSUPPORTED, LIBRAW_UNSUFFICIENT_MEMORY or LIBRAW_TOO_BIG, LIBRAW_DATA_ERROR, LIBRAW_IO_ERROR.
  if (code === -2) return 'This camera’s RAW files can’t be opened in the editor yet.';
  if (code === -100007 || code === -100012) return 'This RAW file is too big to open on this computer.';
  if (code === -100008 || code === -100009) return 'This RAW file looks damaged; it could not be read.';
  return 'This RAW file could not be opened.';
}
