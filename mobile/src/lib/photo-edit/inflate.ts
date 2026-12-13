/**
 * Raw DEFLATE (RFC 1951), for the .zip packs presets come in. The computer
 * uses the browser's DecompressionStream; the phone's JavaScript has none,
 * and a pack of presets is small enough to unpack here, bit by bit.
 */

export class InflateError extends Error {}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
/** The order code-length code lengths are stored in. */
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman code: how many codes of each length, and the symbols in code order. */
interface Tree {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function tree(lengths: ArrayLike<number>, from: number, count: number): Tree {
  const counts = new Uint16Array(16);
  const symbols = new Uint16Array(count);
  for (let i = 0; i < count; i++) counts[lengths[from + i]]++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let len = 1, sum = 0; len < 16; len++) {
    offsets[len] = sum;
    sum += counts[len];
  }
  for (let i = 0; i < count; i++) {
    const len = lengths[from + i];
    if (len) symbols[offsets[len]++] = i;
  }
  return { counts, symbols };
}

const FIXED_LENGTHS = (() => {
  const lengths = new Uint8Array(288 + 30);
  lengths.fill(8, 0, 144);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  lengths.fill(8, 280, 288);
  lengths.fill(5, 288);
  return lengths;
})();
const FIXED_LITERALS = tree(FIXED_LENGTHS, 0, 288);
const FIXED_DISTANCES = tree(FIXED_LENGTHS, 288, 30);

/**
 * `bytes` unpacked. `expected` is the size the zip says it unpacks to; more
 * than `limit` bytes is refused, so a damaged or hostile pack can't fill the
 * phone's memory.
 */
export function inflateRaw(bytes: Uint8Array, expected = 0, limit = 64 * 1024 * 1024): Uint8Array {
  let pos = 0;
  let bitBuf = 0;
  let bitCount = 0;
  let out = new Uint8Array(Math.max(1024, Math.min(expected || bytes.length * 4, limit)));
  let size = 0;

  const bit = (): number => {
    if (bitCount === 0) {
      if (pos >= bytes.length) throw new InflateError('The data ends too soon.');
      bitBuf = bytes[pos++];
      bitCount = 8;
    }
    const value = bitBuf & 1;
    bitBuf >>>= 1;
    bitCount--;
    return value;
  };
  const bits = (n: number): number => {
    let value = 0;
    for (let i = 0; i < n; i++) value |= bit() << i;
    return value;
  };
  const decode = (t: Tree): number => {
    let sum = 0;
    let cur = 0;
    let len = 0;
    do {
      cur = 2 * cur + bit();
      if (++len > 15) throw new InflateError('A code in the data is damaged.');
      sum += t.counts[len];
      cur -= t.counts[len];
    } while (cur >= 0);
    return t.symbols[sum + cur];
  };
  const room = (more: number) => {
    if (size + more <= out.length) return;
    if (size + more > limit) throw new InflateError('It unpacks to more than can be read here.');
    let next = out.length * 2;
    while (next < size + more) next *= 2;
    const grown = new Uint8Array(Math.min(next, limit));
    grown.set(out.subarray(0, size));
    out = grown;
  };

  const block = (literals: Tree, distances: Tree) => {
    for (;;) {
      const symbol = decode(literals);
      if (symbol < 256) {
        room(1);
        out[size++] = symbol;
        continue;
      }
      if (symbol === 256) return;
      const at = symbol - 257;
      if (at >= LENGTH_BASE.length) throw new InflateError('A length in the data is damaged.');
      const length = LENGTH_BASE[at] + bits(LENGTH_EXTRA[at]);
      const d = decode(distances);
      if (d >= DIST_BASE.length) throw new InflateError('A distance in the data is damaged.');
      const distance = DIST_BASE[d] + bits(DIST_EXTRA[d]);
      if (distance > size) throw new InflateError('A distance in the data points before its start.');
      room(length);
      for (let i = 0; i < length; i++, size++) out[size] = out[size - distance];
    }
  };

  const dynamicTrees = (): [Tree, Tree] => {
    const literalCount = bits(5) + 257;
    const distanceCount = bits(5) + 1;
    const codeCount = bits(4) + 4;
    const codeLengths = new Uint8Array(19);
    for (let i = 0; i < codeCount; i++) codeLengths[CL_ORDER[i]] = bits(3);
    const codes = tree(codeLengths, 0, 19);
    const lengths = new Uint8Array(literalCount + distanceCount);
    for (let i = 0; i < lengths.length; ) {
      const symbol = decode(codes);
      if (symbol < 16) {
        lengths[i++] = symbol;
        continue;
      }
      let repeat: number;
      let value = 0;
      if (symbol === 16) {
        if (i === 0) throw new InflateError('A code length in the data is damaged.');
        value = lengths[i - 1];
        repeat = 3 + bits(2);
      } else if (symbol === 17) repeat = 3 + bits(3);
      else repeat = 11 + bits(7);
      if (i + repeat > lengths.length) throw new InflateError('A code length in the data is damaged.');
      lengths.fill(value, i, i + repeat);
      i += repeat;
    }
    return [tree(lengths, 0, literalCount), tree(lengths, literalCount, distanceCount)];
  };

  let last = 0;
  while (!last) {
    last = bit();
    const type = bits(2);
    if (type === 0) {
      // Stored: the rest of this byte is skipped, then a length and its complement.
      bitCount = 0;
      if (pos + 4 > bytes.length) throw new InflateError('The data ends too soon.');
      const length = bytes[pos] | (bytes[pos + 1] << 8);
      const check = bytes[pos + 2] | (bytes[pos + 3] << 8);
      if ((length ^ 0xffff) !== check) throw new InflateError('A stored block in the data is damaged.');
      pos += 4;
      if (pos + length > bytes.length) throw new InflateError('The data ends too soon.');
      room(length);
      out.set(bytes.subarray(pos, pos + length), size);
      size += length;
      pos += length;
    } else if (type === 1) block(FIXED_LITERALS, FIXED_DISTANCES);
    else if (type === 2) {
      const [literals, distances] = dynamicTrees();
      block(literals, distances);
    } else throw new InflateError('The data uses a block type that doesn’t exist.');
  }
  return out.slice(0, size);
}
