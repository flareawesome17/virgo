// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/detect.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { boxMean, finishMatte, guidedFilter, hex, matteSize, resize, toProbability, toTensor } from './detect-math.ts';
import { MODELS, PAGE_FILES, RUNTIME, modelBytes, modelFiles, modelsBase } from './detect-models.ts';
import { coverage, describeMaskChange, isDrawn, maskName, maskUniforms, normaliseMasks } from './masks.ts';
import { mattesFor } from './masks-raster.ts';
import { applyPreset, APPLY_DEFAULTS, describeSettings, readPresetSettings, settingsFrom } from './presets.ts';
import { freshRecipe } from './recipe.ts';

describe('found parts in the mask model', () => {
  const mask = (parts, extra = {}) => ({ id: 'm1', name: 'Subject', parts, invert: false, amount: 100, off: false, adjust: {}, ...extra });

  it('keeps subject, sky and background parts, and only which one', () => {
    const [m] = normaliseMasks([mask([{ id: 'p1', kind: 'subject', mode: 'add', pixels: 'nope' }, { id: 'p2', kind: 'sky', mode: 'subtract' }, { id: 'p3', kind: 'background', mode: 'intersect' }])]);
    assert.deepEqual(m.parts, [
      { id: 'p1', kind: 'subject', mode: 'add' },
      { id: 'p2', kind: 'sky', mode: 'subtract' },
      // Only ranges narrow; a background asked to narrow adds instead.
      { id: 'p3', kind: 'background', mode: 'add' },
    ]);
  });

  it('keeps one of each found part a mask', () => {
    const [m] = normaliseMasks([mask([{ id: 'a', kind: 'sky', mode: 'add' }, { id: 'b', kind: 'sky', mode: 'subtract' }, { id: 'c', kind: 'subject', mode: 'add' }])]);
    assert.deepEqual(m.parts.map((p) => p.id), ['a', 'c']);
  });

  it('draws found parts into the layer, as the shader expects', () => {
    assert.equal(isDrawn({ id: 'a', kind: 'subject', mode: 'add' }), true);
    assert.equal(isDrawn({ id: 'a', kind: 'colour', mode: 'add', samples: [[0, 0, 0]], refine: 50 }), false);
    const u = maskUniforms(normaliseMasks([mask([{ id: 'a', kind: 'sky', mode: 'add' }, { id: 'b', kind: 'subject', mode: 'subtract' }])]));
    assert.deepEqual([...u.detail.slice(2, 4)], [1, 1]);
    assert.equal(u.info[2], 1);
  });

  it('covers what the matte covers, less what a found part takes away', () => {
    const m = mask([{ id: 'a', kind: 'sky', mode: 'add' }, { id: 'b', kind: 'subject', mode: 'subtract' }]);
    assert.equal(coverage(m, { adds: 0.8, subtracts: 0.5 }), 0.4);
    assert.equal(coverage({ ...m, invert: true }, { adds: 1, subtracts: 0 }), 0);
  });

  it('names masks and history after the part', () => {
    assert.equal(maskName([], 'sky'), 'Sky');
    assert.equal(maskName([mask([{ id: 'a', kind: 'sky', mode: 'add' }], { name: 'Sky' })], 'sky'), 'Sky 2');
    const before = [mask([{ id: 'a', kind: 'subject', mode: 'add' }])];
    const after = [mask([{ id: 'a', kind: 'subject', mode: 'add' }, { id: 'b', kind: 'sky', mode: 'subtract' }])];
    assert.equal(describeMaskChange(before, after), 'Subject: take away sky');
  });

  it('knows which models a photo’s masks need', () => {
    const masks = normaliseMasks([
      mask([{ id: 'a', kind: 'background', mode: 'add' }]),
      { ...mask([{ id: 'b', kind: 'subject', mode: 'add' }]), id: 'm2' },
      { ...mask([{ id: 'c', kind: 'linear', mode: 'add', x0: 0, y0: 0, x1: 0, y1: 1 }]), id: 'm3' },
    ]);
    assert.deepEqual(mattesFor(masks), [{ key: 'subject' }]);
    assert.deepEqual(mattesFor([...masks, { ...mask([{ id: 'd', kind: 'sky', mode: 'add' }]), id: 'm4' }]).map((m) => m.key).sort(), ['sky', 'subject']);
  });

  it('carries found parts in a preset, to be found again on each photo', () => {
    const source = { ...freshRecipe(), masks: normaliseMasks([mask([{ id: 'a', kind: 'sky', mode: 'add' }], { adjust: { exposure: -1 } })]) };
    // Through JSON, as a saved preset comes back from the server.
    const settings = readPresetSettings(JSON.parse(JSON.stringify(settingsFrom(source, ['masks']))));
    const applied = applyPreset(freshRecipe(), settings, { ...APPLY_DEFAULTS, amount: 1 });
    assert.equal(applied.masks[0].parts[0].kind, 'sky');
    assert.match(JSON.stringify(describeSettings(settings)), /1 mask/);
  });
});

describe('the finders’ arithmetic', () => {
  it('reads pixels as ImageNet-normalised planes', () => {
    const t = toTensor([255, 0, 0, 255, 0, 255, 0, 255], 2, 1);
    assert.equal(t.length, 6);
    assert.ok(Math.abs(t[0] - (1 - 0.485) / 0.229) < 1e-5);
    assert.ok(Math.abs(t[2] - (0 - 0.456) / 0.224) < 1e-5);
    assert.ok(Math.abs(t[3] - (1 - 0.456) / 0.224) < 1e-5);
  });

  it('squashes logits, and leaves answers already 0–1', () => {
    assert.deepEqual([...toProbability(new Float32Array([0, 0.5, 1]))], [0, 0.5, 1]);
    const squashed = toProbability(new Float32Array([-4, 0, 4]));
    assert.ok(squashed[0] < 0.02 && Math.abs(squashed[1] - 0.5) < 1e-6 && squashed[2] > 0.98);
  });

  it('scales a plane without shifting it', () => {
    const up = resize(new Float32Array([0, 1]), 2, 1, 4, 1);
    assert.deepEqual([...up].map((v) => Number(v.toFixed(2))), [0, 0.25, 0.75, 1]);
    const flat = resize(new Float32Array(9).fill(0.3), 3, 3, 7, 5);
    assert.ok(flat.every((v) => Math.abs(v - 0.3) < 1e-6));
  });

  it('averages squares, cut short at the edges', () => {
    const mean = boxMean(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 3, 3, 1);
    assert.equal(mean[4], 5);
    assert.equal(mean[0], 3);
  });

  it('fits a rough matte to the photo’s own edge', () => {
    // A hard edge between dark and bright at x = 10, and a matte that blurs across it.
    const width = 20;
    const height = 6;
    const guide = new Float32Array(width * height);
    const rough = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        guide[y * width + x] = x < 10 ? 0.1 : 0.9;
        rough[y * width + x] = Math.min(1, Math.max(0, (x - 6) / 8));
      }
    }
    const fitted = guidedFilter(guide, rough, width, height, 3, 1e-4);
    const row = (a) => [...a.slice(2 * width, 3 * width)];
    // Either side of the edge it is flatter than it was, and the step sits at the edge.
    assert.ok(row(fitted)[8] < row(rough)[8]);
    assert.ok(row(fitted)[11] > row(rough)[11]);
    assert.ok(row(fitted)[10] - row(fitted)[9] > 0.4);
  });

  it('makes a matte the photo’s shape, longer side 1024', () => {
    assert.deepEqual(matteSize(6000, 4000, 1024), { width: 1024, height: 683 });
    assert.deepEqual(matteSize(3000, 4500, 1024), { width: 683, height: 1024 });
    const matte = finishMatte(new Float32Array(16).fill(1), 4, { width: 8, height: 4 });
    assert.equal(matte.length, 32);
    assert.ok(matte.every((v) => v === 255));
  });

  it('hashes downloads as SHA-256 does', () => {
    const bytes = new TextEncoder().encode('virgo');
    assert.equal(hex(bytes.buffer), Buffer.from(bytes).toString('hex'));
    assert.equal(hex(createHash('sha256').update('virgo').digest().buffer.slice(0, 32)).length, 64);
  });
});

describe('the models list', () => {
  it('names every file once, with a hash and a size', () => {
    const files = modelFiles().map((m) => m.file);
    assert.equal(new Set(files).size, files.length);
    assert.equal(files.length, Object.keys(MODELS).length + 1);
    for (const spec of modelFiles()) {
      assert.match(spec.sha256, /^[0-9a-f]{64}$/);
      assert.ok(spec.bytes > 1_000_000);
      assert.match(spec.file, /-v\d+\.onnx$/);
    }
    assert.match(RUNTIME.version, /^\d+\.\d+\.\d+$/);
  });

  it('counts both of the object finder’s files, and serves all but the subject’s from the desktop app', () => {
    assert.equal(modelBytes('object'), MODELS.object.bytes + MODELS.object.decoder.bytes);
    assert.equal(modelBytes('people'), MODELS.people.bytes);
    for (const name of [MODELS.sky.file, MODELS.people.file, MODELS.object.file, MODELS.object.decoder.file]) assert.ok(PAGE_FILES[name], name);
    assert.equal(PAGE_FILES[MODELS.subject.file], undefined);
  });

  it('serves from the CDN unless told otherwise', () => {
    const before = process.env.NEXT_PUBLIC_EDITOR_MODELS_URL;
    delete process.env.NEXT_PUBLIC_EDITOR_MODELS_URL;
    assert.equal(modelsBase(), 'https://cdn.virgo.ph/editor-models');
    process.env.NEXT_PUBLIC_EDITOR_MODELS_URL = 'http://localhost:3000/editor-models/';
    assert.equal(modelsBase(), 'http://localhost:3000/editor-models');
    if (before === undefined) delete process.env.NEXT_PUBLIC_EDITOR_MODELS_URL;
    else process.env.NEXT_PUBLIC_EDITOR_MODELS_URL = before;
  });
});
