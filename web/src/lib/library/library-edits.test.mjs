// L2a: edits, versions, lens choices and what is kept for offline, in the
// catalog; the edit written into the photo's sidecar and read back from one;
// and a catalog made by L1 opening with the new column.
// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'virgo-library-edits-'));
const catalogDir = join(base, 'catalog');
mkdirSync(catalogDir, { recursive: true });
process.env.VIRGO_LIBRARY_DIR = catalogDir;

// A catalog as L1 left it: user_version 1, photos without xmp_develop, one photo culled.
{
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(catalogDir, 'catalog.db'));
  db.exec(`
    CREATE TABLE roots (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, exclude TEXT NOT NULL DEFAULT '[]',
      write_xmp INTEGER NOT NULL DEFAULT 1, copy_to TEXT, added_at INTEGER NOT NULL, scanned_at INTEGER);
    CREATE TABLE photos (id INTEGER PRIMARY KEY AUTOINCREMENT, root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
      dir TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, camera TEXT, lens TEXT, taken TEXT,
      iso REAL, shutter REAL, aperture REAL, focal REAL, width INTEGER, height INTEGER, orientation INTEGER NOT NULL DEFAULT 1,
      preview_offset INTEGER, preview_length INTEGER, preview_width INTEGER, preview_height INTEGER,
      flag INTEGER NOT NULL DEFAULT 0, rating INTEGER NOT NULL DEFAULT 0, label TEXT, sidecar TEXT,
      xmp_dirty INTEGER NOT NULL DEFAULT 0, thumb INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0,
      UNIQUE (root_id, dir, name));
    PRAGMA user_version = 1;
  `);
  db.prepare('INSERT INTO roots (id, path, name, added_at) VALUES (1, ?, ?, 0)').run(join(base, 'old-shoot'), 'Old shoot');
  db.prepare("INSERT INTO photos (root_id, dir, name, size, mtime, flag, rating) VALUES (1, '', 'OLD_0001.NEF', 10, 1, 1, 4)").run();
  db.close();
}

const catalog = await import('./catalog');
const { writeSidecarsSoon } = await import('./jobs');
const { developProps, recipeFromSidecar } = await import('./xmp-develop');
const { writeSidecar } = await import('./xmp');
const { openEdit } = await import('./edit-wire');
const { freshRecipe, normaliseRecipe } = await import('../photo-edit/recipe');

after(() => {
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Windows keeps the open catalog locked: the temp folder is cleared later.
  }
});

const META = {
  camera: 'NIKON D850', lens: null, taken: '2026-12-01T10:00:00', iso: 400, shutter: 0.002, aperture: 1.8, focal: 85,
  width: 8256, height: 5504, orientation: 1, preview: null,
};

function photoIn(rootId, name, sidecar = null) {
  catalog.upsertPhoto(rootId, { dir: '', name, size: 100, mtime: 2, meta: META, sidecar, rating: null, label: null });
  return catalog.photos(rootId).find((p) => p.name === name);
}

async function sidecarsWritten() {
  writeSidecarsSoon();
  await new Promise((r) => setTimeout(r, 1500));
}

function edited(changes) {
  return { ...freshRecipe(), ...changes };
}

test('an L1 catalog opens with the new column, its cull as it was', () => {
  const [old] = catalog.photos(1);
  assert.equal(old.name, 'OLD_0001.NEF');
  assert.equal(old.flag, 1);
  assert.equal(old.rating, 4);
  assert.equal(old.edited, false);
  // The column the edit writer needs is there: a save marks the sidecar dirty without failing.
  const saved = catalog.saveEdits([{ id: old.id, recipe: JSON.stringify(edited({ exposure: 1 })) }]);
  assert.equal(saved.length, 1);
  assert.equal(catalog.photos(1)[0].edited, true);
});

test('the grid shows an edited thumbnail only while it shows the edit there is now (L2b)', () => {
  const folder = join(base, 'shoot-thumbs');
  mkdirSync(folder, { recursive: true });
  const root = catalog.addRoot({ path: folder, name: 'Shoot T', exclude: [], writeXmp: false, copyTo: null });
  const p = photoIn(root, 'DSC_0900.NEF');
  assert.equal(p.et, null);
  const [first] = catalog.saveEdits([{ id: p.id, recipe: JSON.stringify(edited({ exposure: 0.5 })) }]);
  // Drawn for this edit: shown.
  assert.equal(catalog.setEditedThumb(p.id, first.updatedAt), true);
  assert.equal(catalog.photos(root)[0].et, first.updatedAt);
  // The edit changes: the old thumbnail stops being shown, and one drawn for the old edit is refused.
  const [second] = catalog.saveEdits([{ id: p.id, recipe: JSON.stringify(edited({ exposure: 0.9 })) }]);
  assert.equal(catalog.photos(root)[0].et, null);
  assert.equal(catalog.setEditedThumb(p.id, first.updatedAt), false);
  assert.equal(catalog.setEditedThumb(p.id, second.updatedAt), true);
  assert.equal(catalog.photos(root)[0].et, second.updatedAt);
  // Reset: the plain one again.
  catalog.saveEdits([{ id: p.id, recipe: null }]);
  assert.equal(catalog.photos(root)[0].et, null);
  assert.equal(catalog.setEditedThumb(p.id, second.updatedAt), false);
  assert.match(catalog.editedThumbPath(p.id).file, /\.edit\.jpg$/);
});

test('edits are saved, looked up and taken off again', () => {
  const folder = join(base, 'shoot-a');
  mkdirSync(folder, { recursive: true });
  const root = catalog.addRoot({ path: folder, name: 'Shoot A', exclude: [], writeXmp: true, copyTo: null });
  const a = photoIn(root, 'DSC_0001.NEF');
  const b = photoIn(root, 'DSC_0002.NEF');
  assert.equal(catalog.edit(a.id).recipe, null);

  const recipe = JSON.stringify(edited({ exposure: 0.35 }));
  const [first] = catalog.saveEdits([{ id: a.id, recipe }]);
  const [second] = catalog.saveEdits([{ id: a.id, recipe }]);
  assert.ok(second.updatedAt > first.updatedAt, 'every save is a later time, even in the same millisecond');
  assert.deepEqual(catalog.edits([a.id, b.id]).map((e) => e.id), [a.id]);

  // A photo not in the catalog is left out of the answer, the rest saved.
  const many = catalog.saveEdits([{ id: b.id, recipe }, { id: 999_999, recipe }]);
  assert.deepEqual(many.map((e) => e.id), [b.id]);

  catalog.saveEdits([{ id: a.id, recipe: null }]);
  assert.equal(catalog.edit(a.id).recipe, null);
  assert.equal(catalog.photos(root).find((p) => p.id === a.id).edited, false);
  assert.equal(catalog.photos(root).find((p) => p.id === b.id).edited, true);
});

test('versions, lens choices and kept presets', () => {
  const folder = join(base, 'shoot-b');
  mkdirSync(folder, { recursive: true });
  const root = catalog.addRoot({ path: folder, name: 'Shoot B', exclude: [], writeXmp: true, copyTo: null });
  const p = photoIn(root, 'DSC_0100.NEF');

  const warm = catalog.addVersion(p.id, 'Warm', JSON.stringify(edited({ temp: 20 })));
  catalog.addVersion(p.id, 'Cool', JSON.stringify(edited({ temp: -20 })));
  assert.deepEqual(catalog.versions(p.id).map((v) => v.name), ['Warm', 'Cool']);
  assert.equal(catalog.updateVersion(warm.id, { name: 'Warmer' }).name, 'Warmer');
  assert.equal(catalog.deleteVersion(warm.id), true);
  assert.equal(catalog.versionCount(p.id), 1);
  assert.equal(catalog.addVersion(999_999, 'Gone', '{}'), null);

  catalog.saveLensChoice('nikon corporation|nikon d850', 'Nikon|AF-S 85mm f/1.8G', null);
  catalog.saveLensChoice('nikon corporation|nikon d850', 'Nikon|AF-S 24-70mm f/2.8E', 35);
  assert.deepEqual(catalog.lensChoices(), [{ camera: 'nikon corporation|nikon d850', lens: 'Nikon|AF-S 24-70mm f/2.8E', focal: 35 }]);
  catalog.saveLensChoice('nikon corporation|nikon d850', null, null);
  assert.deepEqual(catalog.lensChoices(), []);

  assert.equal(catalog.kept('presets'), null);
  catalog.keep('presets', JSON.stringify([{ id: 'a' }]));
  assert.deepEqual(JSON.parse(catalog.kept('presets').value), [{ id: 'a' }]);

  // Taking the folder out takes its photos' edits and versions with them.
  catalog.saveEdits([{ id: p.id, recipe: JSON.stringify(edited({ exposure: 1 })) }]);
  catalog.removeRoot(root);
  assert.equal(catalog.edit(p.id).recipe, null);
  assert.equal(catalog.versionCount(p.id), 0);
});

const LIGHTROOM = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    xmp:Rating="3"
    photoshop:DateCreated="2026-12-01T10:00:00"
    crs:ProcessVersion="11.0"
    crs:WhiteBalance="As Shot"
    crs:Exposure2012="+0.80"
    crs:Contrast2012="+20"
    crs:Highlights2012="-35"
    crs:ConvertToGrayscale="False"
    crs:HasSettings="True"/>
 </rdf:RDF>
</x:xmpmeta>
`;

test('an edit made in Lightroom arrives from the sidecar', () => {
  const recipe = recipeFromSidecar(LIGHTROOM);
  assert.ok(recipe);
  assert.equal(recipe.exposure, 0.8);
  assert.equal(recipe.contrast, 20);
  assert.equal(recipe.highlights, -35);
  assert.equal(recipe.mono, false);
  // Stars only: nothing to open.
  assert.equal(recipeFromSidecar(writeSidecar(null, { rating: 4, label: null })), null);
});

test('the edit goes into the sidecar beside Lightroom’s other settings, and comes out again', () => {
  const recipe = normaliseRecipe(edited({
    exposure: 0.35, contrast: 12, highlights: -48, vibrance: 14, mono: true,
    crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.9 }, crs: { ParametricDarks: 10 },
  }));
  const written = writeSidecar(LIGHTROOM, { rating: 3, label: 'Red' }, developProps(recipe));
  assert.match(written, /crs:Exposure2012="\+0\.35"/);
  assert.match(written, /crs:Contrast2012="\+12"/);
  assert.match(written, /crs:Highlights2012="-48"/);
  assert.match(written, /crs:ConvertToGrayscale="True"/);
  assert.match(written, /crs:HasCrop="True"/);
  assert.match(written, /crs:CropRight="0\.900000"/);
  assert.match(written, /crs:ParametricDarks="10"/);
  assert.match(written, /xmp:Label="Red"/);
  // What Virgo doesn't write is left alone.
  assert.match(written, /photoshop:DateCreated="2026-12-01T10:00:00"/);
  assert.match(written, /crs:WhiteBalance="As Shot"/);

  const back = recipeFromSidecar(written);
  assert.equal(back.exposure, 0.35);
  assert.equal(back.highlights, -48);
  assert.equal(back.vibrance, 14);
  assert.equal(back.mono, true);
  assert.equal(back.crs.ParametricDarks, 10);

  const reset = writeSidecar(written, { rating: 3, label: 'Red' }, developProps(null));
  assert.doesNotMatch(reset, /crs:Exposure2012|crs:HasSettings|crs:ParametricDarks|crs:HasCrop/);
  assert.match(reset, /crs:WhiteBalance="As Shot"/);
  assert.match(reset, /xmp:Rating="3"/);
});

test('a profile stays out of the sidecar: Virgo’s looks are its own', () => {
  const props = developProps(normaliseRecipe(edited({ crs: { CameraProfile: 'Virgo Vivid', LookAmount: 0.5 } })));
  assert.equal(props.has('CameraProfile'), false);
  assert.equal(props.has('LookAmount'), false);
  assert.equal(props.get('Exposure2012') != null, true);
});

test('point curves and lens corrections go into the sidecar as Camera Raw writes them (L2b)', () => {
  const recipe = normaliseRecipe(edited({
    crs: { ToneCurvePV2012: [0, 20, 128, 140, 255, 240], ToneCurvePV2012Red: [0, 0, 64, 80, 255, 255], LensProfileEnable: 1 },
  }));
  const props = developProps(recipe);
  assert.deepEqual(props.get('ToneCurvePV2012'), ['0, 20', '128, 140', '255, 240']);
  assert.equal(props.get('ToneCurveName2012'), 'Custom');
  assert.equal(props.get('LensProfileSetup'), 'LensDefaults');
  // No white balance: Virgo's is a shift, Camera Raw's a Kelvin.
  assert.equal(props.get('Temperature') ?? null, null);

  // Onto a self-closing description, as a fresh sidecar has.
  const fresh = writeSidecar(null, { rating: 0, label: null }, props);
  assert.match(fresh, /<crs:ToneCurvePV2012>\s*<rdf:Seq>\s*<rdf:li>0, 20<\/rdf:li>\s*<rdf:li>128, 140<\/rdf:li>\s*<rdf:li>255, 240<\/rdf:li>\s*<\/rdf:Seq>\s*<\/crs:ToneCurvePV2012>/);
  assert.match(fresh, /<\/rdf:Description>/);
  assert.match(fresh, /xmlns:crs="http:\/\/ns\.adobe\.com\/camera-raw-settings\/1\.0\/"/);
  assert.match(fresh, /crs:LensProfileEnable="1"/);
  assert.match(fresh, /crs:LensProfileSetup="LensDefaults"/);

  // Beside Lightroom's own, and read back.
  const written = writeSidecar(LIGHTROOM, { rating: 3, label: null }, props);
  assert.equal((written.match(/<crs:ToneCurvePV2012>/g) ?? []).length, 1);
  const back = recipeFromSidecar(written);
  assert.deepEqual(back.crs.ToneCurvePV2012, [0, 20, 128, 140, 255, 240]);
  assert.deepEqual(back.crs.ToneCurvePV2012Red, [0, 0, 64, 80, 255, 255]);
  assert.equal(back.crs.LensProfileEnable, 1);

  // Written again, still once; a reset takes them out.
  const again = writeSidecar(written, { rating: 3, label: null }, props);
  assert.equal((again.match(/<crs:ToneCurvePV2012>/g) ?? []).length, 1);
  const reset = writeSidecar(again, { rating: 3, label: null }, developProps(null));
  assert.doesNotMatch(reset, /ToneCurvePV2012|ToneCurveName2012|LensProfileSetup|LensProfileEnable/);
  assert.match(reset, /crs:WhiteBalance="As Shot"/);
});

test('turned photos keep their crop out of the sidecar', () => {
  const props = developProps(normaliseRecipe(edited({ turns: 1, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } })));
  assert.equal(props.get('HasCrop'), 'False');
  assert.equal(props.get('CropLeft'), null);
});

test('saving writes the sidecar; a reset takes Virgo’s settings out again', async () => {
  const folder = join(base, 'shoot-c');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'DSC_0200.NEF'), 'raw');
  writeFileSync(join(folder, 'DSC_0200.xmp'), LIGHTROOM);
  const root = catalog.addRoot({ path: folder, name: 'Shoot C', exclude: [], writeXmp: true, copyTo: null });
  const p = photoIn(root, 'DSC_0200.NEF', 'DSC_0200.xmp');

  // Never edited here: it opens with Lightroom's edit.
  const opened = await openEdit(p.id);
  assert.equal(opened.from, 'sidecar');
  assert.equal(opened.recipe.exposure, 0.8);
  assert.equal(opened.sidecar, 'DSC_0200.xmp');

  catalog.saveEdits([{ id: p.id, recipe: JSON.stringify(edited({ exposure: -1.5, contrast: 30 })) }]);
  await sidecarsWritten();
  let text = readFileSync(join(folder, 'DSC_0200.xmp'), 'utf8');
  assert.match(text, /crs:Exposure2012="-1\.50"/);
  assert.match(text, /crs:Contrast2012="\+30"/);
  assert.match(text, /photoshop:DateCreated/);
  assert.equal((await openEdit(p.id)).from, 'catalog');

  catalog.saveEdits([{ id: p.id, recipe: null }]);
  await sidecarsWritten();
  text = readFileSync(join(folder, 'DSC_0200.xmp'), 'utf8');
  assert.doesNotMatch(text, /crs:Exposure2012|crs:HasSettings/);
  // The catalog's stars (none here) and Lightroom's own settings, as they were.
  assert.match(text, /xmp:Rating="0"/);
  assert.match(text, /crs:WhiteBalance="As Shot"/);
  assert.doesNotMatch(text, /\n[ \t]*\r?\n/, 'no blank lines left where settings were');
});

test('a folder kept without sidecars keeps edits in the catalog only', async () => {
  const folder = join(base, 'shoot-d');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'DSC_0300.NEF'), 'raw');
  const root = catalog.addRoot({ path: folder, name: 'Shoot D', exclude: [], writeXmp: false, copyTo: null });
  const p = photoIn(root, 'DSC_0300.NEF');
  catalog.saveEdits([{ id: p.id, recipe: JSON.stringify(edited({ exposure: 1 })) }]);
  await sidecarsWritten();
  assert.throws(() => readFileSync(join(folder, 'DSC_0300.xmp'), 'utf8'));
  assert.equal((await openEdit(p.id)).sidecar, null);
  assert.equal(catalog.edit(p.id).recipe !== null, true);
});

test('Camera Matching: fits kept per camera, and each camera’s RAWs sampled over time', () => {
  const folder = join(base, 'cameras');
  mkdirSync(folder, { recursive: true });
  const root = catalog.addRoot({ path: folder, name: 'Cameras', exclude: [], writeXmp: false, copyTo: null });
  const preview = { offset: 10, length: 1000, width: 1616, height: 1080 };
  for (let i = 0; i < 12; i++) {
    const taken = `2026-12-${String(1 + i).padStart(2, '0')}T10:00:00`;
    catalog.upsertPhoto(root, { dir: '', name: `A7_${i}.ARW`, size: 100, mtime: 2, meta: { ...META, camera: 'Sony A7 III', taken, preview }, sidecar: null, rating: null, label: null });
  }
  // A camera's JPEGs, and a RAW with no preview, are not fitted from.
  catalog.upsertPhoto(root, { dir: '', name: 'A7_x.JPG', size: 100, mtime: 2, meta: { ...META, camera: 'Sony A7 III', preview }, sidecar: null, rating: null, label: null });
  catalog.upsertPhoto(root, { dir: '', name: 'A7_y.ARW', size: 100, mtime: 2, meta: { ...META, camera: 'Sony A7 III', preview: null }, sidecar: null, rating: null, label: null });

  const sony = catalog.camerasToFit(5).find((c) => c.name === 'Sony A7 III');
  assert.equal(sony.raws, 12);
  assert.equal(sony.sample.length, 5);
  const names = catalog.photos(root).filter((p) => sony.sample.includes(p.id)).map((p) => p.name).sort();
  // Spread over the twelve days, not the first five.
  assert.deepEqual(names, ['A7_1.ARW', 'A7_10.ARW', 'A7_3.ARW', 'A7_6.ARW', 'A7_8.ARW']);

  const fit = { v: 1, camera: 'sony|ilce-7m3', name: 'Sony A7 III', style: '', deltaE: 1.9 };
  catalog.saveCameraFit(fit.camera, '', JSON.stringify(fit));
  catalog.saveCameraFit(fit.camera, '', JSON.stringify({ ...fit, deltaE: 1.4 }));
  assert.deepEqual(catalog.cameraFits(), [{ ...fit, deltaE: 1.4 }]);
});

test('brought profiles: kept as the file came, one a name whatever its case, and forgotten', () => {
  const bytes = new TextEncoder().encode(['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1'].join('\n'));
  catalog.saveUserProfile('Teal Night', 'cube', null, 'teal.cube', bytes);
  catalog.saveUserProfile('My Chart', 'dcp', 'Sony ILCE-7M3', 'chart.dcp', new Uint8Array([1, 2, 3]));
  assert.deepEqual(catalog.userProfiles().map((p) => [p.name, p.kind, p.camera, p.fileName, p.size]), [
    ['My Chart', 'dcp', 'Sony ILCE-7M3', 'chart.dcp', 3],
    ['Teal Night', 'cube', null, 'teal.cube', bytes.length],
  ]);
  assert.deepEqual([...catalog.userProfileFile('teal night')], [...bytes]);
  // The same name again replaces it, taking the new spelling.
  catalog.saveUserProfile('TEAL NIGHT', 'cube', null, 'teal2.cube', bytes);
  assert.deepEqual(catalog.userProfiles().map((p) => [p.name, p.fileName]), [['My Chart', 'chart.dcp'], ['TEAL NIGHT', 'teal2.cube']]);
  assert.equal(catalog.removeUserProfile('my chart'), true);
  assert.equal(catalog.removeUserProfile('my chart'), false);
  assert.equal(catalog.userProfileFile('My Chart'), null);
  assert.deepEqual(catalog.userProfiles().map((p) => p.name), ['TEAL NIGHT']);
});
