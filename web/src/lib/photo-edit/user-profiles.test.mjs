// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/user-profiles.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIT_TONE, deltaE2000, toLab, toneAt } from './camera-match.ts';
import {
  PROPHOTO_TO_SRGB,
  SRGB_TO_PROPHOTO,
  USER_LUT,
  applyCube,
  bakeProfile,
  dcpRender,
  madeFor,
  profileName,
  parseCube,
  parseDcp,
  readProfile,
  sampleLut,
  splineOf,
} from './user-profiles.ts';

const near = (actual, expected, within, message) =>
  assert.ok(Math.abs(actual - expected) <= within, `${message ?? ''} ${actual} ≠ ${expected}`);
const enc = (s) => new TextEncoder().encode(s);

/** A .cube of `size` entries from a function of sRGB-encoded colour. */
function cubeText(size, f, head = '') {
  const lines = [head, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) lines.push(f([r, g, b].map((i) => i / (size - 1))).map((v) => v.toFixed(6)).join(' '));
  return lines.join('\n');
}

/** A minimal DCP: little- or big-endian, with the tags given (tag → [type, values]). */
function dcp(tags, little = true) {
  const entries = Object.entries(tags).map(([tag, [type, values]]) => ({ tag: Number(tag), type, values }));
  entries.sort((a, b) => a.tag - b.tag);
  const size = { 2: 1, 3: 2, 4: 4, 10: 8, 11: 4 };
  let dataAt = 8 + 2 + entries.length * 12 + 4;
  const chunks = [];
  const buf = new ArrayBuffer(dataAt + entries.reduce((a, e) => a + size[e.type] * e.values.length + 8, 0));
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  bytes[0] = bytes[1] = little ? 0x49 : 0x4d;
  view.setUint16(2, 0x4352, little);
  view.setUint32(4, 8, little);
  view.setUint16(8, entries.length, little);
  const write = (at, type, values) => {
    values.forEach((v, i) => {
      if (type === 2) bytes[at + i] = v;
      else if (type === 3) view.setUint16(at + i * 2, v, little);
      else if (type === 4) view.setUint32(at + i * 4, v, little);
      else if (type === 11) view.setFloat32(at + i * 4, v, little);
      else if (type === 10) {
        view.setInt32(at + i * 8, Math.round(v * 1000), little);
        view.setInt32(at + i * 8 + 4, 1000, little);
      }
    });
  };
  entries.forEach((e, i) => {
    const at = 10 + i * 12;
    view.setUint16(at, e.tag, little);
    view.setUint16(at + 2, e.type, little);
    view.setUint32(at + 4, e.values.length, little);
    const bytesNeeded = size[e.type] * e.values.length;
    if (bytesNeeded <= 4) write(at + 8, e.type, e.values);
    else {
      view.setUint32(at + 8, dataAt, little);
      write(dataAt, e.type, e.values);
      dataAt += bytesNeeded + (bytesNeeded % 2);
    }
  });
  void chunks;
  return bytes.subarray(0, dataAt);
}

const ascii = (s) => [...enc(s), 0];
/** A hue/saturation map: the same entry everywhere. */
const flatMap = (h, s, v, entry) => Array.from({ length: h * s * v }, () => entry).flat();

describe('.cube files', () => {
  it('reads a 3D table, its title and its domain, and draws it', () => {
    const text = cubeText(5, ([r, g, b]) => [1 - r, g, b * b], 'TITLE "Test Look"\n# a comment\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1');
    const cube = parseCube(text);
    assert.equal(cube.title, 'Test Look');
    assert.equal(cube.three.size, 5);
    const out = applyCube(cube, [0.25, 0.5, 0.5]);
    near(out[0], 0.75, 1e-6);
    near(out[1], 0.5, 1e-6);
    near(out[2], 0.25, 1e-6);
  });

  it('applies a 1D shaper before the 3D table, each with its own input range', () => {
    const lines = ['LUT_1D_SIZE 2', 'LUT_3D_SIZE 2', 'LUT_1D_INPUT_RANGE 0 2', 'LUT_3D_INPUT_RANGE 0 1', '0 0 0', '1 1 1'];
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${r} ${g} ${b}`);
    const cube = parseCube(lines.join('\r\n'));
    const out = applyCube(cube, [1, 0.5, 2]);
    near(out[0], 0.5, 1e-6);
    near(out[1], 0.25, 1e-6);
    near(out[2], 1, 1e-6);
  });

  it('says what is wrong with a broken file', () => {
    assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n'), /should have 8 entries but has 1/);
    assert.throws(() => parseCube('TITLE "x"\n'), /no table/);
    assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0\n'), /isn’t three numbers/);
    assert.throws(() => parseCube('LUT_3D_SIZE 1\n0 0 0\n'), /3D size/);
    assert.throws(() => readProfile('look.png', enc('x')), /reads .cube and .dcp/);
  });

  it('bakes to a table that gives the cube back through the editor’s encoding', () => {
    const swap = cubeText(17, ([r, g, b]) => [g, b, r ** 1.3]);
    const baked = bakeProfile('Swap', 'swap.cube', enc(swap));
    assert.equal(baked.kind, 'cube');
    assert.equal(baked.tone, null);
    assert.equal(baked.lut.length, USER_LUT ** 3 * 4);
    const toP = (lin) => lin.map((v) => v ** (1 / 2.2));
    const srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    for (const c of [[0.2, 0.5, 0.05], [0.8, 0.1, 0.4], [0.03, 0.03, 0.6]]) {
      const want = applyCube(parseCube(swap), c.map(srgb)).map(lin);
      const got = sampleLut(baked.lut, toP(c)).map((v) => v ** 2.2);
      assert.ok(deltaE2000(toLab(...want), toLab(...got)) < 1, `${c} → ${got} ≠ ${want}`);
    }
  });
});

describe('.dcp files', () => {
  const tone = [0, 0, 0.25, 0.4, 0.5, 0.65, 1, 1];
  const file = (little = true, extra = {}) =>
    dcp(
      {
        50708: [2, ascii('Sony ILCE-7M3')],
        50936: [2, ascii('My Chart Profile')],
        50778: [3, [17]],
        50779: [3, [21]],
        50937: [4, [6, 2, 1]],
        // Map 1 (tungsten) turns hues a lot; map 2 (D65) by 10° and adds saturation.
        50938: [11, flatMap(6, 2, 1, [40, 1, 1])],
        50939: [11, flatMap(6, 2, 1, [10, 1.2, 1])],
        50940: [11, tone],
        51109: [10, [0.5]],
        ...extra,
      },
      little,
    );

  it('reads its name, camera, the daylight map and its tone curve, either byte order', () => {
    for (const little of [true, false]) {
      const p = parseDcp(file(little));
      assert.equal(p.name, 'My Chart Profile');
      assert.equal(p.camera, 'Sony ILCE-7M3');
      assert.deepEqual(p.hueSat.dims, [6, 2, 1]);
      near(p.hueSat.data[0], 10, 1e-6, 'the D65 map, not the tungsten one');
      near(p.hueSat.data[1], 1.2, 1e-6);
      p.toneCurve.forEach((v, i) => near(v, tone[i], 1e-6));
      near(p.exposureOffset, 0.5, 1e-6);
    }
  });

  it('refuses what it can’t draw', () => {
    assert.throws(() => parseDcp(enc('not a profile at all')), /isn’t a .dcp/);
    assert.throws(() => parseDcp(dcp({ 50708: [2, ascii('Cam')] })), /only colour matrices/);
    assert.throws(() => parseDcp(dcp({ 50937: [4, [6, 2, 1]], 50938: [11, [1, 2, 3]] })), /isn’t the size it says/);
  });

  it('renders as the DNG SDK does: hue turned, saturation scaled, tone curve on RGB keeping hue', () => {
    const p = parseDcp(file(true, { 51109: [10, [0]], 50940: [11, [0, 0, 1, 1]] }));
    const render = dcpRender(p);
    // Grey stays grey, scaled from the lifted RAW (white at 2) to the profile's (white at 1).
    const grey = render([0.4, 0.4, 0.4]);
    near(grey[0], 0.2, 1e-4);
    near(grey[2], 0.2, 1e-4);
    // A colour's hue turns by 10° in ProPhoto.
    const pro = (rgb) => SRGB_TO_PROPHOTO.map((row) => row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]);
    const hue = ([r, g, b]) => {
      const mx = Math.max(r, g, b);
      const d = mx - Math.min(r, g, b);
      const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return h * 60;
    };
    const input = [0.5, 0.3, 0.2];
    near(hue(pro(render(input))), hue(pro(input.map((v) => v / 2))) + 10, 0.01);
    void PROPHOTO_TO_SRGB;
  });

  it('the tone curve is a smooth curve through its points that never falls', () => {
    const f = splineOf(tone);
    for (let i = 0; i < tone.length; i += 2) near(f(tone[i]), tone[i + 1], 1e-9);
    let last = -1;
    for (let x = 0; x <= 1; x += 0.01) {
      assert.ok(f(x) >= last - 1e-12);
      last = f(x);
    }
  });

  it('bakes so the engine’s tone, then its table, give the profile’s own rendering', () => {
    const bytes = file();
    const baked = bakeProfile('My Chart Profile', 'chart.dcp', bytes);
    assert.equal(baked.kind, 'dcp');
    assert.equal(baked.camera, 'Sony ILCE-7M3');
    assert.equal(baked.tone.table.length, FIT_TONE.knots);
    const render = dcpRender(parseDcp(bytes));
    let worst = 0;
    for (const c of [[0.36, 0.36, 0.36], [0.6, 0.3, 0.15], [0.1, 0.4, 0.2], [0.05, 0.08, 0.5], [1.2, 0.9, 0.7], [0.02, 0.015, 0.01]]) {
      // As engine.ts draws it: the tone on luminance, keeping the colour's ratios, then the table.
      const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const k = 2 ** (toneAt(baked.tone.table, baked.tone.ends, Math.log2(y)) - Math.log2(y));
      const toned = c.map((v) => Math.min(1, v * k) ** (1 / 2.2));
      const got = sampleLut(baked.lut, toned).map((v) => v ** 2.2);
      const want = render(c).map((v) => Math.min(1, v));
      worst = Math.max(worst, deltaE2000(toLab(...want), toLab(...got)));
    }
    assert.ok(worst < 1.5, `worst ΔE ${worst}`);
  });
});

describe('the name a profile is kept by', () => {
  it('is its own title, else the file’s name, and never one of Virgo’s', () => {
    assert.equal(profileName({ kind: 'cube', title: 'Teal  Night', camera: null }, 'x.cube'), 'Teal Night');
    assert.equal(profileName({ kind: 'cube', title: null, camera: null }, String.raw`C:\LUTs\Kodak 2383.cube`), 'Kodak 2383');
    assert.equal(profileName({ kind: 'dcp', title: 'Virgo Standard', camera: null }, 'a.dcp'), 'Virgo Standard (mine)');
    assert.equal(profileName({ kind: 'dcp', title: 'virgo vivid', camera: null }, 'a.dcp'), 'virgo vivid (mine)');
    assert.equal(profileName({ kind: 'cube', title: '   ', camera: null }, '.cube'), 'My profile');
    assert.equal(profileName({ kind: 'cube', title: 'x'.repeat(200), camera: null }, 'a.cube').length, 80);
  });
});

describe('which camera a profile is for', () => {
  it('matches the decoder’s make and model however they are written', () => {
    assert.ok(madeFor('Sony ILCE-7M3', 'Sony', 'ILCE-7M3'));
    assert.ok(madeFor('Canon EOS 5D Mark IV', 'Canon', 'EOS 5D Mark IV'));
    assert.ok(madeFor('Nikon D850', 'NIKON CORPORATION', 'NIKON D850'));
    assert.ok(madeFor('Fujifilm X-T3', 'Fujifilm', 'X-T3'));
    assert.ok(!madeFor('Sony ILCE-7M3', 'Sony', 'ILCE-7M4'));
    assert.ok(!madeFor('Nikon D850', 'Nikon', 'D750'));
    // A profile that names no camera is for any.
    assert.ok(madeFor(null, 'Sony', 'ILCE-7M3'));
  });
});
