// From the computer (phone editor part 4): a catalog from L4 opening with the
// phone's tables, a shoot's rule kept as the cull changes, marks and edits
// from the phone, and putting the computer's edit back.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'virgo-library-phone-'));
const catalogDir = join(base, 'catalog');
mkdirSync(catalogDir, { recursive: true });
process.env.VIRGO_LIBRARY_DIR = catalogDir;

const catalog = await import('./catalog');
const phone = await import('./phone-catalog');

after(() => {
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Windows keeps the open catalog locked: the temp folder is cleared later.
  }
});

const META = {
  camera: 'NIKON D850', lens: null, taken: '2026-12-01T10:00:00', iso: 400, shutter: 0.004, aperture: 1.8, focal: 85,
  width: 8256, height: 5504, orientation: 1, preview: null,
};
const ME = 'user-1';
const root = catalog.addRoot({ path: join(base, 'reyes'), name: 'Reyes wedding', exclude: [], writeXmp: false, copyTo: null });

function photoIn(name) {
  catalog.upsertPhoto(root, { dir: '', name, size: 100, mtime: 2, meta: META, sidecar: null, rating: null, label: null });
  return catalog.photos(root).find((p) => p.name === name).id;
}
const [a, b, c, d] = ['DSC_1.NEF', 'DSC_2.NEF', 'DSC_3.NEF', 'DSC_4.NEF'].map(photoIn);
catalog.changePhotos({ ids: [a, b], flag: 1 });
catalog.changePhotos({ ids: [c], rating: 3 });
catalog.changePhotos({ ids: [d], flag: -1 });

const photo = (id) => catalog.photos(root).find((p) => p.id === id);
const items = (state) => phone.phoneItems(ME, root, state, 500).map((i) => i.photoId);
const shoot = () => phone.phoneShoot(ME, root);

test('the catalog opens at version 6 with the phone’s tables', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  try {
    assert.equal(Number(db.prepare('PRAGMA user_version').get().user_version), 6);
    const columns = (table) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name);
    assert.ok(columns('phone_shoots').includes('share_id'));
    assert.ok(columns('phone_items').includes('synced_edit'));
  } finally {
    db.close();
  }
});

test('each rule counts what it would send', () => {
  assert.deepEqual(phone.phoneCounts(root), { picks: 2, picks3: 3, all: 3 });
});

test('starting a shoot puts its picks in line', () => {
  const s = phone.startPhoneShoot(ME, root, { which: 'picks', follow: true, marksBack: true });
  assert.equal(s.name, 'Reyes wedding');
  assert.equal(s.waiting, 2);
  assert.deepEqual(items('waiting'), [a, b]);
  assert.equal(photo(a).phone, 1);
  assert.equal(photo(c).phone, 0);
});

test('a new pick follows, and a reject leaves: at once before it went up, through Virgo after', () => {
  phone.phoneItemSent(ME, root, a, 'key-a', 1_200_000, '1,0');
  catalog.changePhotos({ ids: [c], flag: 1 });
  assert.deepEqual(phone.stepPhoneShoot(ME, root), { added: 1, leaving: 0 });
  catalog.changePhotos({ ids: [a, b], flag: -1 });
  assert.deepEqual(phone.stepPhoneShoot(ME, root), { added: 0, leaving: 1 });
  assert.deepEqual(items('leaving'), [a]);
  assert.deepEqual(items('waiting'), [c]);
  assert.equal(photo(a).phone, 0, 'leaving is not on the phone');
  // Picked again before Virgo let it go: back as it was.
  catalog.changePhotos({ ids: [a], flag: 1 });
  phone.stepPhoneShoot(ME, root);
  assert.deepEqual(items('sent'), [a]);
  assert.equal(shoot().bytes, 1_200_000);
});

test('the phone’s marks come back, and keep a photo the rule no longer wants', () => {
  assert.equal(phone.applyPhoneMarks(ME, root, [{ photoId: a, flag: 0, rating: 4 }]), 1);
  assert.equal(photo(a).flag, 0);
  assert.equal(photo(a).rating, 4);
  phone.stepPhoneShoot(ME, root);
  assert.deepEqual(items('sent'), [a], 'unpicked on the phone, still there');
  // Culled here again: the rule applies to it once more.
  catalog.changePhotos({ ids: [a], rating: 2 });
  phone.stepPhoneShoot(ME, root);
  assert.deepEqual(items('leaving'), [a]);
  catalog.changePhotos({ ids: [a], flag: 1 });
  phone.stepPhoneShoot(ME, root);
});

test('an edit from the phone becomes the photo’s, the computer’s kept in History', () => {
  catalog.saveEdits([{ id: a, recipe: JSON.stringify({ v: 2, exposure: 0.3 }) }]);
  const at = phone.applyPhoneEdit(ME, root, a, JSON.stringify({ v: 2, exposure: 1 }), '2026-12-13T08:00:00.000Z', 'Before the phone’s edit');
  assert.ok(at > 0);
  assert.equal(JSON.parse(catalog.edit(a).recipe).exposure, 1);
  assert.equal(photo(a).phone, 2);
  const kept = catalog.versions(a);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].name, 'Before the phone’s edit');
  assert.equal(JSON.parse(kept[0].recipe).exposure, 0.3);
  assert.equal(shoot().unseen, 1);
  assert.equal(shoot().phoneEdited, 1);
  const [item] = phone.phoneItems(ME, root, 'sent', 10);
  assert.equal(item.syncedEdit, at);
  assert.equal(item.editAt, at);
  assert.equal(item.serverEdit, '2026-12-13T08:00:00.000Z');
  phone.phoneEditsSeen(ME, root);
  assert.equal(shoot().unseen, 0);
  assert.deepEqual(phone.phoneEditNotes(ME, root).map((n) => [n.photoId, n.keptComputer]), [[a, true]]);
});

test('“Use the computer’s edit” puts it back, and the photo is the computer’s again', () => {
  assert.equal(phone.restoreComputerEdit(ME, root, a), true);
  assert.equal(JSON.parse(catalog.edit(a).recipe).exposure, 0.3);
  assert.equal(photo(a).phone, 1);
  const [item] = phone.phoneItems(ME, root, 'sent', 10);
  assert.notEqual(item.editAt, item.syncedEdit, 'changed here: it goes to the phone next round');
  assert.equal(phone.restoreComputerEdit(ME, root, a), false);
});

test('a phone reset with no computer edit before shows as the phone’s', () => {
  phone.phoneItemSent(ME, root, c, 'key-c', 1_000_000, '1,0');
  phone.applyPhoneEdit(ME, root, c, null, '', 'Before the phone’s edit');
  assert.equal(catalog.edit(c).recipe, null);
  assert.equal(photo(c).phone, 2);
  assert.equal(catalog.versions(c).length, 0);
});

test('stopping and ending forgets the shoot and its photos', () => {
  phone.changePhoneShoot(ME, root, { stopping: true });
  assert.equal(shoot().stopping, true);
  assert.deepEqual(phone.stepPhoneShoot(ME, root), { added: 0, leaving: 0 });
  assert.equal(phone.endPhoneShoot(ME, root), true);
  assert.equal(shoot(), null);
  assert.equal(photo(a).phone, 0);
  assert.deepEqual(items('sent'), []);
});
