import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sizeText } from './size-text.ts';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

test('a plan reads as it is sold', () => {
  assert.equal(sizeText(15 * GB), '15 GB');
  assert.equal(sizeText(500 * GB), '500 GB');
  assert.equal(sizeText(1024 * GB), '1 TB');
  assert.equal(sizeText(1536 * GB), '1.5 TB');
  assert.equal(sizeText(1500 * GB), '1.5 TB');
});

test('one decimal while it matters', () => {
  assert.equal(sizeText(9.4 * GB), '9.4 GB');
  assert.equal(sizeText(1.24 * MB), '1.2 MB');
  assert.equal(sizeText(12.4 * MB), '12 MB');
  assert.equal(sizeText(860 * MB), '860 MB');
});

test('a unit is never full', () => {
  assert.equal(sizeText(1024 * GB - 1), '1 TB');
  assert.equal(sizeText(GB - 1), '1 GB');
  assert.equal(sizeText(MB - 1), '1 MB');
});

test('nothing, and very little', () => {
  assert.equal(sizeText(0), '0 MB');
  assert.equal(sizeText(-1), '0 MB');
  assert.equal(sizeText(Number.NaN), '0 MB');
  assert.equal(sizeText(1), '1 KB');
  assert.equal(sizeText(300 * 1024), '300 KB');
});
