/**
 * What the Library needs from a RAW without decoding it: the JPEG preview the
 * camera already put inside the file, which way up it goes, and when and with
 * what it was taken.
 *
 * Decoding a RAW takes seconds; reading this takes a few small reads, which is
 * what lets 12,000 photos be culled while the previews are still being made.
 * Lightroom's "embedded previews" are the same idea.
 *
 * Formats:
 * - TIFF-based RAWs (NEF, NRW, CR2, ARW, SRF, SR2, DNG, PEF, ORF, RW2, SRW,
 *   ERF, 3FR, IIQ, MOS, RWL): every IFD, SubIFD and EXIF IFD is walked, and
 *   every JPEG they point at is a candidate; the largest one a browser can
 *   show wins. ORF keeps its preview in the Olympus maker note, and RW2 in
 *   tag 0x2E; both are read.
 * - CR3: an ISO media file. The first track is a full-size JPEG; the PRVW box
 *   holds a 1620 px one, used when the track cannot be read.
 * - RAF: the header says where the JPEG is; the metadata is in that JPEG.
 * - JPEG: the file is its own preview.
 *
 * Nothing here touches the disk itself: it reads through a `Source`, so the
 * tests feed it bytes and the scanner feeds it a file handle.
 */

export interface Source {
  /** The file's length in bytes. */
  size: number;
  /** Up to `length` bytes from `offset`; fewer at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface Preview {
  offset: number;
  length: number;
  width: number;
  height: number;
}

export interface RawMeta {
  camera: string | null;
  lens: string | null;
  /** Local time as the camera recorded it: 2026-12-06T15:42:07.120. */
  taken: string | null;
  iso: number | null;
  /** Seconds. */
  shutter: number | null;
  aperture: number | null;
  /** Millimetres. */
  focal: number | null;
  /** EXIF orientation, 1–8. */
  orientation: number;
  /** The photo's size as the camera reports it, or the preview's. */
  width: number | null;
  height: number | null;
  preview: Preview | null;
}

export const RAW_EXTENSIONS = [
  'arw', 'cr2', 'cr3', 'crw', 'dng', 'erf', 'iiq', 'mos', 'nef', 'nrw', 'orf', 'pef',
  'raf', 'rw2', 'rwl', 'sr2', 'srf', 'srw', '3fr',
] as const;

const HEAD = 256 * 1024;

/** Reads through `source`, keeping the first 256 KB, where most RAWs keep their tags. */
class Bytes {
  private head: Uint8Array | null = null;
  private readonly source: Source;

  constructor(source: Source) {
    this.source = source;
  }

  get size(): number {
    return this.source.size;
  }

  async get(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset >= this.source.size) return new Uint8Array(0);
    if (!this.head) this.head = await this.source.read(0, Math.min(HEAD, this.source.size));
    if (offset + length <= this.head.length) return this.head.subarray(offset, offset + length);
    return this.source.read(offset, Math.min(length, this.source.size - offset));
  }
}

// ---------------------------------------------------------------- TIFF

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

interface Entry {
  type: number;
  count: number;
  /** Where the value is, from the start of the file. */
  at: number;
}

interface Ifd {
  entries: Map<number, Entry>;
  next: number;
}

class Tiff {
  readonly bytes: Bytes;
  /** Where the TIFF header is: offsets inside it count from here. */
  readonly base: number;
  readonly le: boolean;

  constructor(bytes: Bytes, base: number, le: boolean) {
    this.bytes = bytes;
    this.base = base;
    this.le = le;
  }

  u16(b: Uint8Array, i: number): number {
    return this.le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
  }

  u32(b: Uint8Array, i: number): number {
    return this.le
      ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
      : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  }

  /** The IFD at `offset` (relative to the base), or null if it is not there. */
  async ifd(offset: number, base = this.base): Promise<Ifd | null> {
    const at = base + offset;
    if (offset <= 0 || at + 2 > this.bytes.size) return null;
    const countBytes = await this.bytes.get(at, 2);
    if (countBytes.length < 2) return null;
    const count = this.u16(countBytes, 0);
    if (count === 0 || count > 1000) return null;
    const raw = await this.bytes.get(at + 2, count * 12 + 4);
    if (raw.length < count * 12) return null;
    const entries = new Map<number, Entry>();
    for (let k = 0; k < count; k += 1) {
      const i = k * 12;
      const tag = this.u16(raw, i);
      const type = this.u16(raw, i + 2);
      const n = this.u32(raw, i + 4);
      const size = (TYPE_SIZE[type] ?? 0) * n;
      if (!size) continue;
      const valueAt = size <= 4 ? at + 2 + i + 8 : base + this.u32(raw, i + 8);
      entries.set(tag, { type, count: n, at: valueAt });
    }
    const next = raw.length >= count * 12 + 4 ? this.u32(raw, count * 12) : 0;
    return { entries, next };
  }

  /** The numbers in an entry, at most `max` of them. Rationals are divided out. */
  async nums(entry: Entry | undefined, max = 64): Promise<number[]> {
    if (!entry) return [];
    const n = Math.min(entry.count, max);
    const size = TYPE_SIZE[entry.type] ?? 0;
    const b = await this.bytes.get(entry.at, n * size);
    const out: number[] = [];
    for (let k = 0; k < n && (k + 1) * size <= b.length; k += 1) {
      const i = k * size;
      switch (entry.type) {
        case 1: case 7: out.push(b[i]); break;
        case 6: out.push((b[i] << 24) >> 24); break;
        case 3: out.push(this.u16(b, i)); break;
        case 8: out.push((this.u16(b, i) << 16) >> 16); break;
        case 4: case 13: out.push(this.u32(b, i)); break;
        case 9: out.push(this.u32(b, i) | 0); break;
        case 5: { const d = this.u32(b, i + 4); out.push(d ? this.u32(b, i) / d : 0); break; }
        case 10: { const d = this.u32(b, i + 4) | 0; out.push(d ? (this.u32(b, i) | 0) / d : 0); break; }
        default: return out;
      }
    }
    return out;
  }

  async num(entry: Entry | undefined): Promise<number | null> {
    const [v] = await this.nums(entry, 1);
    return v ?? null;
  }

  async str(entry: Entry | undefined): Promise<string | null> {
    if (!entry || (entry.type !== 2 && entry.type !== 7) || entry.count > 4096) return null;
    const b = await this.bytes.get(entry.at, entry.count);
    let end = b.indexOf(0);
    if (end < 0) end = b.length;
    const s = new TextDecoder('latin1').decode(b.subarray(0, end)).trim();
    return s || null;
  }
}

/** A TIFF header at `at`, as a reader, with the offset of its first IFD. */
async function tiffAt(bytes: Bytes, at: number): Promise<{ tiff: Tiff; first: number } | null> {
  const h = await bytes.get(at, 8);
  if (h.length < 8) return null;
  const le = h[0] === 0x49 && h[1] === 0x49;
  const be = h[0] === 0x4d && h[1] === 0x4d;
  if (!le && !be) return null;
  const tiff = new Tiff(bytes, at, le);
  // 42 for TIFF, 0x55 for RW2, "RO" and "RS" for ORF.
  const magic = tiff.u16(h, 2);
  if (magic !== 42 && magic !== 0x55 && magic !== 0x4f52 && magic !== 0x5352) return null;
  return { tiff, first: tiff.u32(h, 4) };
}

// ---------------------------------------------------------------- JPEG

interface JpegInfo {
  width: number;
  height: number;
}

/**
 * The size of the JPEG at `offset`, if it is one a browser can show: baseline,
 * extended or progressive. DNG keeps its RAW data as lossless JPEG, which it
 * cannot, so this is also what tells a preview from the photo itself.
 */
async function jpegInfo(bytes: Bytes, offset: number, length: number): Promise<JpegInfo | null> {
  for (const window of [64 * 1024, 1024 * 1024]) {
    const b = await bytes.get(offset, Math.min(length, window));
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    let ranOut = true;
    while (i + 9 <= b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
      if (marker === 0xda || marker === 0xd9) { ranOut = false; break; }
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (marker > 0xc2) return null;
        const height = (b[i + 5] << 8) | b[i + 6];
        const width = (b[i + 7] << 8) | b[i + 8];
        return width && height ? { width, height } : null;
      }
      i += 2 + len;
    }
    if (!ranOut || length <= window) return null;
  }
  return null;
}

/** Where the EXIF TIFF inside a JPEG's APP1 starts, if it has one. */
async function jpegExifAt(bytes: Bytes, offset: number): Promise<number | null> {
  const b = await bytes.get(offset, 128 * 1024);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 10 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xda) break;
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      return offset + i + 10;
    }
    i += 2 + len;
  }
  return null;
}

// ---------------------------------------------------------------- reading

interface Found {
  meta: RawMeta;
  candidates: { offset: number; length: number }[];
  /** Width × height from tags that describe the photo rather than a preview. */
  sizes: [number, number][];
}

const empty = (): Found => ({
  meta: {
    camera: null, lens: null, taken: null, iso: null, shutter: null, aperture: null,
    focal: null, orientation: 1, width: null, height: null, preview: null,
  },
  candidates: [],
  sizes: [],
});

/** Reads the TIFF at `at`: IFD0 and the chain after it, SubIFDs, the EXIF IFD. */
async function readTiff(bytes: Bytes, at: number, found: Found, { exifOnly = false } = {}): Promise<void> {
  const header = await tiffAt(bytes, at);
  if (!header) return;
  const { tiff } = header;
  const seen = new Set<number>();
  let make: string | null = null;
  let model: string | null = null;

  const visit = async (offset: number, depth: number, top: boolean): Promise<void> => {
    if (depth > 3 || seen.has(offset) || seen.size > 32) return;
    seen.add(offset);
    const ifd = await tiff.ifd(offset);
    if (!ifd) return;
    const e = ifd.entries;

    if (top || exifOnly) await readExifTags(tiff, e, found.meta);
    if (top && !exifOnly) {
      make ??= await tiff.str(e.get(0x010f));
      model ??= await tiff.str(e.get(0x0110));
      const o = await tiff.num(e.get(0x0112));
      if (o && o >= 1 && o <= 8 && found.meta.orientation === 1) found.meta.orientation = o;
    }

    // JPEGInterchangeFormat / Length.
    const jpegAt = await tiff.num(e.get(0x0201));
    const jpegLen = await tiff.num(e.get(0x0202));
    if (jpegAt && jpegLen) found.candidates.push({ offset: tiff.base + jpegAt, length: jpegLen });

    // One strip of JPEG (CR2's IFD0, DNG's previews).
    const compression = await tiff.num(e.get(0x0103));
    if (compression === 6 || compression === 7 || compression === 99) {
      const strips = await tiff.nums(e.get(0x0111), 2);
      const counts = await tiff.nums(e.get(0x0117), 2);
      if (strips.length === 1 && counts.length === 1) {
        found.candidates.push({ offset: tiff.base + strips[0], length: counts[0] });
      }
    }

    // Panasonic's JpgFromRaw: the whole JPEG is the tag's value.
    const rw2 = e.get(0x002e);
    if (rw2 && rw2.count > 1024) {
      found.candidates.push({ offset: rw2.at, length: rw2.count });
      // And its ISO, in a tag of Panasonic's own: the RW2 has no EXIF ISO.
      found.meta.iso ??= positive(await tiff.num(e.get(0x0017)));
    }

    // DNG's crop of the sensor is the photo's size.
    const crop = await tiff.nums(e.get(0xc620), 2);
    if (crop.length === 2 && crop[0] && crop[1]) found.sizes.push([Math.round(crop[0]), Math.round(crop[1])]);

    for (const sub of await tiff.nums(e.get(0x014a), 8)) await visit(sub, depth + 1, false);

    const exif = await tiff.num(e.get(0x8769));
    if (exif) {
      const exifIfd = await tiff.ifd(exif);
      if (exifIfd) {
        await readExifTags(tiff, exifIfd.entries, found.meta);
        const w = await tiff.num(exifIfd.entries.get(0xa002));
        const h = await tiff.num(exifIfd.entries.get(0xa003));
        if (w && h) found.sizes.push([w, h]);
        const note = exifIfd.entries.get(0x927c);
        if (note) await readOlympusNote(bytes, note, found);
      }
    }

    if (top && ifd.next) await visit(ifd.next, depth, top);
  };

  await visit(header.first, 0, true);
  if (!exifOnly && (make || model)) found.meta.camera ??= cameraName(make, model);
}

/** The shooting details, from whichever IFD has them; the first value found stays. */
async function readExifTags(tiff: Tiff, e: Map<number, Entry>, meta: RawMeta): Promise<void> {
  if (!meta.taken) {
    const when = (await tiff.str(e.get(0x9003))) ?? (await tiff.str(e.get(0x9004)));
    const sub = await tiff.str(e.get(0x9291));
    meta.taken = exifDate(when, sub);
  }
  meta.shutter ??= positive(await tiff.num(e.get(0x829a)));
  meta.aperture ??= positive(await tiff.num(e.get(0x829d)));
  meta.focal ??= positive(await tiff.num(e.get(0x920a)));
  if (meta.iso == null) {
    const iso = positive(await tiff.num(e.get(0x8827)));
    // 65535 means "too big for this tag": the real one is in ISOSpeed.
    meta.iso = iso === 65535 ? positive(await tiff.num(e.get(0x8833))) ?? iso : iso;
  }
  meta.lens ??= await tiff.str(e.get(0xa434));
}

/** The preview Olympus and OM System keep in their maker note's CameraSettings. */
async function readOlympusNote(bytes: Bytes, note: Entry, found: Found): Promise<void> {
  const head = await bytes.get(note.at, 16);
  const text = new TextDecoder('latin1').decode(head);
  let ifdAt: number;
  if (text.startsWith('OLYMPUS\0')) ifdAt = 12;
  else if (text.startsWith('OM SYSTEM\0')) ifdAt = 16;
  else return;
  const le = head[ifdAt - 4] === 0x49;
  const olympus = new Tiff(bytes, note.at, le);
  const ifd = await olympus.ifd(ifdAt);
  // A pointer on newer cameras; on older ones the block itself, inline.
  const pointer = ifd?.entries.get(0x2020);
  if (!pointer) return;
  const settingsAt = pointer.type === 7 ? pointer.at - note.at : await olympus.num(pointer);
  if (!settingsAt) return;
  const settings = await olympus.ifd(settingsAt);
  if (!settings) return;
  const valid = await olympus.num(settings.entries.get(0x0100));
  const start = await olympus.num(settings.entries.get(0x0101));
  const length = await olympus.num(settings.entries.get(0x0102));
  if (valid !== 0 && start && length) found.candidates.push({ offset: note.at + start, length });
}

// ---------------------------------------------------------------- CR3

const CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';
const PRVW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16';

interface Box {
  type: string;
  /** Where the box's contents start (after the header and any UUID). */
  start: number;
  end: number;
  uuid?: string;
}

async function boxes(bytes: Bytes, from: number, to: number): Promise<Box[]> {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to && out.length < 512) {
    const h = await bytes.get(at, 32);
    if (h.length < 8) break;
    let size = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
    const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
    let header = 8;
    if (size === 1) {
      // 64-bit: exact as a double up to 8 PB, far past any photo.
      size = (((h[8] << 24) | (h[9] << 16) | (h[10] << 8) | h[11]) >>> 0) * 2 ** 32
        + (((h[12] << 24) | (h[13] << 16) | (h[14] << 8) | h[15]) >>> 0);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header) break;
    const box: Box = { type, start: at + header, end: Math.min(at + size, to) };
    if (type === 'uuid') {
      box.uuid = Array.from(h.subarray(header, header + 16), (x) => x.toString(16).padStart(2, '0')).join('');
      box.start += 16;
    }
    out.push(box);
    at += size;
  }
  return out;
}

async function readCr3(bytes: Bytes, found: Found): Promise<void> {
  const top = await boxes(bytes, 0, bytes.size);
  const moov = top.find((b) => b.type === 'moov');
  if (moov) {
    const inside = await boxes(bytes, moov.start, moov.end);
    const canon = inside.find((b) => b.type === 'uuid' && b.uuid === CANON_UUID);
    if (canon) {
      const parts = await boxes(bytes, canon.start, canon.end);
      const cmt1 = parts.find((b) => b.type === 'CMT1');
      const cmt2 = parts.find((b) => b.type === 'CMT2');
      if (cmt1) await readTiff(bytes, cmt1.start, found);
      if (cmt2) await readTiff(bytes, cmt2.start, found, { exifOnly: true });
    }
    // The first track's only sample is a full-size JPEG.
    const trak = inside.find((b) => b.type === 'trak');
    if (trak) {
      const sample = await firstSample(bytes, trak);
      if (sample) found.candidates.push(sample);
    }
  }
  const prvw = top.find((b) => b.type === 'uuid' && b.uuid === PRVW_UUID);
  if (prvw) {
    const b = await bytes.get(prvw.start, 64);
    for (let i = 0; i + 3 < b.length; i += 1) {
      if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff) {
        const length = i >= 4 ? ((b[i - 4] << 24) | (b[i - 3] << 16) | (b[i - 2] << 8) | b[i - 1]) >>> 0 : 0;
        found.candidates.push({ offset: prvw.start + i, length: length || prvw.end - prvw.start - i });
        break;
      }
    }
  }
}

/** Where a track's first sample is, from its sample size and chunk offset tables. */
async function firstSample(bytes: Bytes, trak: Box): Promise<{ offset: number; length: number } | null> {
  let box: Box | undefined = trak;
  for (const name of ['mdia', 'minf', 'stbl']) {
    if (!box) return null;
    box = (await boxes(bytes, box.start, box.end)).find((b) => b.type === name);
  }
  if (!box) return null;
  const table = await boxes(bytes, box.start, box.end);
  const stsz = table.find((b) => b.type === 'stsz');
  const co = table.find((b) => b.type === 'co64') ?? table.find((b) => b.type === 'stco');
  if (!stsz || !co) return null;
  const s = await bytes.get(stsz.start, 16);
  const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const length = u32(s, 4) || u32(s, 12);
  const c = await bytes.get(co.start, 16);
  const offset = co.type === 'co64' ? u32(c, 8) * 2 ** 32 + u32(c, 12) : u32(c, 8);
  return length && offset ? { offset, length } : null;
}

// ---------------------------------------------------------------- entry point

/** Reads what the Library needs from a RAW or JPEG. Never throws on a bad file. */
export async function readRawMeta(source: Source): Promise<RawMeta> {
  const bytes = new Bytes(source);
  const found = empty();
  let jpeg = false;
  try {
    const head = await bytes.get(0, 16);
    const text = new TextDecoder('latin1').decode(head);
    if (text.startsWith('FUJIFILMCCD-RAW')) {
      const h = await bytes.get(84, 8);
      const offset = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
      const length = ((h[4] << 24) | (h[5] << 16) | (h[6] << 8) | h[7]) >>> 0;
      if (offset && length) found.candidates.push({ offset, length });
    } else if (text.slice(4, 8) === 'ftyp') {
      await readCr3(bytes, found);
    } else if (head[0] === 0xff && head[1] === 0xd8) {
      jpeg = true;
      found.candidates.push({ offset: 0, length: source.size });
    } else {
      await readTiff(bytes, 0, found);
    }

    found.meta.preview = await bestPreview(bytes, found.candidates);

    // RAF, JPEG and RW2 keep some or all of their details in the preview's own
    // EXIF (the G9's lens is only there); anything the RAW itself did not say
    // comes from there. Nothing it reads replaces what the RAW said.
    const preview = found.meta.preview;
    const m = found.meta;
    if (preview && (!m.taken || !m.camera || !m.lens || m.iso == null)) {
      const exifAt = await jpegExifAt(bytes, preview.offset);
      if (exifAt != null) {
        const orientation = found.meta.orientation;
        await readTiff(bytes, exifAt, found);
        // The RAW's own orientation wins over the preview's, when it had one.
        if (orientation !== 1) found.meta.orientation = orientation;
      }
    }
  } catch {
    // A truncated or unknown file: whatever was found is what there is.
  }

  const preview = found.meta.preview;
  // A JPEG is its own preview, and its frame is the truth: an editor that turned
  // the pixels upright often leaves the EXIF size saying the camera's landscape.
  const sizes = jpeg && preview ? [] : found.sizes.filter(([w, h]) => w > 0 && h > 0);
  if (preview) sizes.push([preview.width, preview.height]);
  const best = sizes.sort((a, b) => b[0] * b[1] - a[0] * a[1])[0];
  if (best) [found.meta.width, found.meta.height] = best;
  return found.meta;
}

async function bestPreview(bytes: Bytes, candidates: { offset: number; length: number }[]): Promise<Preview | null> {
  let best: Preview | null = null;
  const seen = new Set<number>();
  for (const c of candidates) {
    if (seen.has(c.offset) || c.length < 512 || c.offset + c.length > bytes.size + 16) continue;
    seen.add(c.offset);
    const info = await jpegInfo(bytes, c.offset, c.length);
    if (!info) continue;
    const length = Math.min(c.length, bytes.size - c.offset);
    if (!best || info.width * info.height > best.width * best.height) {
      best = { offset: c.offset, length, width: info.width, height: info.height };
    }
  }
  return best;
}

// ---------------------------------------------------------------- tidying

function positive(n: number | null): number | null {
  return n != null && Number.isFinite(n) && n > 0 ? n : null;
}

/** "2026:12:06 15:42:07" and "12" → "2026-12-06T15:42:07.120". */
export function exifDate(value: string | null, subsec: string | null = null): string | null {
  const m = value?.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m || m[1] === '0000') return null;
  const frac = subsec?.match(/^\d+/)?.[0];
  const ms = frac ? `.${frac.padEnd(3, '0').slice(0, 3)}` : '';
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${ms}`;
}

const MAKES: [RegExp, string][] = [
  [/^nikon/i, 'Nikon'],
  [/^sony/i, 'Sony'],
  [/^canon/i, 'Canon'],
  [/^fujifilm/i, 'Fujifilm'],
  [/^olympus/i, 'Olympus'],
  [/^om digital/i, 'OM System'],
  [/^panasonic/i, 'Panasonic'],
  [/^(pentax|ricoh)/i, 'Pentax'],
  [/^leica/i, 'Leica'],
  [/^hasselblad/i, 'Hasselblad'],
  [/^samsung/i, 'Samsung'],
  [/^phase one/i, 'Phase One'],
];

const ROMAN = ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Sony's model codes as people say them: ILCE-7M4 is the α7 IV. */
function sonyName(model: string): string {
  const m = model.match(/^ILCE-(\d+)([A-Z]*?)(?:M(\d))?$/);
  if (!m) return model;
  const [, num, letters, gen] = m;
  return `α${num}${letters}${gen ? ` ${ROMAN[Number(gen)] ?? gen}` : ''}`;
}

/** "NIKON CORPORATION" + "NIKON Z 6_2" → "Nikon Z 6_2". */
export function cameraName(make: string | null, model: string | null): string | null {
  const rawMake = make?.trim() ?? '';
  let name = MAKES.find(([re]) => re.test(rawMake))?.[1] ?? rawMake;
  let m = model?.trim() ?? '';
  // Only a whole word followed by more: "OM-1" is a model, not "OM" and "-1".
  for (const word of [rawMake.split(/\s+/)[0], name]) {
    if (word && m.toLowerCase().startsWith(`${word.toLowerCase()} `)) m = m.slice(word.length).trim();
  }
  if (name === 'Sony') m = sonyName(m);
  // Olympus writes E-M1MarkIII; the camera says E-M1 Mark III.
  m = m.replace(/(\S)Mark(I{1,3}|IV|V|X)\b/, '$1 Mark $2');
  if (!name && !m) return null;
  name = [name, m].filter(Boolean).join(' ');
  return name || null;
}
