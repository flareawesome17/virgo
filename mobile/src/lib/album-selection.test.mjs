// Run: node --experimental-strip-types --test src/lib/album-selection.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fetchedShare,
  inBatches,
  moveOne,
  newKeys,
  sameOrder,
  selectAllCount,
  stillToFetch,
} from './album-selection.ts';

describe('selectAllCount', () => {
  it('counts the files not loaded yet as chosen while the rest come in', () => {
    assert.equal(selectAllCount({ selected: 300, loaded: 300, total: 2000, complete: false }), 2000);
  });

  it('keeps a file unticked during the fetch out of the count', () => {
    assert.equal(selectAllCount({ selected: 299, loaded: 300, total: 2000, complete: false }), 1999);
  });

  it('is what is ticked once the list is complete', () => {
    assert.equal(selectAllCount({ selected: 1998, loaded: 2000, total: 2000, complete: true }), 1998);
  });

  it('never adds a negative remainder when more loaded than the total said', () => {
    assert.equal(selectAllCount({ selected: 12, loaded: 12, total: 10, complete: false }), 12);
  });
});

describe('stillToFetch and fetchedShare', () => {
  it('says how many are left and how far along it is', () => {
    assert.equal(stillToFetch(2000, 300), 1700);
    assert.equal(stillToFetch(10, 12), 0);
    assert.equal(fetchedShare(2000, 500), 0.25);
    assert.equal(fetchedShare(0, 0), 1);
    assert.equal(fetchedShare(10, 20), 1);
  });
});

describe('newKeys', () => {
  it('returns only keys not seen before, in order', () => {
    assert.deepEqual(newKeys(['a', 'b', 'c', 'd'], new Set(['b', 'd'])), ['a', 'c']);
  });
});

describe('inBatches', () => {
  it('cuts a list into runs no longer than the size', () => {
    assert.deepEqual(inBatches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(inBatches([], 500), []);
    assert.equal(inBatches(Array.from({ length: 1201 }, (_, i) => i), 500).length, 3);
  });

  it('refuses a size of zero', () => {
    assert.throws(() => inBatches([1], 0));
  });
});

describe('moveOne', () => {
  const ids = ['getting-ready', 'ceremony', 'dance', 'portraits'];

  it('moves an item up or down one place', () => {
    assert.deepEqual(moveOne(ids, 2, -1), ['getting-ready', 'dance', 'ceremony', 'portraits']);
    assert.deepEqual(moveOne(ids, 0, 1), ['ceremony', 'getting-ready', 'dance', 'portraits']);
  });

  it('leaves the list alone at either end', () => {
    assert.equal(moveOne(ids, 0, -1), ids);
    assert.equal(moveOne(ids, 3, 1), ids);
    assert.equal(moveOne(ids, 9, 1), ids);
  });

  it('does not change the list it was given', () => {
    const before = [...ids];
    moveOne(ids, 1, 1);
    assert.deepEqual(ids, before);
  });
});

describe('sameOrder', () => {
  it('compares order, not just membership', () => {
    assert.equal(sameOrder(['a', 'b'], ['a', 'b']), true);
    assert.equal(sameOrder(['a', 'b'], ['b', 'a']), false);
    assert.equal(sameOrder(['a'], ['a', 'b']), false);
  });
});
