/**
 * A RAW's embedded JPEG, made to stand the right way up by itself.
 *
 * The camera records which way up a photo goes in the RAW's own tags, and
 * the preview inside usually says nothing, or says "upright" when it is not.
 * Browsers turn a JPEG by the orientation in its EXIF, for <img> and for
 * createImageBitmap alike; so the preview is served with its EXIF replaced
 * by a minimal one carrying the RAW's orientation, and nothing on the page
 * has to know about rotation.
 *
 * Only APP1 EXIF segments are dropped. The colour profile, in APP2, stays.
 */
export function orientedJpeg(jpeg: Uint8Array, orientation: number): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;

  const keep: Uint8Array[] = [];
  let dropped = 0;
  let i = 2;
  let insertAt = 0;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff) {
    const marker = jpeg[i + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const end = i + 2 + ((jpeg[i + 2] << 8) | jpeg[i + 3]);
    const exif =
      marker === 0xe1 && jpeg[i + 4] === 0x45 && jpeg[i + 5] === 0x78 && jpeg[i + 6] === 0x69 && jpeg[i + 7] === 0x66;
    if (exif) dropped += 1;
    else keep.push(jpeg.subarray(i, end));
    // After JFIF's APP0, which belongs first.
    if (marker === 0xe0 && keep.length === 1) insertAt = 1;
    i = end;
  }
  if (dropped === 0 && (orientation < 2 || orientation > 8)) return jpeg;

  const segments = [...keep];
  if (orientation >= 2 && orientation <= 8) segments.splice(insertAt, 0, exifSegment(orientation));
  const rest = jpeg.subarray(i);
  const total = 2 + segments.reduce((n, s) => n + s.length, 0) + rest.length;
  const out = new Uint8Array(total);
  out[0] = 0xff;
  out[1] = 0xd8;
  let at = 2;
  for (const s of segments) {
    out.set(s, at);
    at += s.length;
  }
  out.set(rest, at);
  return out;
}

/** APP1 "Exif" with one tag: Orientation. */
function exifSegment(orientation: number): Uint8Array {
  // prettier-ignore
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const length = body.length + 2;
  return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...body]);
}
