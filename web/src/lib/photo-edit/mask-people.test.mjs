// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/mask-people.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bestMask, softmaxPlanes, toTensorSigned } from './detect-math.ts';
import { PEOPLE_CLASSES } from './detect-models.ts';
import {
  PERSON_AREAS,
  describeAreas,
  describeMaskChange,
  isSingle,
  matteKeys,
  modelFor,
  modelOfMatte,
  normaliseMasks,
  objectKey,
} from './masks.ts';
import { mattesFor } from './masks-raster.ts';

const mask = (parts, extra = {}) => ({ id: 'm1', name: 'People', parts, invert: false, amount: 100, off: false, adjust: {}, ...extra });

describe('a people part', () => {
  it('keeps the areas it knows, once each and in order; all or none is whole people', () => {
    const [m] = normaliseMasks([
      mask([
        { id: 'a', kind: 'people', mode: 'add', areas: ['clothes', 'hair', 'eyes', 'hair'] },
        { id: 'b', kind: 'people', mode: 'subtract', areas: [...PERSON_AREAS] },
      ]),
    ]);
    assert.deepEqual(m.parts[0], { id: 'a', kind: 'people', mode: 'add', areas: ['hair', 'clothes'] });
    // One people part a mask: the second is dropped as a second subject would be.
    assert.equal(m.parts.length, 1);
    const [whole] = normaliseMasks([mask([{ id: 'a', kind: 'people', mode: 'add', areas: [] }])]);
    assert.deepEqual(whole.parts[0], { id: 'a', kind: 'people', mode: 'add' });
  });

  it('is drawn from one matte per area, or "person" for everyone', () => {
    assert.deepEqual(matteKeys({ id: 'a', kind: 'people', mode: 'add' }), ['person']);
    assert.deepEqual(matteKeys({ id: 'a', kind: 'people', mode: 'add', areas: ['hair', 'face-skin'] }), ['hair', 'face-skin']);
    assert.equal(modelFor('people'), 'people');
    for (const key of ['person', ...PERSON_AREAS]) assert.equal(modelOfMatte(key), 'people');
  });

  it('says its areas in words', () => {
    assert.equal(describeAreas(undefined), 'Whole people');
    assert.equal(describeAreas(['hair']), 'Hair');
    assert.equal(describeAreas(['hair', 'face-skin', 'clothes']), 'Hair, face skin and clothes');
    const before = [mask([{ id: 'a', kind: 'people', mode: 'add' }])];
    const after = [mask([{ id: 'a', kind: 'people', mode: 'add', areas: ['face-skin', 'body-skin'] }])];
    assert.equal(describeMaskChange(before, after), 'People: face skin and body skin');
  });

  it('names its areas as the model does, background first', () => {
    assert.equal(PEOPLE_CLASSES[0], 'background');
    for (const area of PERSON_AREAS) assert.ok(PEOPLE_CLASSES.includes(area), area);
  });
});

describe('an object part', () => {
  it('keeps its box inside the photo with its corners in order, and drops one too small', () => {
    const [m] = normaliseMasks([
      mask([
        { id: 'a', kind: 'object', mode: 'add', box: [0.8, 0.9, 0.2, -0.5] },
        { id: 'b', kind: 'object', mode: 'subtract', box: [0.1, 0.1, 0.105, 0.5] },
        { id: 'c', kind: 'object', mode: 'add', box: 'nope' },
        { id: 'd', kind: 'object', mode: 'add', box: [0.1, 0.2, 0.3, 0.40000001] },
      ]),
    ]);
    assert.deepEqual(m.parts, [
      { id: 'a', kind: 'object', mode: 'add', box: [0.2, 0, 0.8, 0.9] },
      { id: 'd', kind: 'object', mode: 'add', box: [0.1, 0.2, 0.3, 0.4] },
    ]);
    assert.equal(isSingle('object'), false);
    assert.equal(isSingle('people'), true);
  });

  it('has a short name of its box, the same everywhere, and different for another box', () => {
    const key = objectKey([0.2, 0, 0.8, 0.9]);
    assert.match(key, /^object-[0-9a-f]{8}$/);
    assert.equal(key, objectKey([0.2, 0, 0.8, 0.9]));
    assert.notEqual(key, objectKey([0.2, 0, 0.8, 0.8999]));
    assert.ok(key.length <= 16);
    assert.equal(modelOfMatte(key), 'object');
    assert.deepEqual(matteKeys({ id: 'a', kind: 'object', mode: 'add', box: [0.2, 0, 0.8, 0.9] }), [key]);
  });

  it('asks the finder for each box once, with the box', () => {
    const box = [0.1, 0.1, 0.5, 0.5];
    const masks = normaliseMasks([
      mask([{ id: 'a', kind: 'object', mode: 'add', box }, { id: 'b', kind: 'people', mode: 'subtract', areas: ['hair'] }]),
      { ...mask([{ id: 'c', kind: 'object', mode: 'add', box }]), id: 'm2' },
    ]);
    assert.deepEqual(mattesFor(masks), [{ key: objectKey(box), box }, { key: 'hair' }]);
  });
});

describe('the people and object finders’ arithmetic', () => {
  it('reads pixels as MediaPipe does: interleaved, from -1 to 1', () => {
    assert.deepEqual([...toTensorSigned([255, 0, 127.5, 255], 1, 1)], [1, -1, 0]);
  });

  it('turns logits into one 0–1 plane a class, adding to one', () => {
    const planes = softmaxPlanes(new Float32Array([0, 0, 10, -10, 1000, 1000]), 3, 2);
    assert.equal(planes.length, 2);
    assert.ok(Math.abs(planes[0][0] - 0.5) < 1e-6);
    assert.ok(planes[0][1] > 0.999 && planes[1][1] < 0.001);
    // Huge logits don't overflow.
    assert.ok(Math.abs(planes[0][2] - 0.5) < 1e-6);
  });

  it('takes the answer SAM is surest of', () => {
    assert.equal(bestMask([0.2, 0.9, 0.5]), 1);
    assert.equal(bestMask([0.7]), 0);
  });
});
