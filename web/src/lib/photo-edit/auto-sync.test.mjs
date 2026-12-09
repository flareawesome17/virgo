// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/auto-sync.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyChange, mergeChanges, recipeChange } from './auto-sync.ts';
import { freshRecipe } from './recipe.ts';

const edit = (over) => ({ ...freshRecipe(), ...over, crs: { ...freshRecipe().crs, ...(over.crs ?? {}) } });

describe('auto sync', () => {
  it('sends only what changed, and leaves the other photo’s own settings', () => {
    const was = edit({ exposure: 0.5, contrast: 10 });
    const now = edit({ exposure: 0.8, contrast: 10 });
    const change = recipeChange(was, now);
    assert.deepEqual(change, { fields: { exposure: 0.8 }, crs: {} });
    const other = edit({ exposure: -1, contrast: 40, crs: { Clarity2012: 12 } });
    const after = applyChange(other, change);
    assert.equal(after.exposure, 0.8);
    assert.equal(after.contrast, 40);
    assert.equal(after.crs.Clarity2012, 12);
  });

  it('keeps each photo’s crop, turns, masks and Remove', () => {
    const was = edit({});
    const now = edit({ crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, turns: 1, angle: 3, flipH: true });
    assert.equal(recipeChange(was, now), null);
  });

  it('carries Camera Raw settings, curves and taking one out', () => {
    const was = edit({ crs: { Clarity2012: 10, Texture: 5 } });
    const now = edit({ crs: { Clarity2012: 20, ToneCurvePV2012: [0, 10, 255, 245] } });
    const change = recipeChange(was, now);
    assert.deepEqual(change.crs, { Clarity2012: 20, Texture: undefined, ToneCurvePV2012: [0, 10, 255, 245] });
    const after = applyChange(edit({ crs: { Texture: 30, Dehaze: 4 } }), change);
    assert.deepEqual(after.crs, { Dehaze: 4, Clarity2012: 20, ToneCurvePV2012: [0, 10, 255, 245] });
    // A copy, not the same list.
    assert.notEqual(after.crs.ToneCurvePV2012, now.crs.ToneCurvePV2012);
  });

  it('adds up changes made before it sends', () => {
    const a = recipeChange(edit({}), edit({ exposure: 0.3 }));
    const b = recipeChange(edit({ exposure: 0.3 }), edit({ exposure: 0.3, vibrance: 9, crs: { Clarity2012: 4 } }));
    const both = mergeChanges(a, b);
    assert.deepEqual(both, { fields: { exposure: 0.3, vibrance: 9 }, crs: { Clarity2012: 4 } });
    assert.equal(mergeChanges(null, a), a);
  });
});
