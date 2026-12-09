/**
 * Auto: a starting point for Light, read off the photograph's histogram.
 *
 * Deliberately modest. It brings the middle of the picture toward middle
 * grey, opens the ends of the histogram where they stop short, and pulls
 * back highlights that are already blowing out. Everything it sets is an
 * ordinary slider value the person can carry on from.
 */
import type { Histogram } from './histogram';
import type { Recipe } from './recipe';

type AutoKeys = 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'vibrance';

function percentile(bins: Uint32Array, share: number): number {
  let total = 0;
  for (const count of bins) total += count;
  if (!total) return 0;
  const wanted = total * share;
  let seen = 0;
  for (let i = 0; i < bins.length; i++) {
    seen += bins[i];
    if (seen >= wanted) return i;
  }
  return bins.length - 1;
}

function toLinear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function toSrgb8(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, step: number) => Math.round(value / step) * step;

/** Light settings for a photograph whose unedited histogram is `histogram`. */
export function autoLight(histogram: Histogram): Pick<Recipe, AutoKeys> {
  const low = percentile(histogram.luma, 0.005);
  const middle = percentile(histogram.luma, 0.5);
  // The top by the fullest channel: a saturated blue clips its blue long
  // before its brightness looks high.
  const high = Math.max(
    percentile(histogram.r, 0.995),
    percentile(histogram.g, 0.995),
    percentile(histogram.b, 0.995),
  );

  // Toward middle grey, but never so far that the brightest part blows out:
  // a dark, low-key picture is dark on purpose and keeps its highlights.
  const toward = Math.log2(0.18 / Math.max(toLinear(middle), 1e-3)) * 0.5;
  const headroom = Math.log2(toLinear(248) / Math.max(toLinear(high), 1e-3));
  const exposure = clamp(Math.min(toward, Math.max(headroom, 0)), -1.5, 1.5);
  // Whites from where the top of the histogram lands after that.
  const top = toSrgb8(toLinear(high) * 2 ** exposure);
  const whites = top < 240 ? clamp((240 - top) * 0.6, 0, 35) : 0;
  const blacks = low > 6 ? -clamp((low - 4) * 1.5, 0, 50) : 0;
  // By brightness, not by any channel at its limit: a saturated blue has its
  // blue channel full without being a blown highlight.
  const highlights = top >= 250 ? -35 : top >= 235 ? -20 : -10;
  const shadows = middle < 100 ? clamp((100 - middle) * 0.4, 0, 30) : 5;

  return {
    exposure: round(exposure, 0.05),
    contrast: 8,
    highlights: Math.round(highlights),
    shadows: Math.round(shadows),
    whites: Math.round(whites),
    blacks: Math.round(blacks),
    vibrance: 12,
  };
}
