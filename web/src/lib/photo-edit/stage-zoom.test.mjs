import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIT, actualScale, heldZoom, largestScale, wheelFactor, wheelMove, zoomAround, zoomPercent } from './stage-zoom';

const fitted = { width: 600, height: 800 };
const drawn = { width: 3024, height: 4032 };
const stage = { width: 1000, height: 850 };

test('100% is the photo’s own pixels, on any screen', () => {
  assert.equal(actualScale(fitted, drawn, 1), 3024 / 600);
  assert.equal(actualScale(fitted, drawn, 2), 3024 / 1200);
  assert.equal(zoomPercent(actualScale(fitted, drawn, 1.5), fitted, drawn, 1.5), 100);
});

test('zooms no further than 200%, and always at least twice', () => {
  assert.equal(largestScale(fitted, drawn, 1), 2 * (3024 / 600));
  assert.equal(largestScale({ width: 900, height: 600 }, { width: 900, height: 600 }, 1), 2);
});

test('the spot under the pointer stays under it', () => {
  const point = { x: 120, y: -80 };
  const zoomed = zoomAround(FIT, 2, point, 10);
  assert.equal(zoomed.scale, 2);
  // The photo-relative spot under the pointer, before and after.
  const before = { x: (point.x - FIT.x) / FIT.scale, y: (point.y - FIT.y) / FIT.scale };
  const after = { x: (point.x - zoomed.x) / zoomed.scale, y: (point.y - zoomed.y) / zoomed.scale };
  assert.deepEqual(after, before);
});

test('zooming out past fitted comes back to fitted, centred', () => {
  assert.deepEqual(zoomAround({ scale: 1.2, x: 40, y: 10 }, 0.5, { x: 0, y: 0 }, 10), FIT);
  assert.deepEqual(heldZoom({ scale: 0.7, x: 5, y: 5 }, fitted, stage, 10), FIT);
});

test('the photo can be moved only as far as its edge', () => {
  // 3x: 1800 wide in a 1000 stage less 48 of margin: 424 each way.
  const held = heldZoom({ scale: 3, x: 5000, y: -5000 }, fitted, stage, 10);
  assert.equal(held.x, (1800 - 952) / 2);
  assert.equal(held.y, -(2400 - 802) / 2);
  // A side that still fits does not move at all.
  assert.equal(heldZoom({ scale: 1.1, x: 300, y: 0 }, fitted, stage, 10).x, 0);
  assert.equal(heldZoom({ scale: 30, x: 0, y: 0 }, fitted, stage, 10).scale, 10);
});

test('a wheel turn zooms in going up and out going down, by lines or pixels', () => {
  assert.ok(wheelFactor({ deltaY: -100, deltaMode: 0 }) > 1);
  assert.ok(wheelFactor({ deltaY: 100, deltaMode: 0 }) < 1);
  assert.equal(wheelFactor({ deltaY: -3, deltaMode: 1 }), wheelFactor({ deltaY: -48, deltaMode: 0 }));
  // A huge flick is held to one step.
  assert.equal(wheelFactor({ deltaY: -100000, deltaMode: 0 }), wheelFactor({ deltaY: -300, deltaMode: 0 }));
});

test('the wheel moves the photo the way a page scrolls, and Shift turns it sideways', () => {
  assert.deepEqual(wheelMove({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: false }), { x: -0, y: -100 });
  assert.deepEqual(wheelMove({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: true }), { x: -100, y: 0 });
  assert.deepEqual(wheelMove({ deltaX: 20, deltaY: 0, deltaMode: 0, shiftKey: false }), { x: -20, y: -0 });
});
