/**
 * Handing the subject and sky this computer found to the phone (Phase 6b).
 *
 * A Subject, Sky or Background mask keeps only which one it is, and each
 * computer finds it again with its model. The phone has none, so when this
 * computer finds one it saves the answer beside the photo's edit: an 8-bit
 * greyscale PNG, shrunk until it is under the server's 72 KB. Sent by
 * matte-share.ts; this half has no network, so node tests it.
 */
/** The server's limit on a matte's PNG. */
export const MAX_MATTE_BYTES = 73_728;
/** And on its long edge. */
export const MAX_MATTE_EDGE = 1024;

export interface GreyImage {
  data: Uint8Array;
  width: number;
  height: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** zlib (RFC 1950), which is what CompressionStream calls "deflate". */
async function zlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An 8-bit greyscale PNG of `image`, each row filtered against the one above. */
export async function greyPng(image: GreyImage): Promise<Uint8Array> {
  const { data, width, height } = image;
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (width + 1);
    const row = y * width;
    rows[at] = y === 0 ? 0 : 2; // None for the first row, Up for the rest.
    for (let x = 0; x < width; x++) {
      rows[at + 1 + x] = y === 0 ? data[row + x] : (data[row + x] - data[row - width + x]) & 0xff;
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', await zlib(rows)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** `image` at `width` × `height`, each pixel the mean of the ones it covers. */
export function shrinkGrey(image: GreyImage, width: number, height: number): GreyImage {
  const out = new Uint8Array(width * height);
  const sx = image.width / width;
  const sy = image.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(image.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(image.width, Math.floor((x + 1) * sx)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * image.width;
        for (let xx = x0; xx < x1; xx++) sum += image.data[row + xx];
      }
      out[y * width + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { data: out, width, height };
}

/** The matte as a PNG the server keeps: at most 1024 px, shrunk a quarter at a time until under 72 KB. */
export async function mattePng(image: GreyImage): Promise<Uint8Array | null> {
  let scale = Math.min(1, MAX_MATTE_EDGE / Math.max(image.width, image.height));
  for (let tries = 0; tries < 6; tries++) {
    const width = Math.max(8, Math.round(image.width * scale));
    const height = Math.max(8, Math.round(image.height * scale));
    const sized = width === image.width && height === image.height ? image : shrinkGrey(image, width, height);
    const png = await greyPng(sized);
    if (png.length <= MAX_MATTE_BYTES) return png;
    scale *= 0.75;
  }
  return null;
}
