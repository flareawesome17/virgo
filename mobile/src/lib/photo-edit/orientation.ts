/**
 * Turning a decoded original upright.
 *
 * A phone's photograph is often stored sideways with an EXIF note saying
 * which way up it goes. The album's display copies are already upright; the
 * original, decoded by Skia, may or may not be, depending on the platform's
 * decoder. So the note is read, and whichever of "as decoded" and "as the
 * note says" matches the upright display copy is the one kept.
 */
import { AlphaType, ColorType, Skia, type SkImage } from '@shopify/react-native-skia';

/** The EXIF orientation (1–8) of a JPEG, 1 when it has none. */
export function exifOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return 1;
    const marker = bytes[at + 1];
    if (marker === 0xda || marker === 0xd9) return 1;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    const start = at + 4;
    if (
      marker === 0xe1 &&
      bytes[start] === 0x45 &&
      bytes[start + 1] === 0x78 &&
      bytes[start + 2] === 0x69 &&
      bytes[start + 3] === 0x66
    ) {
      const tiff = start + 6;
      const little = bytes[tiff] === 0x49;
      const u16 = (o: number) => (little ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1]);
      const u32 = (o: number) =>
        little
          ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0
          : ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > bytes.length) return 1;
      const entries = u16(ifd);
      for (let i = 0; i < entries; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > bytes.length) return 1;
        if (u16(entry) === 0x0112) {
          const value = u16(entry + 8);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    at = start + length - 2;
  }
  return 1;
}

/** Whether an orientation turns the picture a quarter, swapping width and height. */
export function swapsSides(orientation: number): boolean {
  return orientation >= 5;
}

/** `image` drawn the way `orientation` says is upright. */
export function orient(image: SkImage, orientation: number): SkImage {
  if (orientation <= 1 || orientation > 8) return image;
  const w = image.width();
  const h = image.height();
  const swap = swapsSides(orientation);
  const surface = Skia.Surface.Make(swap ? h : w, swap ? w : h);
  if (!surface) throw new Error('This phone could not turn the photo upright.');
  // x' = a·x + b·y + c, y' = d·x + e·y + f
  const m: Record<number, number[]> = {
    2: [-1, 0, w, 0, 1, 0],
    3: [-1, 0, w, 0, -1, h],
    4: [1, 0, 0, 0, -1, h],
    5: [0, 1, 0, 1, 0, 0],
    6: [0, -1, h, 1, 0, 0],
    7: [0, -1, h, -1, 0, w],
    8: [0, 1, 0, -1, 0, w],
  };
  const canvas = surface.getCanvas();
  canvas.concat(Skia.Matrix([...m[orientation], 0, 0, 1]));
  canvas.drawImage(image, 0, 0);
  return surface.makeImageSnapshot();
}

/** A tiny grey copy, for telling which way round a picture is. */
function signature(image: SkImage, width: number, height: number): Float32Array | null {
  const surface = Skia.Surface.Make(width, height);
  if (!surface) return null;
  const paint = Skia.Paint();
  surface.getCanvas().drawImageRect(image, Skia.XYWHRect(0, 0, image.width(), image.height()), Skia.XYWHRect(0, 0, width, height), paint);
  const pixels = surface
    .makeImageSnapshot()
    .readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  if (!(pixels instanceof Uint8Array)) return null;
  const out = new Float32Array(width * height);
  let mean = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2];
    mean += out[i];
  }
  mean /= out.length;
  for (let i = 0; i < out.length; i++) out[i] -= mean;
  return out;
}

/**
 * The original, upright: as decoded, or turned as its EXIF note says,
 * whichever looks like `upright` (the album's display copy).
 */
export function uprightOriginal(decoded: SkImage, bytes: Uint8Array, upright: SkImage): SkImage {
  const orientation = exifOrientation(bytes);
  if (orientation === 1) return decoded;
  const wantTall = upright.height() > upright.width();
  const candidates = [decoded, orient(decoded, orientation)].filter(
    (image) => image.width() === image.height() || image.height() > image.width() === wantTall,
  );
  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) return decoded;
  const sw = 24;
  const sh = Math.max(1, Math.round((sw * upright.height()) / upright.width()));
  const target = signature(upright, sw, sh);
  if (!target) return decoded;
  let best = candidates[0];
  let bestScore = Infinity;
  for (const image of candidates) {
    const sig = signature(image, sw, sh);
    if (!sig) continue;
    let score = 0;
    for (let i = 0; i < sig.length; i++) score += (sig[i] - target[i]) ** 2;
    if (score < bestScore) {
      bestScore = score;
      best = image;
    }
  }
  return best;
}
