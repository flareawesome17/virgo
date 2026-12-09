// The scan and the catalog together, on a real SQLite file in a temp folder.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'virgo-library-'));
process.env.VIRGO_LIBRARY_DIR = join(base, 'catalog');
const catalog = await import('./catalog');
const { jobs, scanSoon } = await import('./jobs');

after(() => {
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Windows keeps the open catalog locked: the temp folder is cleared later.
  }
});

async function scanned(rootId) {
  scanSoon(rootId);
  for (let i = 0; i < 400 && jobs().length; i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.equal(jobs().length, 0, 'the scan finished');
}

test('a scan catalogues every file, however the readers interleave', async () => {
  // Over 100 files, so batches are flushed while other readers are mid-read:
  // a row pushed into a batch already flushed used to be lost (5 in 190).
  const shoot = join(base, 'Shoot');
  mkdirSync(join(shoot, 'A'), { recursive: true });
  mkdirSync(join(shoot, 'B'), { recursive: true });
  for (let n = 1; n <= 250; n += 1) {
    const bytes = Buffer.alloc(1024 + n);
    bytes.write('II*\0', 0, 'latin1');
    writeFileSync(join(shoot, n % 2 ? 'A' : 'B', `IMG_${1000 + n}.NEF`), bytes);
  }
  const id = catalog.addRoot({ path: shoot, name: 'Shoot', exclude: [], writeXmp: true, copyTo: null });
  await scanned(id);
  assert.equal(catalog.photos(id).length, 250);

  // Again, with nothing changed: nothing is read twice or lost.
  await scanned(id);
  assert.equal(catalog.photos(id).length, 250);
});

test('picks stay in the catalog; stars, labels and rejects go to the sidecar', () => {
  const [photo] = catalog.photos(null);
  const dirty = () => catalog.dirtySidecars().some((d) => d.id === photo.id);
  const clean = () => catalog.sidecarWritten(photo.id, null);

  catalog.changePhotos({ ids: [photo.id], flag: 1 });
  assert.equal(dirty(), false, 'a pick');

  catalog.changePhotos({ ids: [photo.id], flag: -1 });
  assert.equal(dirty(), true, 'a reject is Rating -1');
  clean();

  catalog.changePhotos({ ids: [photo.id], flag: 0 });
  assert.equal(dirty(), true, 'un-rejecting puts the stars back');
  clean();

  catalog.changePhotos({ ids: [photo.id], rating: 3 });
  assert.equal(dirty(), true, 'stars');
  clean();

  catalog.changePhotos({ ids: [photo.id], label: 'Red' });
  assert.equal(dirty(), true, 'a label');
});

test('stars given while a drive is out wait for it', () => {
  const [photo] = catalog.photos(null);
  catalog.changePhotos({ ids: [photo.id], rating: 5 });
  const pending = (offline) => catalog.dirtySidecars(200, offline).some((d) => d.id === photo.id);
  assert.equal(pending([photo.root]), false, 'left out while the drive is out');
  assert.equal(pending([]), true, 'and still waiting when it is back');
});
