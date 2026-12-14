// From the computer (phone editor part 4): a catalog from L4 opening with the
// phone's tables, a shoot's rule kept as the cull changes, marks and edits
// from the phone, putting the computer's edit back, which side wins an edit,
// a folder removed while its shoot is on Virgo, and finding subjects, skies
// and people for the copies.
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
const { phoneEditStep } = await import('./phone-rules');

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

test('the catalog opens at version 7 with the phone’s tables', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  try {
    assert.equal(Number(db.prepare('PRAGMA user_version').get().user_version), 7);
    const columns = (table) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name);
    assert.ok(columns('phone_shoots').includes('share_id'));
    assert.ok(columns('phone_items').includes('synced_edit'));
    assert.ok(columns('phone_shoots').includes('find_mattes'));
    assert.ok(columns('phone_items').includes('mattes'));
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

test('each copy on the phone is found once, a failure waits for Try again, and a new copy is found again', () => {
  const toFind = () => phone.phoneItemsToFind(ME, root, 500).map((i) => i.photoId);
  assert.equal(shoot().findMattes, true, 'on unless turned off');
  assert.deepEqual(toFind(), [a, c]);
  phone.phoneMattesDone(ME, root, a, 'key-a', true);
  assert.equal(shoot().mattesDone, 1);
  assert.deepEqual(toFind(), [c]);
  // Found on a copy that has since been replaced: not this copy's.
  phone.phoneMattesDone(ME, root, c, 'an-older-copy', true);
  assert.deepEqual(toFind(), [c]);
  phone.phoneMattesDone(ME, root, c, 'key-c', false);
  assert.equal(shoot().mattesFailed, 1);
  assert.deepEqual(toFind(), []);
  phone.retryPhoneFailures(ME, root);
  assert.equal(shoot().mattesFailed, 0);
  assert.deepEqual(toFind(), [c]);
  phone.phoneItemSent(ME, root, a, 'key-a2', 1_200_000, '1,0');
  assert.equal(shoot().mattesDone, 0, 'the new copy is found again');
  assert.deepEqual(toFind(), [a, c]);
  assert.equal(phone.changePhoneShoot(ME, root, { findMattes: false }).findMattes, false);
  phone.changePhoneShoot(ME, root, { findMattes: true });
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

test('which side wins an edit: the one that changed, or the newer when both did', () => {
  const agreed = { editAt: 1_000, syncedEdit: 1_000, serverEdit: '2026-12-13T08:00:00.000Z' };
  const phoneAt = '2026-12-13T09:00:00.000Z';
  const phoneMs = Date.parse(phoneAt);
  assert.equal(phoneEditStep(agreed, agreed.serverEdit), 'none');
  assert.equal(phoneEditStep({ ...agreed, editAt: 2_000 }, agreed.serverEdit), 'send');
  assert.equal(phoneEditStep(agreed, phoneAt), 'apply');
  // Both changed: the computer's is newer, so it stays and the phone's is kept.
  assert.equal(phoneEditStep({ ...agreed, editAt: phoneMs + 60_000 }, phoneAt), 'keep');
  // Both changed: the phone's is newer.
  assert.equal(phoneEditStep({ ...agreed, editAt: phoneMs - 60_000 }, phoneAt), 'apply');
  // A reset on the phone is the newest thing there is.
  assert.equal(phoneEditStep({ ...agreed, editAt: phoneMs + 60_000 }, null, phoneMs + 120_000), 'apply');
  // Never sent and no edit on Virgo: only this computer's side to look at.
  assert.equal(phoneEditStep({ editAt: 5, syncedEdit: 0, serverEdit: '' }, null), 'send');
});

test('when the computer’s is newer, the phone’s edit is kept in History and the photo’s stays', () => {
  const before = catalog.edit(b)?.recipe ?? null;
  const count = catalog.versions(b).length;
  phone.keepPhoneEdit(b, JSON.stringify({ v: 2, exposure: -0.5 }), 'From the phone, 9:00 AM');
  assert.equal(catalog.edit(b)?.recipe ?? null, before);
  const kept = catalog.versions(b);
  assert.equal(kept.length, count + 1);
  assert.equal(kept.at(-1).name, 'From the phone, 9:00 AM');
  assert.equal(JSON.parse(kept.at(-1).recipe).exposure, -0.5);
  // A phone with no edit has nothing to keep.
  phone.keepPhoneEdit(b, null, 'From the phone, 9:05 AM');
  assert.equal(catalog.versions(b).length, count + 1);
});

test('a folder removed with a shoot on Virgo leaves the shoot for the runner to delete there', () => {
  const other = catalog.addRoot({ path: join(base, 'santos'), name: 'Santos', exclude: [], writeXmp: false, copyTo: null });
  catalog.upsertPhoto(other, { dir: '', name: 'X.NEF', size: 100, mtime: 2, meta: META, sidecar: null, rating: null, label: null });
  catalog.changePhotos({ ids: catalog.photos(other).map((p) => p.id), flag: 1 });
  phone.startPhoneShoot(ME, other, { which: 'picks', follow: true, marksBack: true });
  phone.changePhoneShoot(ME, other, { shareId: 'share-santos' });
  const never = catalog.addRoot({ path: join(base, 'cruz'), name: 'Cruz', exclude: [], writeXmp: false, copyTo: null });
  phone.startPhoneShoot(ME, never, { which: 'picks', follow: true, marksBack: true });

  catalog.removeRoot(other);
  catalog.removeRoot(never);
  assert.equal(phone.phoneShoot(ME, other), null);
  // Only the one made on Virgo has copies there to delete.
  assert.deepEqual(phone.phoneLeftovers(ME), ['share-santos']);
  assert.deepEqual(phone.phoneLeftovers('someone-else'), []);
  assert.equal(phone.leftoverGone(ME, 'share-santos'), true);
  assert.deepEqual(phone.phoneLeftovers(ME), []);
  assert.equal(phone.leftoverGone(ME, 'share-santos'), false);
});
