// L3, Send to Virgo: the queue kept in the catalog (and a catalog from L2b
// opening with it), what goes into each section, the size estimate, and the
// Exif written onto a copy made from a RAW.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'virgo-library-send-'));
const catalogDir = join(base, 'catalog');
mkdirSync(catalogDir, { recursive: true });
process.env.VIRGO_LIBRARY_DIR = catalogDir;

// A catalog as L2b left it: version 3, without the send tables.
{
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  db.exec('PRAGMA user_version = 3;');
  db.close();
}

const catalog = await import('./catalog');
const plan = await import('./send-plan');
const { readCameraDetails, withCameraDetails, writtenCameraDetails } = await import('../photo-edit/exif');

after(() => {
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Windows keeps the open catalog locked: the temp folder is cleared later.
  }
});

const META = {
  camera: 'NIKON D850', lens: 'NIKKOR Z 85mm f/1.8 S', taken: '2026-12-01T10:00:00.120', iso: 400, shutter: 0.004, aperture: 1.8, focal: 85,
  width: 8256, height: 5504, orientation: 1, preview: null,
};

const rootId = catalog.addRoot({ path: join(base, 'reyes'), name: 'Reyes wedding', exclude: [], writeXmp: false, copyTo: null });

function photoIn(dir, name) {
  catalog.upsertPhoto(rootId, { dir, name, size: 100, mtime: 2, meta: META, sidecar: null, rating: null, label: null });
  return catalog.photos(rootId).find((p) => p.name === name && p.dir === dir);
}

const prep = photoIn('Prep', 'DSC_0001.NEF');
const ceremony = photoIn('Ceremony', 'DSC_0002.NEF');
const speeches = photoIn('Reception/Speeches', 'DSC_0003.NEF');
const top = photoIn('', 'DSC_0004.NEF');

function newSend(photos, changes = {}) {
  return catalog.createSend({
    account: 'user-1', albumId: null, albumName: 'Reyes wedding', workspaceId: 'ws-1', workspaceName: 'Weddings 2026',
    longEdge: 4096, quality: 90, sections: true, photos, ...changes,
  });
}

test('a catalog from L2b opens at version 4, with the send queue', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  try {
    assert.equal(Number(db.prepare('PRAGMA user_version').get().user_version), 4);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
    assert.ok(tables.includes('sends') && tables.includes('send_items'));
  } finally {
    db.close();
  }
});

test('a send keeps its photos in order and leaves out ones no longer in the Library', () => {
  const send = newSend([
    { id: ceremony.id, section: 'Ceremony' },
    { id: 999_999, section: 'Gone' },
    { id: prep.id, section: 'Prep' },
  ]);
  assert.equal(send.total, 2);
  assert.equal(send.waiting, 2);
  assert.equal(send.newAlbum, true);
  assert.equal(send.albumId, null);
  assert.equal(send.finishedAt, null);
  const waiting = catalog.sendItems(send.id, 'waiting');
  assert.deepEqual(waiting.map((i) => i.name), ['DSC_0002.NEF', 'DSC_0001.NEF']);
  assert.equal(waiting[0].section, 'Ceremony');
  // What the copy's Exif is written from comes with each photo.
  assert.equal(waiting[0].taken, META.taken);
  assert.equal(waiting[0].camera, 'NIKON D850');
  // Waiting photos after a position, for the next few.
  assert.deepEqual(catalog.sendItems(send.id, 'waiting', 50, waiting[0].position).map((i) => i.name), ['DSC_0001.NEF']);
  catalog.removeSend(send.id);
});

test('none of the photos left: no send', () => {
  assert.equal(newSend([{ id: 888_888, section: null }]), null);
});

test('photos sent, set aside and skipped; the send finishes when none are left waiting', () => {
  const send = newSend([{ id: prep.id, section: 'Prep' }, { id: ceremony.id, section: 'Ceremony' }, { id: top.id, section: 'Reyes wedding' }]);
  let now = catalog.changeSendItem({ sendId: send.id, photoId: prep.id, state: 'sent', key: 'albums/a/DSC_0001.jpg', bytes: 3_000_000 });
  assert.equal(now.sent, 1);
  assert.equal(now.bytes, 3_000_000);
  assert.equal(now.finishedAt, null);
  now = catalog.changeSendItem({ sendId: send.id, photoId: ceremony.id, state: 'failed', error: 'The file isn’t on D: any more.' });
  assert.equal(now.failed, 1);
  now = catalog.changeSendItem({ sendId: send.id, photoId: top.id, state: 'skipped' });
  assert.equal(now.waiting, 0);
  assert.ok(now.finishedAt, 'nothing waiting: finished');

  const [failed] = catalog.sendItems(send.id, 'failed');
  assert.equal(failed.error, 'The file isn’t on D: any more.');
  assert.equal(catalog.sendItems(send.id, 'sent')[0].key, 'albums/a/DSC_0001.jpg');

  // Try again puts the failed one back in line, and the send is going again.
  now = catalog.retrySendFailures(send.id);
  assert.equal(now.failed, 0);
  assert.equal(now.waiting, 1);
  assert.equal(now.finishedAt, null);
  catalog.removeSend(send.id);
});

test('a send records its album, its sections, a pause and a problem', () => {
  const send = newSend([{ id: speeches.id, section: 'Speeches' }]);
  let now = catalog.changeSend(send.id, { albumId: 'album-1', sectionIds: { Speeches: 'section-9' } });
  assert.equal(now.albumId, 'album-1');
  assert.deepEqual(now.sectionIds, { Speeches: 'section-9' });
  now = catalog.changeSend(send.id, { paused: true, problem: 'Your Virgo storage is full.' });
  assert.equal(now.paused, true);
  assert.equal(now.problem, 'Your Virgo storage is full.');
  now = catalog.changeSend(send.id, { paused: false, problem: null });
  assert.equal(now.paused, false);
  assert.equal(now.problem, null);
  assert.ok(catalog.sends().some((s) => s.id === send.id));
  // Cancelled: gone, with its photos' rows.
  assert.equal(catalog.removeSend(send.id), true);
  assert.equal(catalog.sendById(send.id), null);
  assert.deepEqual(catalog.sendItems(send.id, 'waiting'), []);
});

test('each photo goes into the folder it is in, by the folder’s own name', () => {
  const roots = [{ id: rootId, name: 'Reyes wedding' }];
  assert.equal(plan.sectionFor(prep, roots), 'Prep');
  assert.equal(plan.sectionFor(speeches, roots), 'Speeches');
  assert.equal(plan.sectionFor(top, roots), 'Reyes wedding');
  assert.deepEqual(plan.sectionCounts([prep, ceremony, prep, top], roots), [
    { name: 'Prep', count: 2 },
    { name: 'Ceremony', count: 1 },
    { name: 'Reyes wedding', count: 1 },
  ]);
  assert.ok(plan.sameSection(' ceremony ', 'Ceremony'));
});

test('copies are named after their photo, as JPEGs', () => {
  assert.equal(plan.sentName('DSC_4441.NEF'), 'DSC_4441.jpg');
  assert.equal(plan.sentName('Reyes.2026.CR3'), 'Reyes.2026.jpg');
  assert.equal(plan.sentName('NOEXT'), 'NOEXT.jpg');
});

test('the size sent, and the estimate: never enlarged, about 3 MB at 4096 px and quality 90', () => {
  assert.deepEqual(plan.sentSize({ width: 8256, height: 5504 }, 4096), { width: 4096, height: 2731 });
  assert.deepEqual(plan.sentSize({ width: 3000, height: 2000 }, 4096), { width: 3000, height: 2000 });
  assert.deepEqual(plan.sentSize({ width: 6000, height: 4000 }, null), { width: 6000, height: 4000 });
  // No size known: a 24-megapixel guess.
  assert.deepEqual(plan.sentSize({ width: null, height: null, pw: null, ph: null }, null), { width: 6000, height: 4000 });
  const one = plan.estimateBytes([{ width: 8256, height: 5504 }], 4096, 90);
  assert.ok(one > 2_500_000 && one < 3_500_000, `${one}`);
  assert.ok(plan.estimateBytes([{ width: 8256, height: 5504 }], null, 90) > one * 3);
  assert.ok(plan.estimateBytes([{ width: 8256, height: 5504 }], 4096, 80) < one);
  assert.equal(plan.sizeLabel(null), 'Full size');
  assert.equal(plan.sizeLabel(2048), '2048 px');
});

/** A JPEG with nothing but its start, a frame and the end: enough to carry Exif. */
function tinyJpeg() {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9]);
}

function asciiIn(bytes, text) {
  return Buffer.from(bytes).includes(Buffer.from(`${text}\0`, 'latin1'));
}

test('a copy made from a RAW says when it was taken, with what, and how big it is', () => {
  const segment = writtenCameraDetails({
    make: 'Nikon', model: 'Nikon D850', lens: 'NIKKOR Z 85mm f/1.8 S', taken: META.taken,
    iso: 400, shutter: 1 / 250, aperture: 1.8, focal: 85, width: 4096, height: 2731,
  });
  assert.equal(segment[0], 0xff);
  assert.equal(segment[1], 0xe1);
  assert.equal((segment[2] << 8) | segment[3], segment.length - 2, 'APP1 length');
  const jpeg = withCameraDetails(tinyJpeg(), segment);
  assert.deepEqual(readCameraDetails(jpeg), { make: 'Nikon', model: 'Nikon D850', lens: 'NIKKOR Z 85mm f/1.8 S', focal: 85, aperture: 1.8 });
  assert.ok(asciiIn(segment, '2026:12:01 10:00:00'), 'DateTimeOriginal');
  assert.ok(asciiIn(segment, '120'), 'SubSecTimeOriginal');
  assert.ok(asciiIn(segment, 'Virgo'), 'Software');

  // Each directory's tags in ascending order, as readers require.
  const tiff = new DataView(segment.buffer, segment.byteOffset + 10);
  const tags = (at) => Array.from({ length: tiff.getUint16(at, true) }, (_, i) => tiff.getUint16(at + 2 + i * 12, true));
  const ifd0 = tags(tiff.getUint32(4, true));
  assert.deepEqual(ifd0, [...ifd0].sort((a, b) => a - b));
  const pointer = 2 + ifd0.indexOf(0x8769) * 12 + tiff.getUint32(4, true);
  const exif = tags(tiff.getUint32(pointer + 8, true));
  assert.deepEqual(exif, [...exif].sort((a, b) => a - b));
  // The exposure as cameras write it, 1/250.
  const exposure = tiff.getUint32(pointer + 8, true) + 2 + exif.indexOf(0x829a) * 12;
  const at = tiff.getUint32(exposure + 8, true);
  assert.deepEqual([tiff.getUint32(at, true), tiff.getUint32(at + 4, true)], [1, 250]);
});

test('Virgo’s API reads the date off the copy, so it sorts by when it was taken', async () => {
  // The API's own reader (api/src/storage/capture-time.ts), on the first bytes of the upload.
  const { takenAtFromHead } = await import('../../../../api/src/storage/capture-time.ts');
  const jpeg = withCameraDetails(tinyJpeg(), writtenCameraDetails({ taken: META.taken, width: 4096, height: 2731 }));
  assert.equal(takenAtFromHead(Buffer.from(jpeg)), '2026-12-01T10:00:00');
});

test('a copy with nothing known still gets a block: upright, its size, no date', () => {
  const segment = writtenCameraDetails({ width: 2048, height: 1365 });
  assert.equal(readCameraDetails(withCameraDetails(tinyJpeg(), segment)), null);
  assert.ok(!asciiIn(segment, '2026'));
});
