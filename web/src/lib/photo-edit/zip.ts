/**
 * Reads the files out of a .zip, as preset packs come.
 *
 * Only what packs use: stored and deflated entries, no encryption, no ZIP64.
 * Deflate is the browser's own (DecompressionStream), so this adds no library.
 */

export interface ZipEntry {
  /** Path inside the archive, with folders: "Wedding Pack/Golden 01.xmp". */
  name: string;
  bytes: Uint8Array;
}

export class ZipError extends Error {}

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

export interface UnzipLimits {
  /** Entries read at most; a pack of presets has hundreds, not thousands. */
  maxEntries?: number;
  /** Bytes unpacked at most, across the archive. */
  maxBytes?: number;
  /** Which entries to unpack; the rest are skipped without inflating them. */
  wanted?: (name: string) => boolean;
}

export async function unzip(data: Uint8Array, limits: UnzipLimits = {}): Promise<ZipEntry[]> {
  const { maxEntries = 2_000, maxBytes = 64 * 1024 * 1024, wanted = () => true } = limits;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const end = findEnd(view);
  if (end < 0) throw new ZipError('This isn’t a zip file, or it is damaged.');
  const count = view.getUint16(end + 10, true);
  const directory = view.getUint32(end + 16, true);
  if (count === 0xffff || directory === 0xffffffff) throw new ZipError('This zip is too large to read here.');
  if (count > maxEntries) throw new ZipError(`This zip holds more than ${maxEntries.toLocaleString('en-US')} files.`);

  const names = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  let total = 0;
  let at = directory;
  for (let i = 0; i < count; i++) {
    if (at + 46 > data.byteLength || view.getUint32(at, true) !== DIRECTORY_ENTRY) {
      throw new ZipError('This zip is damaged.');
    }
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = names.decode(data.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith('/') || !wanted(name)) continue;
    if (flags & 1) throw new ZipError('This zip is password-protected.');
    if (method !== 0 && method !== 8) throw new ZipError('This zip uses a kind of compression that can’t be read here.');
    total += size;
    if (total > maxBytes) throw new ZipError('This zip unpacks to more than can be read here.');

    if (local + 30 > data.byteLength || view.getUint32(local, true) !== LOCAL_HEADER) {
      throw new ZipError('This zip is damaged.');
    }
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const body = data.subarray(start, start + packed);
    if (body.byteLength !== packed) throw new ZipError('This zip is damaged.');
    const bytes = method === 0 ? body.slice() : await inflateRaw(body);
    entries.push({ name, bytes });
  }
  return entries;
}

function findEnd(view: DataView): number {
  // The end record is the last 22 bytes, unless a comment (up to 64 KB) follows it.
  const last = view.byteLength - 22;
  for (let i = last; i >= Math.max(0, last - 0xffff); i--) {
    if (view.getUint32(i, true) === END_OF_DIRECTORY) return i;
  }
  return -1;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new ZipError('This zip is damaged.');
  }
}
