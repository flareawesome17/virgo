/**
 * Remove's spots, healed or cloned into a photograph's pixels on the phone.
 *
 * The computer does this on the graphics card (engine.ts, FIELD and PATCH);
 * Skia has nowhere to keep the in-between field, so here it is arithmetic
 * over the few pixels each spot covers. The steps are the same: the
 * difference between the ring round the spot and the ring round its source,
 * spread inward over a pyramid of smaller copies (a push-pull fill), added to
 * the source's pixels and blended in by the spot's soft edge.
 *
 * Pixels are 8-bit RGBA, top row first, changed in place.
 */
import { MAX_SPOT_POINTS, spotPoints, type Spot } from './spots';

const FIELD_EDGE = 256;

interface Level {
  width: number;
  height: number;
  /** r, g, b, weight per cell. */
  data: Float32Array;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Linear sample of `pixels` at (x, y) in pixels (centres at +0.5), edges clamped; 0–1. */
function sampleInto(pixels: Uint8Array, width: number, height: number, x: number, y: number, out: number[]): void {
  const fx = Math.min(width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = (y0 * width + x0) * 4;
  const b = (y0 * width + x1) * 4;
  const c = (y1 * width + x0) * 4;
  const d = (y1 * width + x1) * 4;
  for (let k = 0; k < 3; k++) {
    const top = pixels[a + k] + (pixels[b + k] - pixels[a + k]) * tx;
    const bottom = pixels[c + k] + (pixels[d + k] - pixels[c + k]) * tx;
    out[k] = (top + (bottom - top) * ty) / 255;
  }
}

function halve(level: Level): Level {
  const width = Math.max(1, Math.ceil(level.width / 2));
  const height = Math.max(1, Math.ceil(level.height / 2));
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const sx = x * 2 + dx;
          const sy = y * 2 + dy;
          if (sx >= level.width || sy >= level.height) continue;
          const i = (sy * level.width + sx) * 4;
          for (let k = 0; k < 4; k++) data[o + k] += level.data[i + k] * 0.25;
        }
      }
    }
  }
  return { width, height, data };
}

/** Linear sample of a level at (x, y) in its cells (centres at +0.5), added into `acc`. */
function addSample(level: Level, x: number, y: number, weight: number, acc: Float32Array): void {
  const fx = Math.min(level.width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(level.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(level.width - 1, x0 + 1);
  const y1 = Math.min(level.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const at = [(y0 * level.width + x0) * 4, (y0 * level.width + x1) * 4, (y1 * level.width + x0) * 4, (y1 * level.width + x1) * 4];
  for (let n = 0; n < 4; n++) {
    for (let k = 0; k < 4; k++) acc[k] += level.data[at[n] + k] * w[n] * weight;
  }
}

/** Heals or clones each spot into `pixels`, in order, each onto the result of those before it. */
export function applySpots(pixels: Uint8Array, width: number, height: number, spots: readonly Spot[]): void {
  const long = Math.max(width, height);
  const here = [0, 0, 0];
  const there = [0, 0, 0];
  const soft = [0, 0, 0];
  for (const spot of spots) {
    const pts = spotPoints(spot);
    const count = Math.min(MAX_SPOT_POINTS, Math.floor(pts.length / 2));
    if (!count) continue;
    const xs = new Float32Array(count);
    const ys = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      xs[i] = pts[i * 2] * width;
      ys[i] = pts[i * 2 + 1] * height;
    }
    const radius = Math.max(0.5, spot.size * long);
    const feather = spot.feather / 100;
    const distance = (x: number, y: number): number => {
      let d = Math.hypot(x - xs[0], y - ys[0]);
      for (let i = 1; i < count; i++) {
        const ax = xs[i - 1];
        const ay = ys[i - 1];
        const bx = xs[i] - ax;
        const by = ys[i] - ay;
        const t = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by) / Math.max(bx * bx + by * by, 1e-6)));
        d = Math.min(d, Math.hypot(x - ax - bx * t, y - ay - by * t));
      }
      return d;
    };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      minX = Math.min(minX, xs[i]);
      maxX = Math.max(maxX, xs[i]);
      minY = Math.min(minY, ys[i]);
      maxY = Math.max(maxY, ys[i]);
    }
    const pad = radius + 2;
    const x0 = Math.max(0, Math.floor(minX - pad));
    const y0 = Math.max(0, Math.floor(minY - pad));
    const x1 = Math.min(width, Math.ceil(maxX + pad));
    const y1 = Math.min(height, Math.ceil(maxY + pad));
    if (x1 <= x0 || y1 <= y0) continue;
    const ox = spot.dx * width;
    const oy = spot.dy * height;
    const heal = spot.kind === 'heal';

    // The field: what the ring round the spot needs added to its source's ring.
    const ring = radius + 2;
    const fx = x0 - ring;
    const fy = y0 - ring;
    const fwPx = x1 - x0 + ring * 2;
    const fhPx = y1 - y0 + ring * 2;
    const scale = Math.min(1, FIELD_EDGE / Math.max(fwPx, fhPx));
    const fw = Math.max(1, Math.round(fwPx * scale));
    const fh = Math.max(1, Math.round(fhPx * scale));
    const levels: Level[] = [];
    if (heal) {
      const data = new Float32Array(fw * fh * 4);
      const hx = (fwPx / fw) * 0.25;
      const hy = (fhPx / fh) * 0.25;
      const softAt = (x: number, y: number, out: number[]) => {
        out[0] = out[1] = out[2] = 0;
        for (const [sx, sy] of [
          [hx, hy],
          [-hx, hy],
          [hx, -hy],
          [-hx, -hy],
        ]) {
          sampleInto(pixels, width, height, x + sx, y + sy, soft);
          for (let k = 0; k < 3; k++) out[k] += soft[k] * 0.25;
        }
      };
      for (let j = 0; j < fh; j++) {
        for (let i = 0; i < fw; i++) {
          const x = fx + ((i + 0.5) / fw) * fwPx;
          const y = fy + ((j + 0.5) / fh) * fhPx;
          const sx = x + ox;
          const sy = y + oy;
          const outside =
            distance(x, y) >= radius && sx >= 0 && sy >= 0 && sx <= width && sy <= height && x >= 0 && y >= 0 && x <= width && y <= height;
          if (!outside) continue;
          softAt(x, y, here);
          softAt(sx, sy, there);
          const o = (j * fw + i) * 4;
          data[o] = here[0] - there[0];
          data[o + 1] = here[1] - there[1];
          data[o + 2] = here[2] - there[2];
          data[o + 3] = 1;
        }
      }
      levels.push({ width: fw, height: fh, data });
      while (levels[levels.length - 1].width > 1 || levels[levels.length - 1].height > 1) levels.push(halve(levels[levels.length - 1]));
    }
    const lod = Math.max(0, Math.log2(Math.max(1, radius * scale)) - 1.5);
    const top = levels.length - 1;
    const acc = new Float32Array(4);
    const lodSample = (level: number, x: number, y: number) => {
      const k = Math.min(top, Math.floor(level));
      const t = Math.min(top, level) - k;
      const at = (n: number, w: number) => {
        const m = Math.min(top, n);
        const f = 2 ** m;
        addSample(levels[m], x / f, y / f, w, acc);
      };
      at(k, 1 - t);
      if (t > 0) at(k + 1, t);
    };

    // The patch, worked out from the pixels as they stand before this spot.
    const boxW = x1 - x0;
    const patch = new Uint8Array(boxW * (y1 - y0) * 4);
    const opacity = spot.opacity / 100;
    const inner = radius * (1 - Math.max(feather, 0.04));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const o = ((y - y0) * boxW + (x - x0)) * 4;
        const i = (y * width + x) * 4;
        const cx = x + 0.5;
        const cy = y + 0.5;
        const a = (1 - smoothstep(inner, radius, distance(cx, cy))) * opacity;
        if (a <= 0) {
          patch[o] = pixels[i];
          patch[o + 1] = pixels[i + 1];
          patch[o + 2] = pixels[i + 2];
          patch[o + 3] = pixels[i + 3];
          continue;
        }
        sampleInto(pixels, width, height, cx + ox, cy + oy, there);
        if (heal) {
          acc.fill(0);
          const fxCell = ((cx - fx) / fwPx) * fw;
          const fyCell = ((cy - fy) / fhPx) * fh;
          for (let n = 0; n < 4; n++) lodSample(lod + n, fxCell, fyCell);
          for (let k = 0; k < 3; k++) {
            const d = acc[3] > 1e-5 ? acc[k] / acc[3] : 0;
            there[k] = Math.min(1, Math.max(0, there[k] + d));
          }
        }
        for (let k = 0; k < 3; k++) {
          const cur = pixels[i + k] / 255;
          patch[o + k] = Math.round((cur + (there[k] - cur) * a) * 255);
        }
        patch[o + 3] = 255;
      }
    }
    for (let y = y0; y < y1; y++) {
      pixels.set(patch.subarray((y - y0) * boxW * 4, (y - y0 + 1) * boxW * 4), (y * width + x0) * 4);
    }
  }
}
