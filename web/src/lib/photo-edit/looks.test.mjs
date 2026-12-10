// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/looks.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeCrsChange } from './crs.ts';
import {
  LOOK_TABLE,
  LOOKS,
  chosenLook,
  lookAmount,
  lookById,
  lookFor,
  lookNamed,
  lookTable,
  lookTone,
  nearestLook,
  profileSettings,
  toneCurve,
} from './looks.ts';
import { RAW_LIFT_EV } from './raw.ts';
import { RECIPE_VERSION, isDefaultRecipe, normaliseRecipe } from './recipe.ts';

const WHITE = 2 ** RAW_LIFT_EV;
const near = (actual, expected, within, message) =>
  assert.ok(Math.abs(actual - expected) <= within, `${message ?? ''} ${actual} ≠ ${expected}`);

describe('profile tone curves', () => {
  for (const look of LOOKS) {
    it(`${look.label}: middle grey and the sensor's white land where they should, and it never turns back`, () => {
      const tone = lookTone(look, true, WHITE);
      const f = toneCurve(tone);
      if (look.id === 'plain') {
        assert.equal(tone.on, false);
        return;
      }
      near(f(0.18), look.grey, 1e-9, 'grey');
      near(f(WHITE), 1, 1e-9, 'white');
      assert.equal(f(0), 0);
      let last = 0;
      for (let y = 0.001; y < 8; y *= 1.05) {
        const next = f(y);
        assert.ok(next >= last, `rises at ${y}`);
        last = next;
      }
    });
  }

  it('gives more contrast to the punchier looks', () => {
    const slope = (id) => {
      const f = toneCurve(lookTone(lookById(id), true, WHITE));
      return Math.log2(f(0.18 * 1.1) / f(0.18 / 1.1)) / Math.log2(1.21);
    };
    assert.ok(slope('flat') < slope('portrait'));
    assert.ok(slope('portrait') < slope('standard'));
    assert.ok(slope('standard') < slope('landscape'));
    assert.ok(slope('landscape') < slope('vivid'));
  });

  it('rolls the stop above the screen’s white off instead of clipping it', () => {
    const f = toneCurve(lookTone(lookById('standard'), true, WHITE));
    assert.ok(f(1) < 1, 'what was white on screen is no longer clipped');
    assert.ok(f(1) > 0.7, `${f(1)}`);
  });

  it('keeps a JPEG’s middle grey and adds only half the contrast', () => {
    const look = lookById('vivid');
    const jpeg = lookTone(look, false, 1);
    const f = toneCurve(jpeg);
    near(f(0.18), 0.18, 1e-9);
    near(f(1), 1, 1e-9);
    near(jpeg.p, 1 + (look.contrast - 1) / 2, 1e-12);
    assert.equal(lookTone(lookById('flat'), false, 1).on, false, 'Flat on a JPEG changes nothing');
  });
});

describe('profile colour tables', () => {
  it('fills a table for every look with colour, and none for Plain', () => {
    const { hue, saturation, value } = LOOK_TABLE;
    for (const look of LOOKS) {
      const table = lookTable(look);
      if (look.id === 'plain') {
        assert.equal(table, null);
        continue;
      }
      assert.equal(table.length, hue * saturation * value * 4);
      for (let i = 0; i < table.length; i += 4) {
        assert.ok(Number.isFinite(table[i]) && Math.abs(table[i]) <= 15, `${look.id} turn ${table[i]}`);
        assert.ok(table[i + 1] >= 0.6 && table[i + 1] <= 1.4, `${look.id} saturation ${table[i + 1]}`);
        assert.ok(table[i + 2] >= 0.85 && table[i + 2] <= 1.1, `${look.id} value ${table[i + 2]}`);
      }
    }
  });

  it('turns no hue for greys, so they stay grey', () => {
    for (const look of LOOKS) {
      if (!look.colour) continue;
      for (let h = 0; h < 360; h += 10) assert.equal(Math.abs(look.colour(h, 0, 0.5)[0]), 0, `${look.id} at ${h}°`);
    }
  });

  it('gathers skin toward one hue in Portrait, and leaves skin quieter than sky in Landscape', () => {
    const portrait = lookById('portrait');
    assert.ok(portrait.colour(18, 0.5, 0.6)[0] > 0, 'red skin turns toward orange');
    assert.ok(portrait.colour(40, 0.5, 0.6)[0] < 0, 'yellow skin turns back toward orange');
    const landscape = lookById('landscape');
    assert.ok(landscape.colour(215, 0.6, 0.6)[1] > landscape.colour(28, 0.6, 0.6)[1]);
  });

  it('takes a little colour out on the way to white', () => {
    const standard = lookById('standard');
    assert.ok(standard.colour(215, 0.6, 1)[1] < standard.colour(215, 0.6, 0.6)[1]);
  });
});

describe('choosing a profile', () => {
  it('gives a RAW Virgo Standard and anything else none, unless one is named', () => {
    assert.equal(lookFor({}, true).id, 'standard');
    assert.equal(lookFor({}, false), null);
    assert.equal(lookFor({ CameraProfile: 'Virgo Vivid' }, false).id, 'vivid');
    assert.equal(lookFor({ CameraProfile: 'Virgo Plain' }, true), null, 'Plain draws nothing');
    assert.equal(chosenLook({ CameraProfile: 'Virgo Plain' }, true).id, 'plain', 'but shows as chosen');
    assert.equal(chosenLook({}, false), null);
  });

  it('reads the profile names other apps write', () => {
    assert.equal(lookNamed('Adobe Standard').id, 'standard');
    assert.equal(lookNamed('Adobe Portrait').id, 'portrait');
    assert.equal(lookNamed('Camera Landscape').id, 'landscape');
    assert.equal(lookNamed('Adobe Vivid').id, 'vivid');
    assert.equal(lookNamed('Camera Neutral').id, 'flat');
    assert.equal(lookNamed('Embedded').id, 'plain');
    assert.deepEqual(
      [nearestLook('Vintage 07').look.id, nearestLook('Vintage 07').known],
      ['standard', false],
    );
  });

  it('keeps Amount between none and double', () => {
    assert.equal(lookAmount({}), 1);
    assert.equal(lookAmount({ LookAmount: 0.4 }), 0.4);
    assert.equal(lookAmount({ LookAmount: 7 }), 2);
    assert.equal(lookAmount({ LookAmount: -1 }), 0);
    assert.equal(lookAmount({ LookAmount: 'x' }), 1);
  });

  it('copies only the profile settings for Auto to measure through', () => {
    assert.deepEqual(profileSettings({ CameraProfile: 'Virgo Flat', LookAmount: 0.5, Dehaze: 20 }), { CameraProfile: 'Virgo Flat', LookAmount: 0.5 });
  });

  it('names the change in the history', () => {
    assert.equal(describeCrsChange({}, { CameraProfile: 'Virgo Portrait' }), 'Profile Portrait');
    assert.equal(describeCrsChange({ CameraProfile: 'Virgo Portrait' }, { CameraProfile: 'Virgo Vivid', LookAmount: 1 }), 'Profile Vivid');
    assert.equal(describeCrsChange({ CameraProfile: 'Virgo Portrait' }, { CameraProfile: 'Virgo Portrait', LookAmount: 0.6 }), 'Profile amount 60');
  });
});

describe('edits from before profiles', () => {
  it('is version 2 now', () => {
    assert.equal(RECIPE_VERSION, 2);
  });

  it('keeps an older edit plain, as it was drawn', () => {
    const recipe = normaliseRecipe({ v: 1, exposure: 0.5 });
    assert.equal(recipe.crs.CameraProfile, 'Virgo Plain');
    assert.equal(recipe.v, 2);
    assert.equal(lookFor(recipe.crs, true), null);
  });

  it('keeps one with only a mask plain too', () => {
    const mask = { id: 'm1', name: 'Sky', parts: [{ id: 'a', kind: 'sky', mode: 'add' }], invert: false, amount: 100, off: false, adjust: { exposure: 0.5 } };
    const masked = normaliseRecipe({ v: 1, masks: [mask] });
    assert.equal(masked.masks.length, 1);
    assert.equal(masked.crs.CameraProfile, 'Virgo Plain');
  });

  it('replaces a Lightroom profile name an older edit kept but never drew', () => {
    const recipe = normaliseRecipe({ v: 1, contrast: 10, crs: { LookName: 'Adobe Vivid', LookAmount: 0.5 } });
    assert.deepEqual(recipe.crs, { CameraProfile: 'Virgo Plain' });
  });

  it('gives an empty older edit the new default, and leaves new ones alone', () => {
    const empty = normaliseRecipe({ v: 1 });
    assert.ok(isDefaultRecipe(empty));
    assert.equal(empty.crs.CameraProfile, undefined);
    assert.equal(normaliseRecipe({ v: 2, exposure: 0.5 }).crs.CameraProfile, undefined);
    assert.equal(normaliseRecipe({ v: 2, crs: { CameraProfile: 'Virgo Flat' } }).crs.CameraProfile, 'Virgo Flat');
  });

  it('does not pin preset values, which carry no version', () => {
    assert.equal(normaliseRecipe({ exposure: 0.5 }).crs.CameraProfile, undefined);
  });
});
