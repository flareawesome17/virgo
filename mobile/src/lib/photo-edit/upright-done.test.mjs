// Run: node --experimental-strip-types --import ../web/src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/upright-done.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { freshRecipe } from './recipe.ts';
import { uprightOn, withUpright, withoutUpright } from './upright-done.ts';

const FITTED = { x: 0, y: 0, w: 1, h: 1 };
const vertical = { rotate: 1.4, vertical: -24, horizontal: 0, scale: 112 };
const level = { rotate: 1.4, vertical: 0, horizontal: 0, scale: 103 };
const withCrs = (recipe, crs) => ({ ...recipe, crs: { ...recipe.crs, ...crs } });

describe('Upright, and taking it back', () => {
  it('says which one is on, and Off puts every slider it moved back', () => {
    const start = freshRecipe();
    assert.equal(uprightOn([], start), null);
    const on = withUpright(start, [], 'vertical', vertical, FITTED);
    assert.deepEqual(on.recipe.crs, { PerspectiveRotate: 1.4, PerspectiveVertical: -24, PerspectiveScale: 112 });
    const done = uprightOn(on.notes, on.recipe);
    assert.equal(done.mode, 'vertical');
    assert.deepEqual(withoutUpright(on.recipe, done), start);
  });

  it('leaves sliders moved by hand since, and is still on while one it moved stands', () => {
    const on = withUpright(freshRecipe(), [], 'vertical', vertical, FITTED);
    const byHand = withCrs(on.recipe, { PerspectiveVertical: -30, PerspectiveAspect: 12 });
    const done = uprightOn(on.notes, byHand);
    assert.equal(done.mode, 'vertical');
    assert.deepEqual(withoutUpright(byHand, done).crs, { PerspectiveVertical: -30, PerspectiveAspect: 12 });
  });

  it('gives back what was set by hand before it, Straighten and the crop too', () => {
    const before = { ...withCrs(freshRecipe(), { PerspectiveHorizontal: 10 }), angle: 3, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } };
    const on = withUpright(before, [], 'level', level, FITTED);
    assert.equal(on.recipe.angle, 0);
    assert.equal(on.recipe.crs.PerspectiveHorizontal, undefined);
    assert.deepEqual(withoutUpright(on.recipe, uprightOn(on.notes, on.recipe)), before);
  });

  it('goes back to before the first when one follows another', () => {
    const before = { ...withCrs(freshRecipe(), { PerspectiveHorizontal: 10 }), angle: 3 };
    const first = withUpright(before, [], 'level', level, FITTED);
    const second = withUpright(first.recipe, first.notes, 'vertical', vertical, FITTED);
    assert.equal(uprightOn(second.notes, second.recipe).mode, 'vertical');
    assert.deepEqual(withoutUpright(second.recipe, uprightOn(second.notes, second.recipe)), before);
    // Undo lands on the first one's values: that is the one on again.
    assert.equal(uprightOn(second.notes, first.recipe).mode, 'level');
  });

  it('is off once the sliders are reset, and when it found nothing to move', () => {
    const on = withUpright(withCrs(freshRecipe(), { PerspectiveHorizontal: 10 }), [], 'level', level, FITTED);
    assert.equal(uprightOn(on.notes, freshRecipe()), null);
    const flat = withUpright(freshRecipe(), [], 'level', { rotate: 0, vertical: 0, horizontal: 0, scale: 100 }, FITTED);
    assert.equal(uprightOn(flat.notes, flat.recipe), null);
    assert.deepEqual(flat.recipe, freshRecipe());
  });
});
