/**
 * Camera details carried onto a saved copy.
 *
 * A browser's JPEG encoder writes pixels and nothing else, so a copy saved
 * from the editor would lose when it was taken, the camera, the lens and the
 * exposure — and with the date gone it would sort to the day it was saved.
 * This lifts the original's Exif block and puts it into the new file.
 *
 * Three things in it are made true of the copy first:
 *   - Orientation becomes 1. The editor drew the picture upright, and a viewer
 *     honouring the old value would turn it a second time.
 *   - The embedded thumbnail is unlinked. It shows the photograph before the
 *     edit, and some file browsers show it instead of the picture.
 *   - PixelXDimension and PixelYDimension, where present, get the new size.
 */

import type { CameraDetails } from './lens';

const SOI = 0xd8;
const APP0 = 0xe0;
const APP1 = 0xe1;
const SOS = 0xda;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

const TAG_ORIENTATION = 0x0112;
const TAG_EXIF_IFD = 0x8769;
const TAG_PIXEL_X = 0xa002;
const TAG_PIXEL_Y = 0xa003;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;

interface Segment {
  marker: number;
  /** Offset of the 0xFF that starts it. */
  start: number;
  /** Offset just past it. */
  end: number;
}

/** The segments before the image data, or null if this is not a JPEG. */
function headerSegments(bytes: Uint8Array): Segment[] | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const segments: Segment[] = [];
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return segments;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === SOS) return segments;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2 || at + 2 + length > bytes.length) return segments;
    segments.push({ marker, start: at, end: at + 2 + length });
    at += 2 + length;
  }
  return segments;
}

function isExif(bytes: Uint8Array, segment: Segment): boolean {
  if (segment.marker !== APP1) return false;
  return EXIF_HEADER.every((value, i) => bytes[segment.start + 4 + i] === value);
}

class Tiff {
  readonly view: DataView;
  readonly little: boolean;
  constructor(view: DataView) {
    this.view = view;
    this.little = view.getUint16(0) === 0x4949;
  }
  u16(at: number): number {
    return this.view.getUint16(at, this.little);
  }
  u32(at: number): number {
    return this.view.getUint32(at, this.little);
  }
  setU16(at: number, value: number): void {
    this.view.setUint16(at, value, this.little);
  }
  setU32(at: number, value: number): void {
    this.view.setUint32(at, value, this.little);
  }
  /** The entries of the directory at `offset`, as offsets of each 12-byte entry. */
  entries(offset: number): number[] | null {
    if (offset + 2 > this.view.byteLength) return null;
    const count = this.u16(offset);
    if (offset + 2 + count * 12 + 4 > this.view.byteLength) return null;
    return Array.from({ length: count }, (_, i) => offset + 2 + i * 12);
  }
}

function setNumber(tiff: Tiff, entry: number, value: number): void {
  const type = tiff.u16(entry + 2);
  if (type === TYPE_SHORT) tiff.setU16(entry + 8, Math.min(value, 0xffff));
  else if (type === TYPE_LONG) tiff.setU32(entry + 8, value);
}

/**
 * The original's Exif segment, ready to put into a copy of `width` × `height`,
 * or null when the original has none (a PNG, or a JPEG without one).
 */
export function cameraDetails(original: Uint8Array, width: number, height: number): Uint8Array | null {
  const segments = headerSegments(original);
  const exif = segments?.find((segment) => isExif(original, segment));
  if (!exif) return null;

  const copy = original.slice(exif.start, exif.end);
  const tiffStart = 4 + EXIF_HEADER.length;
  const view = new DataView(copy.buffer, copy.byteOffset + tiffStart, copy.length - tiffStart);
  if (view.byteLength < 8) return null;
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const tiff = new Tiff(view);
  if (tiff.u16(2) !== 0x2a) return null;

  const ifd0 = tiff.u32(4);
  const entries = tiff.entries(ifd0);
  if (!entries) return null;

  let exifIfd: number | null = null;
  for (const entry of entries) {
    const tag = tiff.u16(entry);
    if (tag === TAG_ORIENTATION) setNumber(tiff, entry, 1);
    if (tag === TAG_EXIF_IFD) exifIfd = tiff.u32(entry + 8);
  }
  // IFD0's last four bytes point at IFD1, the thumbnail. Zero ends the chain.
  tiff.setU32(ifd0 + 2 + entries.length * 12, 0);

  if (exifIfd !== null) {
    for (const entry of tiff.entries(exifIfd) ?? []) {
      const tag = tiff.u16(entry);
      if (tag === TAG_PIXEL_X) setNumber(tiff, entry, width);
      if (tag === TAG_PIXEL_Y) setNumber(tiff, entry, height);
    }
  }
  return copy;
}

/**
 * `jpeg` with `details` put in after its JFIF header (or straight after the
 * start marker when it has none). Any Exif already in `jpeg` is dropped.
 */
export function withCameraDetails(jpeg: Uint8Array, details: Uint8Array): Uint8Array {
  const segments = headerSegments(jpeg);
  if (!segments) return jpeg;
  const kept = segments.filter((segment) => !isExif(jpeg, segment));
  const jfif = kept[0]?.marker === APP0 ? kept[0] : null;
  const insertAt = jfif ? jfif.end : 2;

  const parts: Uint8Array[] = [jpeg.subarray(0, insertAt), details];
  let at = insertAt;
  for (const segment of segments) {
    if (segment.start < insertAt) continue;
    if (isExif(jpeg, segment)) {
      parts.push(jpeg.subarray(at, segment.start));
      at = segment.end;
    }
  }
  parts.push(jpeg.subarray(at));

  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}


// ---------------------------------------------------------------- reading

const TAG_MAKE = 0x010f;
const TAG_MODEL = 0x0110;
const TAG_F_NUMBER = 0x829d;
const TAG_FOCAL = 0x920a;
const TAG_FOCAL_35 = 0xa405;
const TAG_LENS_MAKE = 0xa433;
const TAG_LENS_MODEL = 0xa434;
const TYPE_ASCII = 2;
const TYPE_RATIONAL = 5;

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function entryValue(tiff: Tiff, entry: number): string | number | null {
  const type = tiff.u16(entry + 2);
  const count = tiff.u32(entry + 4);
  const size = (TYPE_SIZE[type] ?? 0) * count;
  if (size === 0 || size > 512) return null;
  const at = size <= 4 ? entry + 8 : tiff.u32(entry + 8);
  if (at + size > tiff.view.byteLength) return null;
  if (type === TYPE_ASCII) {
    let text = '';
    for (let i = 0; i < count; i++) {
      const code = tiff.view.getUint8(at + i);
      if (code === 0) break;
      text += String.fromCharCode(code);
    }
    const trimmed = text.trim();
    return trimmed || null;
  }
  if (type === TYPE_SHORT) return tiff.u16(at);
  if (type === TYPE_LONG) return tiff.u32(at);
  if (type === TYPE_RATIONAL) {
    const denominator = tiff.u32(at + 4);
    return denominator ? tiff.u32(at) / denominator : null;
  }
  return null;
}

/**
 * The camera, lens, focal length and aperture a JPEG says it was taken with,
 * for lens corrections. Null when it says none of them.
 */
export function readCameraDetails(original: Uint8Array): CameraDetails | null {
  const segments = headerSegments(original);
  const exif = segments?.find((segment) => isExif(original, segment));
  if (!exif) return null;
  const tiffStart = exif.start + 4 + EXIF_HEADER.length;
  if (exif.end - tiffStart < 8) return null;
  const view = new DataView(original.buffer, original.byteOffset + tiffStart, exif.end - tiffStart);
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const tiff = new Tiff(view);
  if (tiff.u16(2) !== 0x2a) return null;

  const details: CameraDetails = {};
  const text = (value: string | number | null) => (typeof value === 'string' ? value : undefined);
  const positive = (value: string | number | null) => (typeof value === 'number' && value > 0 && Number.isFinite(value) ? value : undefined);
  let exifIfd: number | null = null;
  for (const entry of tiff.entries(tiff.u32(4)) ?? []) {
    const tag = tiff.u16(entry);
    if (tag === TAG_MAKE) details.make = text(entryValue(tiff, entry));
    else if (tag === TAG_MODEL) details.model = text(entryValue(tiff, entry));
    else if (tag === TAG_EXIF_IFD) exifIfd = tiff.u32(entry + 8);
  }
  if (exifIfd !== null) {
    for (const entry of tiff.entries(exifIfd) ?? []) {
      const tag = tiff.u16(entry);
      if (tag === TAG_F_NUMBER) details.aperture = positive(entryValue(tiff, entry));
      else if (tag === TAG_FOCAL) details.focal = positive(entryValue(tiff, entry));
      else if (tag === TAG_FOCAL_35) details.focal35 = positive(entryValue(tiff, entry));
      else if (tag === TAG_LENS_MAKE) details.lensMake = text(entryValue(tiff, entry));
      else if (tag === TAG_LENS_MODEL) details.lens = text(entryValue(tiff, entry));
    }
  }
  for (const key of Object.keys(details) as (keyof CameraDetails)[]) if (details[key] === undefined) delete details[key];
  return Object.keys(details).length ? details : null;
}

// ---------------------------------------------------------------- writing

/**
 * What a copy made from a RAW says about itself (Send to Virgo, L3).
 *
 * A RAW is not a JPEG, so `cameraDetails` has no Exif block to lift from it,
 * and a copy without one sorts in the album by the day it was sent, not the
 * moment it was taken. This writes a small block from what the Library
 * already knows: when, the camera, the lens and the exposure.
 */
export interface WrittenDetails {
  make?: string | null;
  model?: string | null;
  lens?: string | null;
  /** Local time as the camera recorded it, `YYYY-MM-DDTHH:MM:SS(.mmm)`. */
  taken?: string | null;
  iso?: number | null;
  /** Seconds. */
  shutter?: number | null;
  aperture?: number | null;
  focal?: number | null;
  width: number;
  height: number;
}

const TAG_SOFTWARE = 0x0131;
const TAG_EXPOSURE = 0x829a;
const TAG_ISO = 0x8827;
const TAG_EXIF_VERSION = 0x9000;
const TAG_TAKEN = 0x9003;
const TAG_DIGITIZED = 0x9004;
const TAG_SUBSEC_TAKEN = 0x9291;
const TYPE_UNDEFINED = 7;

interface Field {
  tag: number;
  type: number;
  count: number;
  bytes: Uint8Array;
}

function asciiField(tag: number, text: string): Field {
  // Exif's ASCII is seven-bit; anything else is dropped rather than mangled.
  const clean = [...text].filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) < 0x7f).join('').slice(0, 250);
  const bytes = new Uint8Array(clean.length + 1);
  for (let i = 0; i < clean.length; i++) bytes[i] = clean.charCodeAt(i);
  return { tag, type: TYPE_ASCII, count: bytes.length, bytes };
}

function numberField(tag: number, type: typeof TYPE_SHORT | typeof TYPE_LONG, value: number): Field {
  const bytes = new Uint8Array(type === TYPE_SHORT ? 2 : 4);
  const view = new DataView(bytes.buffer);
  if (type === TYPE_SHORT) view.setUint16(0, Math.min(Math.max(Math.round(value), 0), 0xffff), true);
  else view.setUint32(0, Math.min(Math.max(Math.round(value), 0), 0xffffffff), true);
  return { tag, type, count: 1, bytes };
}

function rationalField(tag: number, numerator: number, denominator: number): Field {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, Math.round(numerator), true);
  view.setUint32(4, Math.round(denominator), true);
  return { tag, type: TYPE_RATIONAL, count: 1, bytes };
}

/** An exposure time as cameras write it: 1/250, not 0.004. */
function exposureField(seconds: number): Field {
  if (seconds < 1) return rationalField(TAG_EXPOSURE, 1, Math.round(1 / seconds));
  return rationalField(TAG_EXPOSURE, seconds * 10, 10);
}

const usable = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 2024-05-01T10:20:30.120 → "2024:05:01 10:20:30" and "120". */
function exifTime(taken: string | null | undefined): { when: string; subsec: string | null } | null {
  const m = taken?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/);
  if (!m) return null;
  return { when: `${m[1]}:${m[2]}:${m[3]} ${m[4]}:${m[5]}:${m[6]}`, subsec: m[7] ?? null };
}

function ifdLength(fields: Field[]): number {
  let length = 2 + fields.length * 12 + 4;
  for (const field of fields) if (field.bytes.length > 4) length += field.bytes.length + (field.bytes.length % 2);
  return length;
}

/** Writes one directory at `at`, its long values straight after it. */
function writeIfd(out: Uint8Array, view: DataView, at: number, fields: Field[], next: number): void {
  view.setUint16(at, fields.length, true);
  let data = at + 2 + fields.length * 12 + 4;
  fields.forEach((field, i) => {
    const entry = at + 2 + i * 12;
    view.setUint16(entry, field.tag, true);
    view.setUint16(entry + 2, field.type, true);
    view.setUint32(entry + 4, field.count, true);
    if (field.bytes.length <= 4) out.set(field.bytes, entry + 8);
    else {
      view.setUint32(entry + 8, data, true);
      out.set(field.bytes, data);
      data += field.bytes.length + (field.bytes.length % 2);
    }
  });
  view.setUint32(at + 2 + fields.length * 12, next, true);
}

/** An Exif segment (APP1) for a copy `width` × `height`, upright, ready for `withCameraDetails`. */
export function writtenCameraDetails(info: WrittenDetails): Uint8Array {
  const ifd0: Field[] = [];
  if (info.make) ifd0.push(asciiField(TAG_MAKE, info.make));
  if (info.model) ifd0.push(asciiField(TAG_MODEL, info.model));
  ifd0.push(numberField(TAG_ORIENTATION, TYPE_SHORT, 1));
  ifd0.push(asciiField(TAG_SOFTWARE, 'Virgo'));
  const pointer = numberField(TAG_EXIF_IFD, TYPE_LONG, 0);
  ifd0.push(pointer);

  const exif: Field[] = [];
  if (usable(info.shutter)) exif.push(exposureField(info.shutter));
  if (usable(info.aperture)) exif.push(rationalField(TAG_F_NUMBER, info.aperture * 10, 10));
  if (usable(info.iso)) exif.push(numberField(TAG_ISO, TYPE_SHORT, info.iso));
  exif.push({ tag: TAG_EXIF_VERSION, type: TYPE_UNDEFINED, count: 4, bytes: new Uint8Array([0x30, 0x32, 0x33, 0x32]) });
  const time = exifTime(info.taken);
  if (time) {
    exif.push(asciiField(TAG_TAKEN, time.when));
    exif.push(asciiField(TAG_DIGITIZED, time.when));
    if (time.subsec) exif.push(asciiField(TAG_SUBSEC_TAKEN, time.subsec));
  }
  if (usable(info.focal)) exif.push(rationalField(TAG_FOCAL, info.focal * 10, 10));
  exif.push(numberField(TAG_PIXEL_X, TYPE_LONG, info.width));
  exif.push(numberField(TAG_PIXEL_Y, TYPE_LONG, info.height));
  if (info.lens) exif.push(asciiField(TAG_LENS_MODEL, info.lens));

  ifd0.sort((a, b) => a.tag - b.tag);
  exif.sort((a, b) => a.tag - b.tag);
  const exifAt = 8 + ifdLength(ifd0);
  new DataView(pointer.bytes.buffer).setUint32(0, exifAt, true);
  const tiffLength = exifAt + ifdLength(exif);

  const head = 4 + EXIF_HEADER.length;
  const out = new Uint8Array(head + tiffLength);
  out.set([0xff, APP1, ((out.length - 2) >> 8) & 0xff, (out.length - 2) & 0xff], 0);
  out.set(EXIF_HEADER, 4);
  const view = new DataView(out.buffer, head);
  const tiff = out.subarray(head);
  tiff.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00], 0);
  writeIfd(tiff, view, 8, ifd0, 0);
  writeIfd(tiff, view, exifAt, exif, 0);
  return out;
}
