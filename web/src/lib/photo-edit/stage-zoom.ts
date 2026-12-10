/**
 * Zooming the editor's photo: how big it is drawn and where it sits.
 *
 * The photo is fitted to the stage at a scale of 1. Zoomed, it is drawn that
 * many times larger and moved by `x` and `y`, in CSS pixels from the stage's
 * middle, and the overlays (masks, spots, pickers) are handed the larger size,
 * so they keep finding the same places on it.
 *
 * Pure, so the arithmetic has tests of its own.
 */

export interface Size {
  width: number;
  height: number;
}

export interface StageZoom {
  /** 1 is fitted to the stage. */
  scale: number;
  /** Where the photo's middle is, from the stage's middle, in CSS pixels. */
  x: number;
  y: number;
}

export const FIT: StageZoom = { scale: 1, x: 0, y: 0 };

/** Room kept between the photo's edge and the stage's when it is moved to the edge. */
const MARGIN = 24;

/** The scale at which one of the photo's pixels is one of the screen's: 100%. */
export function actualScale(fitted: Size, drawn: Size, dpr: number): number {
  return drawn.width / (Math.max(1, fitted.width) * Math.max(0.1, dpr));
}

/** The furthest in: 200% of the photo, and never less than twice its fitted size. */
export function largestScale(fitted: Size, drawn: Size, dpr: number): number {
  return Math.max(2, 2 * actualScale(fitted, drawn, dpr));
}

/** How far the photo may move each way at a scale: as far as brings its edge to the stage's. */
function reach(fitted: number, scale: number, stage: number): number {
  return Math.max(0, (fitted * scale - (stage - MARGIN * 2)) / 2);
}

/** A zoom kept to what makes sense: between fitted and `largest`, with the photo in view. */
export function heldZoom(zoom: StageZoom, fitted: Size, stage: Size, largest: number): StageZoom {
  const scale = Math.min(largest, Math.max(1, zoom.scale));
  if (scale <= 1) return FIT;
  const rx = reach(fitted.width, scale, stage.width);
  const ry = reach(fitted.height, scale, stage.height);
  return { scale, x: Math.min(rx, Math.max(-rx, zoom.x)), y: Math.min(ry, Math.max(-ry, zoom.y)) };
}

/**
 * Zoomed by `factor` around a point (from the stage's middle): the spot under
 * the pointer stays under the pointer, as everywhere else a wheel zooms.
 */
export function zoomAround(zoom: StageZoom, factor: number, point: { x: number; y: number }, largest: number): StageZoom {
  const scale = Math.min(largest, Math.max(1, zoom.scale * factor));
  if (scale <= 1) return FIT;
  const k = scale / zoom.scale;
  return { scale, x: point.x - (point.x - zoom.x) * k, y: point.y - (point.y - zoom.y) * k };
}

/** A wheel turn as a zoom factor: a mouse's click is about 1.3 times, a touchpad's flick less. */
export function wheelFactor(event: { deltaY: number; deltaMode: number }): number {
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
  return Math.exp(-Math.max(-300, Math.min(300, pixels)) * 0.0025);
}

/** A wheel turn as a move, in CSS pixels: the photo goes the way the page would scroll. */
export function wheelMove(event: { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean }): { x: number; y: number } {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  // Shift turns a mouse's up-and-down wheel sideways, as in a browser.
  const sideways = event.shiftKey && event.deltaX === 0;
  return sideways ? { x: -event.deltaY * unit, y: 0 } : { x: -event.deltaX * unit, y: -event.deltaY * unit };
}

/** The zoom as people read it: 100% is the photo's own pixels. */
export function zoomPercent(scale: number, fitted: Size, drawn: Size, dpr: number): number {
  return Math.round((scale / actualScale(fitted, drawn, dpr)) * 100);
}
