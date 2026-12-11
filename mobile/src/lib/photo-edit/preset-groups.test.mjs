// Run: node --experimental-strip-types --import ../web/src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/preset-groups.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OWN_GROUP, ownGroupNames, presetGroups } from './preset-groups.ts';
import { VIRGO_PRESETS } from './presets.ts';
import { tipFor } from './tips.ts';

const settings = { v: 1, groups: ['light'], values: { exposure: 0.2 }, crs: {} };
const own = (id, name, group) => ({ id, name, group, settings, source: null, builtIn: false });
const brought = (id, name, group, notes = []) => ({
  id,
  name,
  group,
  settings,
  source: { file: `${name}.xmp`, kind: 'xmp', notes, importedAt: '2026-12-12T00:00:00Z' },
  builtIn: false,
});

describe('preset groups on the phone', () => {
  const presets = [
    own('a', 'Golden', 'Wedding'),
    brought('b', 'Film 01', 'Imported · Moody film', ['A profile is drawn close.']),
    own('c', 'Mine', OWN_GROUP),
    brought('d', 'Kodak 1', 'Kodak'),
    own('e', 'Beach', 'Albums 10'),
    own('f', 'Beach 2', 'Albums 9'),
    ...VIRGO_PRESETS,
  ];

  it('lists Recent, then Yours first and the rest A to Z, then brought in, then Virgo’s in their order', () => {
    const groups = presetGroups(presets, ['d', 'gone', 'a']);
    assert.deepEqual(
      groups.map((group) => [group.kind, group.name]),
      [
        ['recent', 'Recent'],
        ['yours', OWN_GROUP],
        ['yours', 'Albums 9'],
        ['yours', 'Albums 10'],
        ['yours', 'Wedding'],
        ['brought', 'Imported · Moody film'],
        ['brought', 'Kodak'],
        ['virgo', 'Virgo · Basics'],
        ['virgo', 'Virgo · Black and white'],
        ['virgo', 'Virgo · Film and mood'],
      ],
    );
    // Recent keeps its order and skips presets that were deleted.
    assert.deepEqual(groups[0].presets.map((preset) => preset.id), ['d', 'a']);
    assert.equal(groups.find((group) => group.name === 'Imported · Moody film').approximate, true);
    assert.equal(groups.find((group) => group.name === 'Kodak').approximate, false);
  });

  it('has no Recent until something was kept', () => {
    assert.notEqual(presetGroups(presets, [])[0].kind, 'recent');
  });

  it('offers the person’s own groups for Move and New preset, Yours always first', () => {
    assert.deepEqual(ownGroupNames(presets), [OWN_GROUP, 'Albums 9', 'Albums 10', 'Imported · Moody film', 'Kodak', 'Wedding']);
    assert.deepEqual(ownGroupNames(VIRGO_PRESETS), [OWN_GROUP]);
  });
});

describe('slider tips', () => {
  it('has a line for every slider the phone shows', () => {
    for (const label of ['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks', 'Temp', 'Tint', 'Vibrance', 'Saturation']) {
      assert.ok(tipFor(label), label);
    }
    for (const label of ['Texture', 'Clarity', 'Dehaze', 'Vignette', 'Grain', 'Distortion', 'Vignetting', 'Amount', 'Feather', 'Flow', 'Density']) {
      assert.ok(tipFor(label), label);
    }
  });

  it('reads the mixer’s names and “Amount · name”', () => {
    assert.match(tipFor('Orange luminance'), /lighter or darker/);
    assert.match(tipFor('Blue saturation'), /stronger or weaker/);
    assert.equal(tipFor('Amount · Golden hour'), tipFor('Amount'));
    assert.equal(tipFor('Something new'), null);
  });
});
