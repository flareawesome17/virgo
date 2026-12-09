/**
 * Auto straighten: the turn that levels the photograph's horizon, or makes
 * its upright lines stand straight.
 *
 * Every strong edge in a small grey copy votes for its own tilt from the
 * nearest of level or upright, weighted by how strong it is. The tilt most
 * edges agree on, within MAX_TILT, is the one turned away. A photograph with
 * no such lines (a face close up, a field of grass) gets no answer rather
 * than a guess.
 */

const MAX_TILT = 15;
/** Votes are counted in steps this fine, in degrees. */
const STEP = 0.1;

/**
 * The Straighten angle (degrees, clockwise, as the recipe keeps it) that
 * levels a picture whose brightness is `grey` (0–1, top row first), or null
 * when it has nothing to level by.
 */
export function levelAngle(grey: Float32Array, width: number, height: number): number | null {
  const bins = new Float64Array(Math.round((MAX_TILT * 2) / STEP) + 1);
  let total = 0;
  let strongest = 0;
  const mags = new Float32Array(width * height);
  const tilts = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const at = (dx: number, dy: number) => grey[(y + dy) * width + x + dx];
      const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
      const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
      const mag = Math.hypot(gx, gy);
      const i = y * width + x;
      mags[i] = mag;
      strongest = Math.max(strongest, mag);
      // The edge runs across its gradient; its tilt from the nearest of
      // level and upright, in screen degrees (y down).
      const along = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
      tilts[i] = ((((along + 45) % 90) + 90) % 90) - 45;
    }
  }
  if (strongest <= 0) return null;
  const floor = strongest * 0.25;
  for (let i = 0; i < mags.length; i++) {
    const mag = mags[i];
    if (mag < floor || Math.abs(tilts[i]) > MAX_TILT) continue;
    const weight = mag * mag;
    bins[Math.round((tilts[i] + MAX_TILT) / STEP)] += weight;
    total += weight;
  }
  if (total <= 0) return null;
  // Smoothed over half a degree, so one tilt is not split between bins.
  const reach = Math.round(0.5 / STEP);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < bins.length; i++) {
    let score = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(bins.length - 1, i + reach); j++) score += bins[j] * (1 - Math.abs(j - i) / (reach + 1));
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  // Too few edges agree: no clear line to level by.
  if (best < 0 || bestScore < total * 0.12) return null;
  const tilt = best * STEP - MAX_TILT;
  return Math.round(-tilt * 10) / 10;
}
