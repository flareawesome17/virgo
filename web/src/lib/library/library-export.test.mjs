// Export to a folder: the order photos go out in and what each JPEG is called.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { exportName, exportOrder, numberedAgain, safeFileName } = await import('./export-plan');

test('numbered names follow the order taken, across two cameras', () => {
  const photos = [
    { id: 1, name: 'DSC_0102.NEF', taken: '2026-12-10T15:00:05' },
    { id: 2, name: '_MG_4410.CR3', taken: '2026-12-10T15:00:01' },
    { id: 3, name: 'DSC_0101.NEF', taken: '2026-12-10T15:00:03' },
    { id: 4, name: 'no-time.jpg', taken: null },
  ];
  const ordered = exportOrder(photos);
  assert.deepEqual(ordered.map((p) => p.id), [2, 3, 1, 4]);
  const naming = { kind: 'numbered', base: 'Ana & Ben' };
  assert.deepEqual(ordered.map((p, i) => exportName(p, naming, i, ordered.length)), [
    'Ana & Ben-001.jpg', 'Ana & Ben-002.jpg', 'Ana & Ben-003.jpg', 'Ana & Ben-004.jpg',
  ]);
  assert.equal(exportName(photos[0], naming, 41, 1200), 'Ana & Ben-0042.jpg');
});

test('the same time sorts by name, numbers counting as numbers', () => {
  const same = '2026-12-10T15:00:00';
  const ordered = exportOrder([
    { id: 1, name: 'IMG_10.JPG', taken: same },
    { id: 2, name: 'IMG_9.JPG', taken: same },
  ]);
  assert.deepEqual(ordered.map((p) => p.name), ['IMG_9.JPG', 'IMG_10.JPG']);
});

test('original names keep the name and become .jpg', () => {
  assert.equal(exportName({ name: 'DSC_0751.NEF' }, { kind: 'original' }, 0, 1), 'DSC_0751.jpg');
  assert.equal(exportName({ name: 'party.v2.jpeg' }, { kind: 'original' }, 0, 1), 'party.v2.jpg');
});

test('names every system takes', () => {
  assert.equal(safeFileName('Ana/Ben: "day" *1*?'), 'Ana_Ben_ _day_ _1__');
  assert.equal(safeFileName('wedding. '), 'wedding');
  assert.equal(safeFileName('   '), 'Photo');
  assert.equal(safeFileName('..'), 'Photo');
  assert.equal(safeFileName('CON'), '_CON');
  assert.equal(safeFileName('lpt1.txt'), '_lpt1.txt');
  assert.equal(exportName({ name: 'x' }, { kind: 'numbered', base: '' }, 0, 5), 'Photo-001.jpg');
});

test('a taken name gets a number before its extension', () => {
  assert.equal(numberedAgain('DSC_0751.jpg', 2), 'DSC_0751 (2).jpg');
  assert.equal(numberedAgain('noext', 3), 'noext (3)');
});
