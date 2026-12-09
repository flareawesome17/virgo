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

