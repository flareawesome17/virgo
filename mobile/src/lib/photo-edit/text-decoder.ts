/**
 * UTF-8 TextDecoder for phones whose JavaScript lacks one. The preset reader
 * (lightroom.ts, the same file as the computer's) decodes with TextDecoder;
 * this puts a UTF-8 one in place when the phone has none, and leaves a real
 * one alone.
 */

class Utf8Decoder {
  readonly encoding = 'utf-8';

  decode(input?: ArrayBufferView | ArrayBuffer): string {
    if (!input) return '';
    const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return decodeUtf8(bytes);
  }
}

/** UTF-8 to a string: a leading byte-order mark dropped, broken sequences as U+FFFD, as TextDecoder does. */
export function decodeUtf8(bytes: Uint8Array): string {
  const units: number[] = [];
  const parts: string[] = [];
  const flush = () => {
    parts.push(String.fromCharCode(...units));
    units.length = 0;
  };
  let i = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length) {
    const first = bytes[i];
    let point = 0xfffd;
    let need = 0;
    let min = 0;
    if (first < 0x80) {
      point = first;
    } else if (first >= 0xc2 && first < 0xe0) {
      need = 1;
      point = first & 0x1f;
      min = 0x80;
    } else if (first >= 0xe0 && first < 0xf0) {
      need = 2;
      point = first & 0x0f;
      min = 0x800;
    } else if (first >= 0xf0 && first < 0xf5) {
      need = 3;
      point = first & 0x07;
      min = 0x10000;
    }
    i++;
    if (need) {
      // A sequence cut short is one U+FFFD for the bytes it had, as TextDecoder counts it.
      let taken = 0;
      while (taken < need && i + taken < bytes.length && (bytes[i + taken] & 0xc0) === 0x80) {
        point = (point << 6) | (bytes[i + taken] & 0x3f);
        taken++;
      }
      i += taken;
      if (taken < need || point < min || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) point = 0xfffd;
    } else if (first >= 0x80) point = 0xfffd;
    if (point > 0xffff) {
      point -= 0x10000;
      units.push(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff));
    } else units.push(point);
    if (units.length >= 8192) flush();
  }
  flush();
  return parts.join('');
}

export function ensureTextDecoder(): void {
  const scope = globalThis as { TextDecoder?: unknown };
  if (typeof scope.TextDecoder === 'function') return;
  scope.TextDecoder = Utf8Decoder;
}
