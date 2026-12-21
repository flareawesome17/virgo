/**
 * The camera details of a HEIC photo, as a JPEG's details segment (board 317).
 *
 * The phone's exports lift date, camera, lens and place from the original's
 * Exif (exif.ts), which knows JPEG only, so an iPhone's HEIC photos came out
 * with none and landed in Photos at the day they were exported. A HEIC keeps
 * the same Exif block as an item of its own; this finds it and wraps it as a
 * JPEG that holds nothing but that segment, which exif.ts reads as it reads
 * any JPEG.
 *
 * ISO-BMFF: the top-level `meta` box lists items in `iinf` (one `infe` each,
 * with a four-letter type) and says where each item's bytes are in `iloc`.
 * The Exif item starts with four bytes giving where its TIFF header begins.
 */

const SEGMENT_MAX = 0xffff;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

interface Box {
  type: string;
  /** Where its contents start, after the size and type. */
  body: number;
  end: number;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

/** The boxes between `start` and `end`, stopping at anything malformed. */
function boxes(bytes: Uint8Array, view: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < body - at || at + size > end) break;
    found.push({ type: fourcc(bytes, at + 4), body, end: at + size });
    at += size;
  }
  return found;
}

/** Reads an unsigned big-endian number of 0, 4 or 8 bytes. */
function uint(view: DataView, at: number, size: number): number {
  if (size === 0) return 0;
  if (size === 4) return view.getUint32(at);
  if (size === 8) return Number(view.getBigUint64(at));
  throw new Error('unsupported size');
}

function exifItemId(bytes: Uint8Array, view: DataView, iinf: Box): number | null {
  const version = bytes[iinf.body];
  const count = version === 0 ? view.getUint16(iinf.body + 4) : view.getUint32(iinf.body + 4);
  const first = iinf.body + 4 + (version === 0 ? 2 : 4);
  for (const infe of boxes(bytes, view, first, iinf.end).slice(0, count)) {
    if (infe.type !== 'infe') continue;
    const v = bytes[infe.body];
    if (v < 2) continue;
    const id = v === 2 ? view.getUint16(infe.body + 4) : view.getUint32(infe.body + 4);
    const typeAt = infe.body + 4 + (v === 2 ? 2 : 4) + 2;
    if (typeAt + 4 <= infe.end && fourcc(bytes, typeAt) === 'Exif') return id;
  }
  return null;
}

/** Where item `id` is in the file, when it is one run of bytes in the file itself. */
function itemExtent(bytes: Uint8Array, view: DataView, iloc: Box, id: number): { offset: number; length: number } | null {
  const version = bytes[iloc.body];
  let at = iloc.body + 4;
  const sizes = view.getUint16(at);
  at += 2;
  const offsetSize = sizes >> 12;
  const lengthSize = (sizes >> 8) & 0xf;
  const baseSize = (sizes >> 4) & 0xf;
  const indexSize = version === 1 || version === 2 ? sizes & 0xf : 0;
  const count = version < 2 ? view.getUint16(at) : view.getUint32(at);
  at += version < 2 ? 2 : 4;
  for (let i = 0; i < count; i++) {
    const itemId = version < 2 ? view.getUint16(at) : view.getUint32(at);
    at += version < 2 ? 2 : 4;
    let method = 0;
    if (version === 1 || version === 2) {
      method = view.getUint16(at) & 0xf;
      at += 2;
    }
    at += 2; // data_reference_index
    const base = uint(view, at, baseSize);
    at += baseSize;
    const extents = view.getUint16(at);
    at += 2;
    let first: { offset: number; length: number } | null = null;
    for (let e = 0; e < extents; e++) {
      at += indexSize;
      const offset = uint(view, at, offsetSize);
      at += offsetSize;
      const length = uint(view, at, lengthSize);
      at += lengthSize;
      if (e === 0) first = { offset: base + offset, length };
    }
    if (itemId === id) return method === 0 && extents === 1 ? first : null;
  }
  return null;
}

/**
 * The Exif block of a HEIC file, as a JPEG with only that segment in it, or
 * null when there is none to find or the file is not one this can read.
 */
export function heicDetailsAsJpeg(bytes: Uint8Array): Uint8Array | null {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const top = boxes(bytes, view, 0, bytes.length);
    if (top[0]?.type !== 'ftyp') return null;
    const meta = top.find((box) => box.type === 'meta');
    if (!meta) return null;
    const inside = boxes(bytes, view, meta.body + 4, meta.end); // meta is a full box
    const iinf = inside.find((box) => box.type === 'iinf');
    const iloc = inside.find((box) => box.type === 'iloc');
    if (!iinf || !iloc) return null;
    const id = exifItemId(bytes, view, iinf);
    if (id === null) return null;
    const extent = itemExtent(bytes, view, iloc, id);
    if (!extent || extent.length < 8 || extent.offset + extent.length > bytes.length) return null;
    const tiffAt = extent.offset + 4 + view.getUint32(extent.offset);
    const tiffEnd = extent.offset + extent.length;
    if (tiffAt + 8 > tiffEnd) return null;
    const tiff = bytes.subarray(tiffAt, tiffEnd);
    const order = (tiff[0] << 8) | tiff[1];
    if (order !== 0x4949 && order !== 0x4d4d) return null;
    const segmentLength = 2 + EXIF_HEADER.length + tiff.length;
    if (segmentLength > SEGMENT_MAX) return null;
    const out = new Uint8Array(2 + 2 + segmentLength + 4);
    out.set([0xff, 0xd8, 0xff, 0xe1, segmentLength >> 8, segmentLength & 0xff], 0);
    out.set(EXIF_HEADER, 6);
    out.set(tiff, 6 + EXIF_HEADER.length);
    // A start of scan, so a reader stops here; there is no image after it.
    out.set([0xff, 0xda, 0x00, 0x02], 4 + segmentLength);
    return out;
  } catch {
    return null;
  }
}
