// A tiny camera RAW for tests (a copy of web/src/lib/photo-edit/raw-fixture.mjs): an uncompressed DNG with an RGGB Bayer mosaic,
// made here so the tests need no sample files from a camera. The scene is a
// left-to-right grey ramp with a red square in the top-left quarter, so a
// test can tell which way up the decoded picture came out.

const TYPES = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5, SRATIONAL: 10 };
const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 };

interface Entry {
  id: number;
  type: number;
  values: number[] | string;
}

export interface DngOptions {
  width?: number;
  height?: number;
  orientation?: number;
  preview?: Uint8Array;
  previewSize?: [number, number];
  blown?: boolean;
  neutral?: number[];
}

/**
 * Options:
 *   `orientation` is the TIFF tag (1 upright, 6 turned a quarter clockwise…);
 *   `preview` a JPEG to embed as the DNG's preview, as cameras do, and
 *   `previewSize` its width and height;
 *   `blown` fills the bottom-right quarter with the sensor's white;
 *   `neutral` is the camera's white balance as shot (AsShotNeutral).
 */
export function makeDng({ width = 64, height = 48, orientation = 1, preview, previewSize = [160, 120], blown = false, neutral = [1, 1, 1] }: DngOptions = {}): Uint8Array {
  const white = 4095;
  const pixels = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const red = x < width / 2 && y < height / 2;
      const grey = 200 + Math.round((x / (width - 1)) * 3000);
      // RGGB: even rows R G, odd rows G B.
      const channel = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2;
      const white_ = blown && x >= width / 2 && y >= height / 2;
      pixels[y * width + x] = white_ ? white : red ? (channel === 0 ? 3600 : 300) : grey;
    }
  }
  const data = new Uint8Array(pixels.buffer);

  const entries: Entry[] = [];
  const tag = (id: number, type: number, values: Entry['values']) => entries.push({ id, type, values });
  // Rows of the main IFD, sorted by tag number when written.
  tag(254, TYPES.LONG, [preview ? 1 : 0]);
  const main: Entry[] = [];
  const mainTag = (id: number, type: number, values: Entry['values']) => main.push({ id, type, values });
  mainTag(254, TYPES.LONG, [0]);
  mainTag(256, TYPES.LONG, [width]);
  mainTag(257, TYPES.LONG, [height]);
  mainTag(258, TYPES.SHORT, [16]);
  mainTag(259, TYPES.SHORT, [1]);
  mainTag(262, TYPES.SHORT, [32803]);
  mainTag(273, TYPES.LONG, [0]); // strip offset, filled in below
  mainTag(277, TYPES.SHORT, [1]);
  mainTag(278, TYPES.LONG, [height]);
  mainTag(279, TYPES.LONG, [data.length]);
  mainTag(284, TYPES.SHORT, [1]);
  mainTag(33421, TYPES.SHORT, [2, 2]);
  mainTag(33422, TYPES.BYTE, [0, 1, 1, 2]);
  mainTag(50717, TYPES.LONG, [white]);
  mainTag(50714, TYPES.LONG, [0]);

  // IFD0: the preview (or nothing) plus the camera's description, with the
  // raw data in a SubIFD, as real DNGs are laid out.
  if (preview) {
    tag(256, TYPES.LONG, [previewSize[0]]);
    tag(257, TYPES.LONG, [previewSize[1]]);
    tag(259, TYPES.SHORT, [7]);
    tag(262, TYPES.SHORT, [6]);
    tag(273, TYPES.LONG, [0]);
    tag(277, TYPES.SHORT, [3]);
    tag(279, TYPES.LONG, [preview.length]);
  }
  tag(271, TYPES.ASCII, 'Virgo');
  tag(272, TYPES.ASCII, 'Test Camera');
  tag(274, TYPES.SHORT, [orientation]);
  tag(330, TYPES.LONG, [0]); // SubIFDs, filled in below
  tag(50706, TYPES.BYTE, [1, 4, 0, 0]);
  tag(50708, TYPES.ASCII, 'Virgo Test Camera');
  // sRGB primaries as XYZ → camera, so the camera "sees" in sRGB.
  tag(50721, TYPES.SRATIONAL, [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057]);
  tag(50728, TYPES.RATIONAL, neutral);
  tag(50778, TYPES.SHORT, [21]);

  const ifdSize = (list: Entry[]) => 2 + list.length * 12 + 4;
  const extraSize = (list: Entry[]) =>
    list.reduce((sum, e) => {
      const bytes = valueBytes(e).length;
      return sum + (bytes > 4 ? bytes + (bytes % 2) : 0);
    }, 0);

  // Layout: header, IFD0 + its extras, main IFD + extras, preview, pixels.
  const ifd0At = 8;
  const mainAt = ifd0At + ifdSize(entries) + extraSize(entries);
  const previewAt = mainAt + ifdSize(main) + extraSize(main);
  const pixelsAt = previewAt + (preview ? preview.length + (preview.length % 2) : 0);
  set(entries, 330, [mainAt]);
  if (preview) set(entries, 273, [previewAt]);
  set(main, 273, [pixelsAt]);

  const out = new Uint8Array(pixelsAt + data.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0], 0);
  view.setUint32(4, ifd0At, true);
  writeIfd(view, out, ifd0At, entries);
  writeIfd(view, out, mainAt, main);
  if (preview) out.set(preview, previewAt);
  out.set(data, pixelsAt);
  return out;
}

function set(list: Entry[], id: number, values: number[]): void {
  list.find((e) => e.id === id)!.values = values;
}

function valueBytes({ type, values }: Entry): Uint8Array {
  if (type === TYPES.ASCII) return new TextEncoder().encode(`${values}\0`);
  const bytes = new Uint8Array(values.length * SIZE[type]);
  const view = new DataView(bytes.buffer);
  (values as number[]).forEach((v, i) => {
    const at = i * SIZE[type];
    if (type === TYPES.BYTE) view.setUint8(at, v);
    else if (type === TYPES.SHORT) view.setUint16(at, v, true);
    else if (type === TYPES.LONG) view.setUint32(at, v, true);
    else {
      const denominator = 10000;
      if (type === TYPES.RATIONAL) view.setUint32(at, Math.round(v * denominator), true);
      else view.setInt32(at, Math.round(v * denominator), true);
      view.setUint32(at + 4, denominator, true);
    }
  });
  return bytes;
}

function writeIfd(view: DataView, out: Uint8Array, at: number, list: Entry[]): void {
  const sorted = [...list].sort((a, b) => a.id - b.id);
  view.setUint16(at, sorted.length, true);
  let extra = at + 2 + sorted.length * 12 + 4;
  sorted.forEach((e, i) => {
    const row = at + 2 + i * 12;
    const bytes = valueBytes(e);
    view.setUint16(row, e.id, true);
    view.setUint16(row + 2, e.type, true);
    view.setUint32(row + 4, e.type === TYPES.ASCII ? bytes.length : e.values.length, true);
    if (bytes.length <= 4) out.set(bytes, row + 8);
    else {
      view.setUint32(row + 8, extra, true);
      out.set(bytes, extra);
      extra += bytes.length + (bytes.length % 2);
    }
  });
  view.setUint32(at + 2 + sorted.length * 12, 0, true);
}
