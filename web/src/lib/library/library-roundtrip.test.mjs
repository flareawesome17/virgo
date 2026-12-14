// L4, the round trip: a catalog from L3 opening with what L4 records, which
// album each photo went to and whether it changed since, updates that replace
// a copy in place, the client's picks coming back, and an album kept in step
// with its folder.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'virgo-library-trip-'));
const catalogDir = join(base, 'catalog');
mkdirSync(catalogDir, { recursive: true });
process.env.VIRGO_LIBRARY_DIR = catalogDir;

// A catalog as L3 left it: version 4, its send queue without L4's columns.
{
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  db.exec(`
    CREATE TABLE sends (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, album_id TEXT, album_name TEXT NOT NULL,
      workspace_id TEXT, workspace_name TEXT, new_album INTEGER NOT NULL DEFAULT 0, long_edge INTEGER, quality INTEGER NOT NULL,
      sections INTEGER NOT NULL DEFAULT 0, section_ids TEXT NOT NULL DEFAULT '{}', paused INTEGER NOT NULL DEFAULT 0, problem TEXT,
      created_at INTEGER NOT NULL, finished_at INTEGER);
    CREATE TABLE send_items (send_id INTEGER NOT NULL REFERENCES sends(id) ON DELETE CASCADE, photo_id INTEGER NOT NULL,
      position INTEGER NOT NULL, section TEXT, state TEXT NOT NULL DEFAULT 'waiting', error TEXT, sent_key TEXT, bytes INTEGER,
      sent_at INTEGER, PRIMARY KEY (send_id, photo_id));
    INSERT INTO sends (id, account, album_id, album_name, long_edge, quality, sections, created_at, finished_at)
      VALUES (1, 'user-1', 'album-l3', 'Sent with L3', 2048, 80, 0, 1, 2);
    INSERT INTO send_items (send_id, photo_id, position, state, sent_key, sent_at) VALUES (1, 5, 0, 'sent', 'key-l3', 2);
    PRAGMA user_version = 4;`);
  db.close();
}

const catalog = await import('./catalog');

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
const ACCOUNT = 'user-1';
const ALBUM = 'album-reyes';

const rootId = catalog.addRoot({ path: join(base, 'reyes'), name: 'Reyes wedding', exclude: [], writeXmp: false, copyTo: null });
const otherRoot = catalog.addRoot({ path: join(base, 'santos'), name: 'Santos debut', exclude: [], writeXmp: false, copyTo: null });

function photoIn(root, dir, name) {
  catalog.upsertPhoto(root, { dir, name, size: 100, mtime: 2, meta: META, sidecar: null, rating: null, label: null });
  return catalog.photos(root).find((p) => p.name === name && p.dir === dir).id;
}

const vows = photoIn(rootId, 'Ceremony/Vows', 'DSC_0001.NEF');
const rings = photoIn(rootId, 'Ceremony/Rings', 'DSC_0002.NEF');
const kiss = photoIn(rootId, 'Ceremony/Rings', 'DSC_0003.NEF');
const party = photoIn(rootId, 'Reception', 'DSC_0004.NEF');
const debut = photoIn(otherRoot, '', 'DSC_0100.NEF');

const photo = (id) => catalog.photos(null).find((p) => p.id === id);
const album = () => catalog.virgoAlbum(ACCOUNT, ALBUM);

/** Sends photos to the album and marks them sent, each with the edit it went up with. */
function sendAll(ids, { editAt = 0, albumId = ALBUM } = {}) {
  const send = catalog.createSend({
    account: ACCOUNT, albumId, albumName: 'Reyes wedding', workspaceId: null, workspaceName: null,
    longEdge: 4096, quality: 90, sections: true, photos: ids.map((id) => ({ id, section: null })),
  });
  for (const id of ids) catalog.changeSendItem({ sendId: send.id, photoId: id, state: 'sent', key: `key-${id}`, bytes: 1000, editAt });
  return send;
}

test('a catalog from L3 opens at version 5 or later, with what the round trip records', () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  try {
    assert.ok(Number(db.prepare('PRAGMA user_version').get().user_version) >= 5);
    const columns = (table) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name);
    assert.ok(columns('send_items').includes('replaces') && columns('send_items').includes('edit_at'));
    assert.ok(columns('sends').includes('auto'));
    assert.ok(columns('virgo_albums').includes('keep_in_step'));
    assert.ok(columns('client_picks').includes('file_key'));
  } finally {
    db.close();
  }
});

test('albums sent to with L3 are recorded when the catalog opens', () => {
  const l3 = catalog.virgoAlbum(ACCOUNT, 'album-l3');
  assert.ok(l3, 'listed');
  assert.equal(l3.albumName, 'Sent with L3');
  assert.equal(l3.longEdge, 2048);
  assert.equal(l3.quality, 80);
  assert.equal(l3.sent, 1);
  assert.ok(photo(debut).albums.includes('album-l3'));
});

test('a send to an album records the album, the folder its photos share, and each photo in it', () => {
  sendAll([vows, rings, kiss]);
  const a = album();
  assert.equal(a.albumName, 'Reyes wedding');
  assert.equal(a.root, rootId);
  // Ceremony/Vows and Ceremony/Rings: the folder they share.
  assert.equal(a.dir, 'Ceremony');
  assert.equal(a.sent, 3);
  assert.equal(a.longEdge, 4096);
  assert.equal(a.keepInStep, false);
  assert.equal(a.askFirst, true);
  assert.equal(a.picksBack, true);
  assert.deepEqual(photo(vows).albums, [ALBUM]);
  assert.deepEqual(photo(party).albums, []);
  assert.equal(photo(vows).changed, false);
});

test('an edit saved after a photo was sent marks it changed, and Update replaces it in place', () => {
  catalog.saveEdits([{ id: vows, recipe: JSON.stringify({ exposure: 0.5 }) }]);
  assert.equal(photo(vows).changed, true);
  assert.equal(photo(rings).changed, false);
  assert.equal(album().changed, 1);

  assert.equal(catalog.queueUpdates(ACCOUNT, ALBUM), 1);
  // Waiting to go up: not "changed" any more, and not counted twice.
  assert.equal(photo(vows).changed, false);
  assert.equal(album().waiting, 1);
  assert.equal(catalog.queueUpdates(ACCOUNT, ALBUM), 0);

  const auto = catalog.sends().find((s) => s.auto && s.finishedAt == null);
  assert.ok(auto, 'the album’s own send');
  assert.equal(auto.albumId, ALBUM);
  assert.equal(auto.longEdge, 4096);
  const [item] = catalog.sendItems(auto.id, 'waiting');
  assert.equal(item.photoId, vows);
  assert.equal(item.replaces, `key-${vows}`);
  assert.equal(item.section, null, 'a replacement stays in its section');

  // Sent with the edit it was drawn with: up to date.
  const editAt = catalog.edit(vows).updatedAt;
  catalog.changeSendItem({ sendId: auto.id, photoId: vows, state: 'sent', key: `key-${vows}`, bytes: 1200, editAt });
  assert.equal(photo(vows).changed, false);
  assert.deepEqual(photo(vows).albums, [ALBUM]);
  assert.equal(album().sent, 3, 'the same photo, not a new one');

  // Edited again: changed again. Taking the edit off counts too.
  catalog.saveEdits([{ id: vows, recipe: null }]);
  assert.equal(photo(vows).changed, true);
});

test('Update can take just some of the changed photos', () => {
  catalog.saveEdits([{ id: rings, recipe: JSON.stringify({ contrast: 10 }) }, { id: kiss, recipe: JSON.stringify({ contrast: 20 }) }]);
  assert.equal(catalog.queueUpdates(ACCOUNT, ALBUM, [rings]), 1);
  assert.equal(photo(rings).changed, false);
  assert.equal(photo(kiss).changed, true);
});

test('a photo sent before L4 counts as changed when its edit was saved after it went up', () => {
  const send = catalog.createSend({
    account: ACCOUNT, albumId: 'album-old', albumName: 'Old album', workspaceId: null, workspaceName: null,
    longEdge: null, quality: 90, sections: false, photos: [{ id: party, section: null }],
  });
  catalog.changeSendItem({ sendId: send.id, photoId: party, state: 'sent', key: 'key-old', bytes: 1 });
  // As L3 recorded it: no edit noted, sent a minute ago.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  db.prepare('UPDATE send_items SET edit_at = NULL, sent_at = ? WHERE send_id = ?').run(Date.now() - 60_000, send.id);
  db.close();
  assert.equal(photo(party).changed, false);
  catalog.saveEdits([{ id: party, recipe: JSON.stringify({ exposure: 1 }) }]);
  assert.equal(photo(party).changed, true);
});

test('the client’s picks come back: marked, and picked here too unless rejected here', () => {
  catalog.changePhotos({ ids: [kiss], flag: -1 });
  catalog.changePhotos({ ids: [rings], flag: 0 });
  // Keys of photos not sent from here are kept but match nothing.
  const picked = catalog.setClientPicks(ACCOUNT, ALBUM, [`key-${rings}`, `key-${kiss}`, 'key-from-elsewhere']);
  assert.equal(picked, 1, 'only the unflagged one becomes a pick');
  assert.equal(photo(rings).client, true);
  assert.equal(photo(rings).flag, 1);
  assert.equal(photo(kiss).client, true);
  assert.equal(photo(kiss).flag, -1, 'a reject here stays');
  assert.equal(photo(vows).client, false);
  assert.equal(album().client, 2);
  assert.ok(album().picksSyncedAt);

  // Seen before: unpicking here isn't undone by the next sync.
  catalog.changePhotos({ ids: [rings], flag: 0 });
  assert.equal(catalog.setClientPicks(ACCOUNT, ALBUM, [`key-${rings}`, `key-${kiss}`]), 0);
  assert.equal(photo(rings).flag, 0);

  // The client unpicked one.
  catalog.setClientPicks(ACCOUNT, ALBUM, [`key-${rings}`]);
  assert.equal(photo(kiss).client, false);
});

test('with picks back off, client picks are only marked', () => {
  catalog.changeVirgoAlbum(ACCOUNT, ALBUM, { picksBack: false });
  catalog.changePhotos({ ids: [vows], flag: 0 });
  assert.equal(catalog.setClientPicks(ACCOUNT, ALBUM, [`key-${rings}`, `key-${vows}`]), 0);
  assert.equal(photo(vows).client, true);
  assert.equal(photo(vows).flag, 0);
  catalog.changeVirgoAlbum(ACCOUNT, ALBUM, { picksBack: true });
});

test('kept in step: new picks in the folder go up, changed edits too when it doesn’t ask first, rejects come out', () => {
  // Off: nothing happens.
  assert.deepEqual(catalog.stepAlbum(ACCOUNT, ALBUM), { queued: 0, removals: [] });

  const fresh = photoIn(rootId, 'Ceremony/Vows', 'DSC_0005.NEF');
  const outside = photoIn(rootId, 'Reception', 'DSC_0006.NEF');
  catalog.changePhotos({ ids: [fresh, outside], flag: 1 });
  catalog.changeVirgoAlbum(ACCOUNT, ALBUM, { keepInStep: true });

  let round = catalog.stepAlbum(ACCOUNT, ALBUM);
  // The new pick in Ceremony goes; the one in Reception isn't in the folder;
  // changed photos wait for Update while it asks first.
  assert.equal(round.queued, 1);
  assert.deepEqual(round.removals, []);
  const auto = catalog.sends().find((s) => s.auto && s.finishedAt == null && s.albumId === ALBUM);
  const waiting = catalog.sendItems(auto.id, 'waiting');
  const item = waiting.find((i) => i.photoId === fresh);
  assert.equal(item.replaces, null);
  assert.equal(item.section, 'Vows', 'into its folder’s section, as Send does');
  assert.ok(!waiting.some((i) => i.photoId === outside));
  // Already on its way: not queued twice.
  assert.equal(catalog.stepAlbum(ACCOUNT, ALBUM).queued, 0);

  catalog.changeVirgoAlbum(ACCOUNT, ALBUM, { askFirst: false });
  round = catalog.stepAlbum(ACCOUNT, ALBUM);
  assert.ok(round.queued >= 1, 'the changed ones go up as they are');
  assert.equal(photo(kiss).changed, false);

  catalog.changeVirgoAlbum(ACCOUNT, ALBUM, { rejectRemoves: true });
  round = catalog.stepAlbum(ACCOUNT, ALBUM);
  assert.deepEqual(round.removals, [{ photoId: kiss, key: `key-${kiss}` }]);
  catalog.removedFromAlbum(ACCOUNT, ALBUM, [kiss]);
  assert.deepEqual(photo(kiss).albums, []);
  assert.deepEqual(catalog.stepAlbum(ACCOUNT, ALBUM).removals, []);
});

test('photos sent from two folders have no one folder to keep in step with', () => {
  sendAll([party, debut], { albumId: 'album-mixed' });
  const mixed = catalog.virgoAlbum(ACCOUNT, 'album-mixed');
  assert.equal(mixed.root, null);
  catalog.changeVirgoAlbum(ACCOUNT, 'album-mixed', { keepInStep: true });
  assert.deepEqual(catalog.stepAlbum(ACCOUNT, 'album-mixed'), { queued: 0, removals: [] });
});

test('an album Virgo says is gone drops out of the photos, and comes back with a new send to it', () => {
  catalog.changeVirgoAlbum(ACCOUNT, 'album-mixed', { gone: true });
  assert.ok(!photo(debut).albums.includes('album-mixed'));
  assert.equal(catalog.queueUpdates(ACCOUNT, 'album-mixed'), 0);
  sendAll([debut], { albumId: 'album-mixed' });
  assert.equal(catalog.virgoAlbum(ACCOUNT, 'album-mixed').gone, false);
  assert.ok(photo(debut).albums.includes('album-mixed'));
});

test('another account’s albums aren’t listed', () => {
  assert.ok(catalog.virgoAlbums(ACCOUNT).length >= 2);
  assert.deepEqual(catalog.virgoAlbums('user-2'), []);
});
