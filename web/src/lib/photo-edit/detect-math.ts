/**
 * The arithmetic around the subject and sky models: the picture in, the
 * answer out, scaled to the photo and fitted to its edges. Pure, so it can
 * be checked in tests; detect.worker.ts runs it.
 */

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** RGBA pixels as the models read them: planes of R, G and B, normalised as ImageNet was. */
export function toTensor(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[c * plane + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  }
  return out;
}

/** RGBA pixels as the people model reads them: interleaved R, G, B from -1 to 1 (MediaPipe's 127.5 ± 127.5). */
export function toTensorSigned(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[i * 3 + c] = rgba[i * 4 + c] / 127.5 - 1;
  }
  return out;
}

/** Interleaved logits for `classes` classes a pixel, as one 0–1 plane per class. */
export function softmaxPlanes(logits: Float32Array, pixels: number, classes: number): Float32Array[] {
  const planes = Array.from({ length: classes }, () => new Float32Array(pixels));
  for (let i = 0; i < pixels; i++) {
    let top = -Infinity;
    for (let c = 0; c < classes; c++) top = Math.max(top, logits[i * classes + c]);
    let sum = 0;
    for (let c = 0; c < classes; c++) sum += Math.exp(logits[i * classes + c] - top);
    for (let c = 0; c < classes; c++) planes[c][i] = Math.exp(logits[i * classes + c] - top) / sum;
  }
  return planes;
}

/** The answer SAM is surest of, of the several it gives: its index. */
export function bestMask(scores: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  return best;
}

/** A model's answer as 0–1: some export logits, some already squash them. */
export function toProbability(values: Float32Array): Float32Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const out = new Float32Array(values.length);
  if (lo >= -1e-3 && hi <= 1 + 1e-3) {
    for (let i = 0; i < values.length; i++) out[i] = Math.min(1, Math.max(0, values[i]));
  } else {
    for (let i = 0; i < values.length; i++) out[i] = 1 / (1 + Math.exp(-values[i]));
  }
  return out;
}

/** Bilinear scaling of one plane, sampling pixel centres. */
export function resize(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  const sx = sw / dw;
  const sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const top = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const bottom = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * dw + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

/** The mean over a (2r+1)² square around each pixel, the square cut short at the edges. */
export function boxMean(src: Float32Array, width: number, height: number, r: number): Float32Array {
  const across = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let x = 0; x <= Math.min(r, width - 1); x++) sum += src[row + x];
    for (let x = 0; x < width; x++) {
      const lo = Math.max(0, x - r);
      const hi = Math.min(width - 1, x + r);
      across[row + x] = sum / (hi - lo + 1);
      if (x + r + 1 < width) sum += src[row + x + r + 1];
      if (x - r >= 0) sum -= src[row + x - r];
    }
  }
  const out = new Float32Array(width * height);
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = 0; y <= Math.min(r, height - 1); y++) sum += across[y * width + x];
    for (let y = 0; y < height; y++) {
      const lo = Math.max(0, y - r);
      const hi = Math.min(height - 1, y + r);
      out[y * width + x] = sum / (hi - lo + 1);
      if (y + r + 1 < height) sum += across[(y + r + 1) * width + x];
      if (y - r >= 0) sum -= across[(y - r) * width + x];
    }
  }
  return out;
}

/**
 * He, Sun and Tang's guided filter: `p` (a rough matte) made to follow the
 * edges in `guide` (the photo's brightness, 0–1). A sky found at 320 px then
 * meets branches and rooftops where they really are.
 */
export function guidedFilter(guide: Float32Array, p: Float32Array, width: number, height: number, r: number, eps: number): Float32Array {
  const n = width * height;
  const ip = new Float32Array(n);
  const ii = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ip[i] = guide[i] * p[i];
    ii[i] = guide[i] * guide[i];
  }
  const meanI = boxMean(guide, width, height, r);
  const meanP = boxMean(p, width, height, r);
  const corrIP = boxMean(ip, width, height, r);
  const corrII = boxMean(ii, width, height, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const variance = corrII[i] - meanI[i] * meanI[i];
    const covariance = corrIP[i] - meanI[i] * meanP[i];
    a[i] = covariance / (variance + eps);
    b[i] = meanP[i] - a[i] * meanI[i];
  }
  const meanA = boxMean(a, width, height, r);
  const meanB = boxMean(b, width, height, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, meanA[i] * guide[i] + meanB[i]));
  return out;
}

/** Brightness 0–1 of RGBA pixels. */
export function luminance(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  return out;
}

/** The matte's size for a photo of `width` × `height`, its longer side `edge`. */
export function matteSize(width: number, height: number, edge: number): { width: number; height: number } {
  const factor = edge / Math.max(width, height);
  return { width: Math.max(8, Math.round(width * factor)), height: Math.max(8, Math.round(height * factor)) };
}

/**
 * A model's square answer as the photo's matte: 0–1, scaled to `out`, and
 * fitted to the guide's edges when one is given.
 */
export function finishMatte(
  values: Float32Array,
  side: number,
  out: { width: number; height: number },
  guide?: { rgba: ArrayLike<number> },
): Uint8Array {
  let matte = resize(toProbability(values), side, side, out.width, out.height);
  if (guide) {
    const radius = Math.max(2, Math.round(Math.max(out.width, out.height) / 128));
    matte = guidedFilter(luminance(guide.rgba, out.width, out.height), matte, out.width, out.height, radius, 1e-3);
  }
  const bytes = new Uint8Array(matte.length);
  for (let i = 0; i < matte.length; i++) bytes[i] = Math.round(matte[i] * 255);
  return bytes;
}

/** Bytes to lowercase hex, for comparing a download with its SHA-256. */
export function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}
