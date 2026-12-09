// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/spots.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packPoints, unpackPoints } from './masks.ts';
import { applyPreset, changedGroups, describeSettings, pasteGroups, readPresetSettings, settingsFrom } from './presets.ts';
import { describeChange, freshRecipe, isDefaultRecipe, normaliseRecipe, recipeBytes, sameRecipe, MAX_RECIPE_BYTES } from './recipe.ts';
import {
  MAX_SPOTS,
  MAX_SPOT_POINTS,
  SPOT_SIZE,
  describeSpotChange,
  fallbackSource,
  findSources,
  makeSpot,
  moveSpot,
  normaliseSpots,
  simplifyStroke,
  sizeFromSteps,
  sourcesIn,
  spotBounds,
  spotName,
  stepsFromSize,
} from './spots.ts';

const dot = (x, y, extra = {}) => ({ id: 'd1', kind: 'heal', points: packPoints([x, y]), size: 0.01, feather: 50, opacity: 100, dx: 0.05, dy: 0, ...extra });

describe('spots in a recipe', () => {
  it('an older recipe opens with none', () => {
    assert.deepEqual(normaliseRecipe({ exposure: 1 }).spots, []);
    assert.deepEqual(freshRecipe().spots, []);
  });

  it('keeps good spots and clamps them', () => {
    const [spot] = normaliseSpots([{ ...dot(0.4, 0.6), kind: 'clone', size: 9, feather: 140, opacity: 0, dx: 3, dy: -0.25 }]);
    assert.equal(spot.kind, 'clone');
    assert.equal(spot.size, SPOT_SIZE.max);
    assert.equal(spot.feather, 100);
    assert.equal(spot.opacity, 1);
    assert.equal(spot.dx, 1);
    assert.equal(spot.dy, -0.25);
    assert.deepEqual(unpackPoints(spot.points).map((v) => Number(v.toFixed(3))), [0.4, 0.6]);
  });

  it('drops what it cannot read', () => {
    const spots = normaliseSpots([null, 'spot', { kind: 'heal' }, { ...dot(0.5, 0.5), points: '!!' }, { ...dot(0.5, 0.5), points: '' }, dot(0.2, 0.2)]);
    assert.equal(spots.length, 1);
    assert.equal(normaliseSpots({ not: 'a list' }).length, 0);
  });

  it('heals unknown kinds and gives repeated ids new ones', () => {
    const spots = normaliseSpots([dot(0.1, 0.1, { kind: 'paint' }), dot(0.2, 0.2)]);
    assert.equal(spots[0].kind, 'heal');
    assert.notEqual(spots[0].id, spots[1].id);
  });

  it(`keeps at most ${MAX_SPOTS}`, () => {
    const many = Array.from({ length: MAX_SPOTS + 20 }, (_, i) => dot(0.5, 0.5, { id: `s${i}` }));
    assert.equal(normaliseSpots(many).length, MAX_SPOTS);
  });

  it(`${MAX_SPOTS} dots fit in a recipe`, () => {
    const recipe = { ...freshRecipe(), spots: Array.from({ length: MAX_SPOTS }, (_, i) => dot(Math.random(), Math.random(), { id: `s${i}`, size: 0.012345, dx: -0.04567, dy: 0.01234 })) };
    assert.ok(recipeBytes(recipe) < MAX_RECIPE_BYTES / 2, `${recipeBytes(recipe)} bytes`);
  });

  it('counts as an edit, and as a change', () => {
    const before = freshRecipe();
    const after = { ...before, spots: [dot(0.5, 0.5)] };
    assert.equal(isDefaultRecipe(after), false);
    assert.equal(sameRecipe(before, after), false);
    assert.equal(sameRecipe(after, normaliseRecipe(JSON.parse(JSON.stringify(after)))), true);
    assert.equal(describeChange(before, after), 'Heal a spot');
  });
});

describe('history labels', () => {
  const a = dot(0.5, 0.5);
  it('names each kind of change', () => {
    assert.equal(describeSpotChange([], [{ ...a, kind: 'clone' }]), 'Clone a spot');
    assert.equal(describeSpotChange([], [{ ...a, points: packPoints([0.1, 0.1, 0.2, 0.2]) }]), 'Heal a stroke');
    assert.equal(describeSpotChange([a], []), 'Remove all spots');
    assert.equal(describeSpotChange([a, { ...a, id: 'd2' }], [a]), 'Delete a spot');
    assert.equal(describeSpotChange([a], [{ ...a, dx: 0.1 }]), 'Spot source');
    assert.equal(describeSpotChange([a], [{ ...a, kind: 'clone' }]), 'Spot: clone');
    assert.equal(describeSpotChange([a], [{ ...a, opacity: 60 }]), 'Spot opacity 60');
    assert.equal(describeSpotChange([a], [moveSpot(a, 0.1, 0, true)]), 'Move a spot');
    assert.equal(describeSpotChange([], [a, { ...a, id: 'd2' }]), 'Paste spots');
  });

  it('lists spots by number', () => {
    assert.equal(spotName([a, { ...a, kind: 'clone', points: packPoints([0, 0, 1, 1]) }], 1), 'Stroke 2 · Clone');
  });
});

describe('strokes', () => {
  it(`keeps a long stroke to ${MAX_SPOT_POINTS} points, ends and all`, () => {
    const points = [];
    for (let i = 0; i <= 1000; i++) points.push(i / 1000, 0.5 + Math.sin(i / 50) * 0.2);
    const kept = simplifyStroke(points, 0.001, 1.5);
    assert.ok(kept.length / 2 <= MAX_SPOT_POINTS, `${kept.length / 2} points`);
    assert.deepEqual(kept.slice(0, 2), points.slice(0, 2));
    assert.deepEqual(kept.slice(-2), points.slice(-2));
  });

  it('drops points closer than a third of the brush', () => {
    const kept = simplifyStroke([0.5, 0.5, 0.501, 0.5, 0.502, 0.5, 0.6, 0.5], 0.03, 1);
    assert.deepEqual(kept, [0.5, 0.5, 0.6, 0.5]);
  });

  it('a click is a dot', () => {
    const spot = makeSpot([0.3, 0.7], { kind: 'clone', size: 0.02, feather: 10, opacity: 80 }, 1.5);
    assert.equal(unpackPoints(spot.points).length, 2);
    assert.equal(spot.kind, 'clone');
    assert.equal(normaliseSpots([spot])[0].opacity, 80);
  });

  it('moving a spot leaves its source where it was', () => {
    const a = dot(0.5, 0.5, { dx: 0.1, dy: 0.05 });
    const moved = moveSpot(a, 0.02, -0.01, true);
    const [x, y] = unpackPoints(moved.points);
    assert.ok(Math.abs(x + moved.dx - 0.6) < 1e-4);
    assert.ok(Math.abs(y + moved.dy - 0.55) < 1e-4);
  });

  it('the box covers the spot and, if asked, its source', () => {
    const a = dot(0.5, 0.5, { size: 0.01, dx: 0.2, dy: 0 });
    const [x0, , x1] = spotBounds(a, 2, false);
    const [, , x1s] = spotBounds(a, 2, true);
    // The radius is of the long side, here the width.
    // Points are kept to 1/65535.
    assert.ok(Math.abs(x0 - 0.49) < 1e-4 && Math.abs(x1 - 0.51) < 1e-4, `${x0} ${x1}`);
    assert.ok(Math.abs(x1s - 0.71) < 1e-4);
  });

  it('Size steps go both ways', () => {
    for (const steps of [1, 20, 50, 100]) assert.equal(stepsFromSize(sizeFromSteps(steps)), steps);
    assert.ok(Math.abs(sizeFromSteps(1) - SPOT_SIZE.min) < 1e-12);
    assert.ok(Math.abs(sizeFromSteps(100) - SPOT_SIZE.max) < 1e-12);
  });
});

describe('finding a source', () => {
  // A soft gradient with a dark speck of dust at (100, 60) and a black block
  // to its left, where a careless search would take from.
  const width = 200;
  const height = 120;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let v = 150 + (y / height) * 60;
      if (Math.hypot(x - 100, y - 60) < 4) v = 40;
      if (x >= 70 && x < 90 && y >= 45 && y < 75) v = 0;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const pixels = { data, width, height };

  it('picks somewhere clean, clear of the spot', () => {
    const [best] = findSources(pixels, [100, 60], 5);
    assert.ok(best, 'found one');
    assert.ok(Math.hypot(best.ox, best.oy) >= 10, 'clear of the spot');
    const sx = 100 + best.ox;
    const sy = 60 + best.oy;
    assert.ok(!(sx > 62 && sx < 98 && sy > 37 && sy < 83), `not on the block: ${sx}, ${sy}`);
    // Along the gradient's own row, where the brightness matches.
    assert.ok(Math.abs(best.oy) < Math.abs(best.ox) + 1, `level with it: ${best.ox}, ${best.oy}`);
  });

  it('offers other places, none on top of each other', () => {
    const choices = findSources(pixels, [100, 60], 5);
    assert.ok(choices.length > 4);
    for (let i = 1; i < choices.length; i++) assert.ok(choices[i].cost >= choices[i - 1].cost);
  });

  it('stays inside the photo', () => {
    for (const c of findSources(pixels, [8, 8], 5)) {
      assert.ok(8 + c.ox - 5 >= 0 && 8 + c.oy - 5 >= 0, `${c.ox}, ${c.oy}`);
    }
  });

  it('turns a region of the preview into offsets of the photo', () => {
    // The same pixels as the part of a 400 × 240 preview from (100, 60).
    const spot = dot(200 / 400, 120 / 240, { size: 5 / 400 });
    const [[dx, dy]] = sourcesIn({ pixels, left: 100, top: 60, width: 400, height: 240 }, spot);
    const [best] = findSources(pixels, [100, 60], 5);
    assert.ok(Math.abs(dx - best.ox / 400) < 1e-4 && Math.abs(dy - best.oy / 240) < 1e-4);
  });

  it('falls back to beside the spot', () => {
    const [dx] = fallbackSource(dot(0.99, 0.5), 1);
    assert.ok(dx < 0);
    assert.ok(fallbackSource(dot(0.2, 0.5), 1)[0] > 0);
  });
});

describe('spots in presets and pastes', () => {
  const source = { ...freshRecipe(), exposure: 0.5, spots: [dot(0.5, 0.5), dot(0.2, 0.3, { id: 'd2', kind: 'clone' })] };

  it('is a group of its own', () => {
    assert.ok(changedGroups(source).includes('spots'));
    assert.ok(!changedGroups(freshRecipe()).includes('spots'));
  });

  it('pastes as they are, and takes the photo’s own away', () => {
    const target = { ...freshRecipe(), spots: [dot(0.9, 0.9, { id: 'mine' })] };
    const pasted = pasteGroups(target, source, ['spots']);
    assert.deepEqual(pasted.spots.map((s) => s.id), ['d1', 'd2']);
    assert.equal(pasted.exposure, 0);
    pasted.spots[0].dx = 0.9;
    assert.equal(source.spots[0].dx, 0.05, 'a copy, not shared');
    assert.deepEqual(pasteGroups(target, freshRecipe(), ['spots']).spots, []);
  });

  it('a preset keeps them, and says how many', () => {
    const settings = readPresetSettings(JSON.parse(JSON.stringify(settingsFrom(source, ['spots']))));
    assert.equal(settings.values.spots.length, 2);
    assert.equal(describeSettings(settings).find((c) => c.group === 'spots').detail, '2 spots');
    assert.equal(applyPreset(freshRecipe(), settings).spots.length, 2);
    assert.equal(applyPreset(freshRecipe(), settings, { amount: 0.3, keepCrop: true, keepWhiteBalance: true, keepExposure: false }).spots.length, 0);
  });
});
