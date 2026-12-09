/**
 * The Library's catalog: which folders are in it, every photo in them, and
 * the cull (flags, stars, labels). One SQLite file in the app's data folder,
 * through the SQLite built into the Node the desktop app ships, so it needs
 * no network and no native module.
 *
 * The photos themselves are never copied, moved or written to. The catalog
 * points at them; a folder on a drive that is not plugged in keeps its photos
 * and its cull, and they come back when the drive does.
 *
 * Server-only: the app's local server is the one process that opens it.
 */
import { join, sep } from 'node:path';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import type { Flag, LibraryFolder, LibraryPhoto, PhotoChange } from './types';
import type { RawMeta } from './raw-meta';

type SqlValue = string | number | bigint | null | Uint8Array;
type Row = Record<string, SqlValue>;

interface Statement {
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlValue[]): Row | undefined;
  all(...params: SqlValue[]): Row[];
}

interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}

const IDENTIFIER = 'ph.virgo.desktop';

/** A folder under `base`. */
function under(base: string, ...parts: string[]): string {
  return [base.replace(/[\\/]+$/, ''), ...parts].join(sep);
}

/** The app's own data folder; VIRGO_LIBRARY_DIR in development. */
export function libraryDir(): string {
  if (process.env.VIRGO_LIBRARY_DIR) return process.env.VIRGO_LIBRARY_DIR;
  // The environment first, and homedir() only as a last resort. Next's file
  // tracer (nft) works out homedir() at build time, follows the thumbnail
  // folder below it into the build machine's own AppData and walks it; it
  // failed the build on a socket there, and hangs on a large one. A value
  // from the environment it cannot know, so it leaves the path alone.
  const home = process.env.USERPROFILE || process.env.HOME || homedir();
  if (process.platform === 'win32') {
    return under(process.env.LOCALAPPDATA || under(home, 'AppData', 'Local'), IDENTIFIER, 'library');
  }
  if (process.platform === 'darwin') return under(home, 'Library', 'Application Support', IDENTIFIER, 'library');
  return under(process.env.XDG_DATA_HOME || under(home, '.local', 'share'), IDENTIFIER, 'library');
}

/** Where a photo's grid thumbnail is kept: 256 folders, so none holds 12,000 files. */
export function thumbPath(id: number): { dir: string; file: string } {
  const dir = join(libraryDir(), 'thumbs', (id % 256).toString(16).padStart(2, '0'));
  return { dir, file: join(dir, `${id}.jpg`) };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS roots (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  exclude TEXT NOT NULL DEFAULT '[]',
  write_xmp INTEGER NOT NULL DEFAULT 1,
  copy_to TEXT,
  added_at INTEGER NOT NULL,
  scanned_at INTEGER
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
  dir TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  camera TEXT, lens TEXT, taken TEXT,
  iso REAL, shutter REAL, aperture REAL, focal REAL,
  width INTEGER, height INTEGER,
  orientation INTEGER NOT NULL DEFAULT 1,
  preview_offset INTEGER, preview_length INTEGER, preview_width INTEGER, preview_height INTEGER,
  flag INTEGER NOT NULL DEFAULT 0,
  rating INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  sidecar TEXT,
  xmp_dirty INTEGER NOT NULL DEFAULT 0,
  thumb INTEGER NOT NULL DEFAULT 0,
  missing INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, dir, name)
);
CREATE INDEX IF NOT EXISTS photos_by_time ON photos (root_id, taken, name);
CREATE INDEX IF NOT EXISTS photos_dirty ON photos (xmp_dirty) WHERE xmp_dirty = 1;
CREATE INDEX IF NOT EXISTS photos_unthumbed ON photos (thumb) WHERE thumb = 0;
`;

const VERSION = 1;

interface Held {
  db: Database;
  statements: Map<string, Statement>;
}

const holder = globalThis as unknown as { __virgoLibraryCatalog?: Held };

function held(): Held {
  if (holder.__virgoLibraryCatalog) return holder.__virgoLibraryCatalog;
  const dir = libraryDir();
  mkdirSync(dir, { recursive: true });
  // Through getBuiltinModule, as native-finder.ts loads its runtime: the web
  // image's bundler never sees a module it cannot resolve.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as {
    DatabaseSync: new (path: string) => Database;
  };
  const db = new DatabaseSync(join(dir, 'catalog.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${VERSION}`);
  holder.__virgoLibraryCatalog = { db, statements: new Map() };
  return holder.__virgoLibraryCatalog;
}

function sql(text: string): Statement {
  const h = held();
  let s = h.statements.get(text);
  if (!s) {
    s = h.db.prepare(text);
    h.statements.set(text, s);
  }
  return s;
}

/** Runs `work` in one transaction: thousands of writes in one go, not thousands of syncs. */
export function transaction<T>(work: () => T): T {
  const { db } = held();
  db.exec('BEGIN');
  try {
    const out = work();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------------------------------------------------------------- roots

export interface RootRow {
  id: number;
  path: string;
  name: string;
  exclude: string[];
  writeXmp: boolean;
  copyTo: string | null;
  scannedAt: number | null;
}

function toRoot(r: Row): RootRow {
  let exclude: string[] = [];
  try {
    exclude = JSON.parse(String(r.exclude));
  } catch {
    exclude = [];
  }
  return {
    id: Number(r.id),
    path: String(r.path),
    name: String(r.name),
    exclude,
    writeXmp: r.write_xmp === 1,
    copyTo: r.copy_to == null ? null : String(r.copy_to),
    scannedAt: r.scanned_at == null ? null : Number(r.scanned_at),
  };
}

export function roots(): RootRow[] {
  return sql('SELECT * FROM roots ORDER BY added_at DESC').all().map(toRoot);
}

export function rootById(id: number): RootRow | null {
  const r = sql('SELECT * FROM roots WHERE id = ?').get(id);
  return r ? toRoot(r) : null;
}

export function rootByPath(path: string): RootRow | null {
  const r = sql('SELECT * FROM roots WHERE path = ?').get(path);
  return r ? toRoot(r) : null;
}

export function addRoot(input: { path: string; name: string; exclude: string[]; writeXmp: boolean; copyTo: string | null }): number {
  const r = sql(
    'INSERT INTO roots (path, name, exclude, write_xmp, copy_to, added_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(input.path, input.name, JSON.stringify(input.exclude), input.writeXmp ? 1 : 0, input.copyTo, Date.now());
  return Number(r.lastInsertRowid);
}

export function setRootScanned(id: number): void {
  sql('UPDATE roots SET scanned_at = ? WHERE id = ?').run(Date.now(), id);
}

/**
 * Takes a folder out of the library. Its files are not touched. Returns the
 * ids its photos had, whose thumbnails can go. Ids are never reused
 * (AUTOINCREMENT), so a thumbnail left behind could not show as another photo.
 */
export function removeRoot(id: number): number[] {
  const ids = sql('SELECT id FROM photos WHERE root_id = ?').all(id).map((r) => Number(r.id));
  transaction(() => {
    sql('DELETE FROM photos WHERE root_id = ?').run(id);
    sql('DELETE FROM roots WHERE id = ?').run(id);
  });
  return ids;
}

export function rootCounts(id: number): { count: number; folders: LibraryFolder[] } {
  const folders = sql(
    'SELECT dir, COUNT(*) AS n FROM photos WHERE root_id = ? AND missing = 0 GROUP BY dir ORDER BY dir',
  )
    .all(id)
    .map((r) => ({ dir: String(r.dir), count: Number(r.n) }));
  return { count: folders.reduce((n, f) => n + f.count, 0), folders };
}

// ---------------------------------------------------------------- photos

export interface KnownFile {
  id: number;
  dir: string;
  name: string;
  size: number;
  mtime: number;
  missing: boolean;
}

export function knownFiles(rootId: number): KnownFile[] {
  return sql('SELECT id, dir, name, size, mtime, missing FROM photos WHERE root_id = ?')
    .all(rootId)
    .map((r) => ({
      id: Number(r.id),
      dir: String(r.dir),
      name: String(r.name),
      size: Number(r.size),
      mtime: Number(r.mtime),
      missing: r.missing === 1,
    }));
}

export interface IndexedFile {
  dir: string;
  name: string;
  size: number;
  mtime: number;
  meta: RawMeta;
  sidecar: string | null;
  rating: number | null;
  label: string | null;
}

/**
 * Adds a photo, or refreshes one whose file changed. A changed file keeps its
 * cull, and loses its thumbnail, which is of the old file.
 */
export function upsertPhoto(rootId: number, f: IndexedFile): void {
  const m = f.meta;
  const p = m.preview;
  const flag = f.rating === -1 ? -1 : 0;
  const rating = f.rating != null && f.rating > 0 ? f.rating : 0;
  sql(`INSERT INTO photos (root_id, dir, name, size, mtime, camera, lens, taken, iso, shutter, aperture, focal,
      width, height, orientation, preview_offset, preview_length, preview_width, preview_height,
      flag, rating, label, sidecar)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (root_id, dir, name) DO UPDATE SET
      size = excluded.size, mtime = excluded.mtime, camera = excluded.camera, lens = excluded.lens,
      taken = excluded.taken, iso = excluded.iso, shutter = excluded.shutter, aperture = excluded.aperture,
      focal = excluded.focal, width = excluded.width, height = excluded.height, orientation = excluded.orientation,
      preview_offset = excluded.preview_offset, preview_length = excluded.preview_length,
      preview_width = excluded.preview_width, preview_height = excluded.preview_height,
      thumb = 0, missing = 0`).run(
    rootId, f.dir, f.name, f.size, f.mtime, m.camera, m.lens, m.taken, m.iso, m.shutter, m.aperture, m.focal,
    m.width, m.height, m.orientation, p?.offset ?? null, p?.length ?? null, p?.width ?? null, p?.height ?? null,
    flag, rating, f.label, f.sidecar,
  );
}

export function setMissing(ids: number[], missing: boolean): void {
  for (const chunk of chunks(ids)) {
    sql(`UPDATE photos SET missing = ? WHERE id IN (${chunk.map(() => '?').join(',')})`).run(missing ? 1 : 0, ...chunk);
  }
}

function chunks<T>(items: T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const PHOTO_COLUMNS = `id, root_id, dir, name, size, mtime, taken, camera, lens, iso, shutter, aperture, focal,
  width, height, orientation, preview_width, preview_height, flag, rating, label, thumb, missing`;

function toPhoto(r: Row): LibraryPhoto {
  const turned = Number(r.orientation) >= 5;
  const num = (v: SqlValue) => (v == null ? null : Number(v));
  return {
    id: Number(r.id),
    root: Number(r.root_id),
    dir: String(r.dir),
    name: String(r.name),
    size: Number(r.size),
    v: Number(r.mtime),
    taken: r.taken == null ? null : String(r.taken),
    camera: r.camera == null ? null : String(r.camera),
    lens: r.lens == null ? null : String(r.lens),
    iso: num(r.iso),
    shutter: num(r.shutter),
    aperture: num(r.aperture),
    focal: num(r.focal),
    width: num(turned ? r.height : r.width),
    height: num(turned ? r.width : r.height),
    pw: num(turned ? r.preview_height : r.preview_width),
    ph: num(turned ? r.preview_width : r.preview_height),
    flag: Number(r.flag) as Flag,
    rating: Number(r.rating),
    label: r.label == null ? null : String(r.label),
    thumb: r.thumb === 1,
    missing: r.missing === 1,
  };
}

/** Every photo in a folder, or in the whole library, in the order they were taken. */
export function photos(rootId: number | null): LibraryPhoto[] {
  const order = "ORDER BY COALESCE(taken, '9999'), name";
  const rows = rootId == null
    ? sql(`SELECT ${PHOTO_COLUMNS} FROM photos ${order}`).all()
    : sql(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE root_id = ? ${order}`).all(rootId);
  return rows.map(toPhoto);
}

export interface PhotoFile {
  id: number;
  path: string;
  rootId: number;
  dir: string;
  name: string;
  size: number;
  mtime: number;
  orientation: number;
  preview: { offset: number; length: number } | null;
}

export function photoFile(id: number): PhotoFile | null {
  const r = sql(`SELECT p.id, p.root_id, p.dir, p.name, p.size, p.mtime, p.orientation, p.preview_offset, p.preview_length, r.path
    FROM photos p JOIN roots r ON r.id = p.root_id WHERE p.id = ?`).get(id);
  if (!r) return null;
  const dir = String(r.dir);
  return {
    id: Number(r.id),
    path: join(String(r.path), ...(dir ? dir.split('/') : []), String(r.name)),
    rootId: Number(r.root_id),
    dir,
    name: String(r.name),
    size: Number(r.size),
    mtime: Number(r.mtime),
    orientation: Number(r.orientation),
    preview:
      r.preview_offset == null || r.preview_length == null
        ? null
        : { offset: Number(r.preview_offset), length: Number(r.preview_length) },
  };
}

/** Applies a cull to many photos at once; their sidecars are written after. */
export function changePhotos(change: PhotoChange): number {
  let changed = 0;
  transaction(() => {
    for (const chunk of chunks(change.ids)) {
      const marks = chunk.map(() => '?').join(',');
      const sets: string[] = [];
      const values: SqlValue[] = [];
      if (change.flag !== undefined) {
        sets.push('flag = ?');
        values.push(change.flag);
      }
      if (change.rating !== undefined) {
        sets.push('rating = ?');
        values.push(change.rating);
      }
      if (change.label !== undefined) {
        sets.push('label = ?');
        values.push(change.label);
      }
      if (!sets.length) return;
      // Stars and labels go to the sidecar. Picks stay in the catalog (XMP has
      // no pick), except a reject, which Lightroom and Bridge write as Rating -1:
      // so a flag change touches the sidecar only to or from a reject. In an
      // UPDATE, `flag` on the right is the value before this change.
      let dirty = '1';
      if (change.rating === undefined && change.label === undefined) {
        dirty = 'CASE WHEN flag = -1 OR ? = -1 THEN 1 ELSE xmp_dirty END';
        values.push(change.flag ?? 0);
      }
      const r = held().db
        .prepare(`UPDATE photos SET ${sets.join(', ')}, xmp_dirty = ${dirty} WHERE id IN (${marks})`)
        .run(...values, ...chunk);
      changed += Number(r.changes);
    }
  });
  return changed;
}

export interface DirtySidecar {
  id: number;
  rootPath: string;
  dir: string;
  name: string;
  sidecar: string | null;
  flag: Flag;
  rating: number;
  label: string | null;
}

/**
 * Photos whose stars or label changed since their sidecar was last written,
 * leaving out folders whose drive is not connected: theirs wait for it.
 */
export function dirtySidecars(limit = 200, offlineRoots: number[] = []): DirtySidecar[] {
  const skip = offlineRoots.length ? `AND p.root_id NOT IN (${offlineRoots.map(() => '?').join(',')})` : '';
  return sql(`SELECT p.id, p.dir, p.name, p.sidecar, p.flag, p.rating, p.label, r.path, r.write_xmp
    FROM photos p JOIN roots r ON r.id = p.root_id WHERE p.xmp_dirty = 1 ${skip} LIMIT ?`)
    .all(...offlineRoots, limit)
    .filter((r) => {
      // A folder that keeps sidecars off is never written to: settle it here.
      if (r.write_xmp === 1) return true;
      sql('UPDATE photos SET xmp_dirty = 0 WHERE id = ?').run(r.id);
      return false;
    })
    .map((r) => ({
      id: Number(r.id),
      rootPath: String(r.path),
      dir: String(r.dir),
      name: String(r.name),
      sidecar: r.sidecar == null ? null : String(r.sidecar),
      flag: Number(r.flag) as Flag,
      rating: Number(r.rating),
      label: r.label == null ? null : String(r.label),
    }));
}

export function sidecarWritten(id: number, sidecar: string | null): void {
  sql('UPDATE photos SET xmp_dirty = 0, sidecar = ? WHERE id = ?').run(sidecar, id);
}

export function sidecarFailed(id: number): void {
  // Left dirty would retry forever against a read-only card: give up on this one.
  sql('UPDATE photos SET xmp_dirty = 0 WHERE id = ?').run(id);
}

export function setThumb(id: number, made: boolean): void {
  sql('UPDATE photos SET thumb = ? WHERE id = ?').run(made ? 1 : 0, id);
}

/** Photos in these folders still waiting for a thumbnail. */
export function thumbsLeft(rootIds: number[]): number {
  if (!rootIds.length) return 0;
  const r = sql(`SELECT COUNT(*) AS n FROM photos
    WHERE thumb = 0 AND missing = 0 AND preview_offset IS NOT NULL
      AND root_id IN (${rootIds.map(() => '?').join(',')})`).get(...rootIds);
  return Number(r?.n ?? 0);
}
