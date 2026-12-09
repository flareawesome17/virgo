/**
 * A picture's histogram, counted from its 8-bit pixels: what the panels draw
 * and what Auto reads. Kept apart from the engines so the computer's (WebGL)
 * and the phone's (Skia) count the same way.
 */
export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  /** Share of pixels at pure black / pure white in any channel. */
  clippedShadows: number;
  clippedHighlights: number;
}

export function countPixels(rgba: Uint8Array): Histogram {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  let dark = 0;
  let bright = 0;
  const pixels = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const red = rgba[i];
    const green = rgba[i + 1];
    const blue = rgba[i + 2];
    r[red]++;
    g[green]++;
    b[blue]++;
    luma[Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)]++;
    if (red === 0 && green === 0 && blue === 0) dark++;
    if (red === 255 || green === 255 || blue === 255) bright++;
  }
  return {
    r,
    g,
    b,
    luma,
    clippedShadows: pixels ? dark / pixels : 0,
    clippedHighlights: pixels ? bright / pixels : 0,
  };
}
