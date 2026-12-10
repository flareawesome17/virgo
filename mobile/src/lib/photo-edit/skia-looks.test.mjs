// Run: node --experimental-strip-types --import ../web/src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/skia-looks.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOOKS, LOOK_TABLE, lookById, lookTable, lookTone } from './looks.ts';
import { GAIN_RANGE, TABLE_HEIGHT, TABLE_WIDTH, TURN_RANGE, decodeGain, decodeTurn, phoneLook, tablePicture } from './skia-looks.ts';

const { hue: H, saturation: S, value: V } = LOOK_TABLE;

/** A 2D picture sampled as Skia's linear filter does, in pixels, clamped at the edges. */
function bilinear(picture, width, height, x, y) {
  const fx = Math.min(width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(height - 1, Math.max(0, y - 0.5));
  const x0 = Math.min(width - 2, Math.floor(fx));
  const y0 = Math.min(height - 2, Math.floor(fy));
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (xi, yi, c) => picture[(yi * width + xi) * 4 + c] / 255;
  return [0, 1, 2].map(
    (c) => (at(x0, y0, c) * (1 - tx) + at(x0 + 1, y0, c) * tx) * (1 - ty) + (at(x0, y0 + 1, c) * (1 - tx) + at(x0 + 1, y0 + 1, c) * tx) * ty,
  );
}

/** As skia-shader.ts reads the table: two blocks, filtered across hue and saturation, mixed by value. */
function phoneEntry(picture, hue, sat, val) {
  const x = (hue / 360) * H + 0.5;
  const s = Math.min(1, Math.max(0, sat)) * (S - 1) + 0.5;
  const vv = Math.min(1, Math.max(0, val)) * (V - 1);
  const v0 = Math.min(Math.floor(vv), V - 2);
  const a = bilinear(picture, TABLE_WIDTH, TABLE_HEIGHT, x, v0 * S + s);
  const b = bilinear(picture, TABLE_WIDTH, TABLE_HEIGHT, x, (v0 + 1) * S + s);
  const raw = a.map((v, i) => (v + (b[i] - v) * (vv - v0)) * 255);
  return [decodeTurn(raw[0]), decodeGain(raw[1]), decodeGain(raw[2])];
}

/** As the computer's engine reads its 3D table: hue repeating, saturation and value clamped. */
function computerEntry(table, hue, sat, val) {
  const hx = ((hue / 360) * H) % H;
  const h0 = Math.floor(hx);
  const th = hx - h0;
  const sy = Math.min(1, Math.max(0, sat)) * (S - 1);
  const s0 = Math.min(S - 2, Math.floor(sy));
  const ts = sy - s0;
  const vz = Math.min(1, Math.max(0, val)) * (V - 1);
  const v0 = Math.min(V - 2, Math.floor(vz));
  const tv = vz - v0;
  const at = (h, s, v, c) => table[((v * S + s) * H + (h % H)) * 4 + c];
  return [0, 1, 2].map((c) => {
    const plane = (v) =>
      (at(h0, s0, v, c) * (1 - th) + at(h0 + 1, s0, v, c) * th) * (1 - ts) + (at(h0, s0 + 1, v, c) * (1 - th) + at(h0 + 1, s0 + 1, v, c) * th) * ts;
    return plane(v0) * (1 - tv) + plane(v0 + 1) * tv;
  });
}

describe('the phone’s profile table', () => {
  it('holds every look Virgo has without clamping', () => {
    for (const look of LOOKS) {
      const table = lookTable(look);
      if (!table) continue;
      for (let i = 0; i < table.length; i += 4) {
        assert.ok(Math.abs(table[i]) <= TURN_RANGE, `${look.id} turns ${table[i]}°`);
        assert.ok(Math.abs(table[i + 1] - 1) <= GAIN_RANGE, `${look.id} saturation ${table[i + 1]}`);
        assert.ok(Math.abs(table[i + 2] - 1) <= GAIN_RANGE, `${look.id} value ${table[i + 2]}`);
      }
    }
  });

  it('keeps “no change” exactly', () => {
    assert.equal(decodeTurn(128), 0);
    assert.equal(decodeGain(128), 1);
    const flat = tablePicture(lookTable(lookById('flat')));
    for (let i = 0; i < flat.length; i += 4) assert.equal(flat[i], 128, 'Flat turns no hue');
  });

  it('is read on the phone as the computer reads its 3D table, hue wrapping round', () => {
    for (const look of LOOKS) {
      const table = lookTable(look);
      if (!table) continue;
      const picture = tablePicture(table);
      let worst = [0, 0, 0];
      for (let hue = 0; hue < 360; hue += 3.7) {
        for (let sat = 0; sat <= 1; sat += 0.09) {
          for (let val = 0.02; val <= 1; val += 0.11) {
            const phone = phoneEntry(picture, hue, sat, val);
            const computer = computerEntry(table, hue, sat, val);
            worst = worst.map((w, i) => Math.max(w, Math.abs(phone[i] - computer[i])));
          }
        }
      }
      // Half a step of the 8-bit picture.
      assert.ok(worst[0] <= TURN_RANGE / 127 / 2 + 1e-9, `${look.id} turn off by ${worst[0]}°`);
      assert.ok(worst[1] <= GAIN_RANGE / 127 / 2 + 1e-9, `${look.id} saturation off by ${worst[1]}`);
      assert.ok(worst[2] <= GAIN_RANGE / 127 / 2 + 1e-9, `${look.id} value off by ${worst[2]}`);
    }
  });
});

describe('the profile a recipe draws on the phone', () => {
  it('is none for a JPEG with no profile named, Plain, Camera Matching or Amount 0', () => {
    for (const crs of [{}, { CameraProfile: 'Virgo Plain' }, { CameraProfile: 'Virgo Camera Matching' }, { CameraProfile: 'Virgo Vivid', LookAmount: 0 }]) {
      const drawn = phoneLook(crs);
      assert.equal(drawn.id, null, JSON.stringify(crs));
      assert.deepEqual(drawn.look, [0, 0]);
      assert.equal(drawn.tone[0], 0);
    }
  });

  it('is the chosen look, gently as on a JPEG, at its Amount', () => {
    const drawn = phoneLook({ CameraProfile: 'Virgo Landscape', LookAmount: 0.6 });
    const tone = lookTone(lookById('landscape'), false, 1);
    assert.equal(drawn.id, 'landscape');
    assert.deepEqual(drawn.tone, [tone.on ? 1 : 0, tone.p, tone.g, tone.w]);
    assert.deepEqual(drawn.look, [0.6, 1]);
    assert.equal(drawn.table.length, TABLE_WIDTH * TABLE_HEIGHT * 4);
    // The same picture each time: a drag asks on every frame.
    assert.equal(phoneLook({ CameraProfile: 'Virgo Landscape' }).table, drawn.table);
  });

  it('draws a name it doesn’t know as the nearest look, as the computer does', () => {
    assert.equal(phoneLook({ CameraProfile: 'Camera Portrait' }).id, 'portrait');
    assert.equal(phoneLook({ CameraProfile: 'Teal Orange Test' }).id, 'standard');
  });
});
