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
import type {
  Flag, LibraryFolder, LibraryPhoto, LibrarySend, NewSend, PhotoChange, SendChange, SendItem, SendItemChange, SendItemState,
} from './types';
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

/** The same thumbnail with the photo's edit on it (L2b), beside the plain one. */
export function editedThumbPath(id: number): { dir: string; file: string } {
  const { dir } = thumbPath(id);
  return { dir, file: join(dir, `${id}.edit.jpg`) };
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
  xmp_develop INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, dir, name)
);
CREATE INDEX IF NOT EXISTS photos_by_time ON photos (root_id, taken, name);
CREATE INDEX IF NOT EXISTS photos_dirty ON photos (xmp_dirty) WHERE xmp_dirty = 1;
CREATE INDEX IF NOT EXISTS photos_unthumbed ON photos (thumb) WHERE thumb = 0;
CREATE TABLE IF NOT EXISTS edits (
  photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
  recipe TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  -- The updated_at its edited grid thumbnail was made for (L2b).
  thumb_for INTEGER
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  recipe TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_by_photo ON versions (photo_id, id);
CREATE TABLE IF NOT EXISTS lens_choices (
  camera TEXT PRIMARY KEY,
  lens TEXT NOT NULL,
  focal REAL,
  chosen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kept (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  saved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account TEXT NOT NULL,
  album_id TEXT,
  album_name TEXT NOT NULL,
  workspace_id TEXT,
  workspace_name TEXT,
  new_album INTEGER NOT NULL DEFAULT 0,
  long_edge INTEGER,
  quality INTEGER NOT NULL,
  sections INTEGER NOT NULL DEFAULT 0,
  section_ids TEXT NOT NULL DEFAULT '{}',
  paused INTEGER NOT NULL DEFAULT 0,
  problem TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS send_items (
  send_id INTEGER NOT NULL REFERENCES sends(id) ON DELETE CASCADE,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  section TEXT,
  state TEXT NOT NULL DEFAULT 'waiting',
  error TEXT,
  sent_key TEXT,
  bytes INTEGER,
  sent_at INTEGER,
  PRIMARY KEY (send_id, photo_id)
);
CREATE INDEX IF NOT EXISTS send_items_waiting ON send_items (send_id, state, position);
`;

/**
 * 1: L1, the cull. 2: L2a, edits, versions, lens choices, the presets kept
 * for offline, and xmp_develop (the sidecar holds develop settings Virgo
 * wrote, so a reset knows to take them out again). 3: L2b, edits.thumb_for
 * (which edit the grid's edited thumbnail shows). 4: L3, sends and
 * send_items (Send to Virgo's queue, kept so it survives quitting).
 */
const VERSION = 4;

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
  // A catalog from L1 has its photos table already, without the column the
  // schema below now makes: add it first, while nothing else has changed.
  const columns = db.prepare("SELECT name FROM pragma_table_info('photos')").all().map((r) => String(r.name));
  if (columns.length && !columns.includes('xmp_develop')) {
    db.exec('ALTER TABLE photos ADD COLUMN xmp_develop INTEGER NOT NULL DEFAULT 0');
  }
  // And one from L2a has edits without thumb_for.
  const editColumns = db.prepare("SELECT name FROM pragma_table_info('edits')").all().map((r) => String(r.name));
  if (editColumns.length && !editColumns.includes('thumb_for')) db.exec('ALTER TABLE edits ADD COLUMN thumb_for INTEGER');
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
  width, height, orientation, preview_width, preview_height, flag, rating, label, thumb, missing,
  EXISTS (SELECT 1 FROM edits e WHERE e.photo_id = photos.id) AS edited,
  (SELECT e.updated_at FROM edits e WHERE e.photo_id = photos.id AND e.thumb_for = e.updated_at) AS et`;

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
    edited: Number(r.edited) === 1,
    et: num(r.et),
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
  /** The sidecar's name on disk, when there is one. */
  sidecar: string | null;
  /** The folder was added with "Write .xmp files" on. */
  writeXmp: boolean;
}

export function photoFile(id: number): PhotoFile | null {
  const r = sql(`SELECT p.id, p.root_id, p.dir, p.name, p.size, p.mtime, p.orientation, p.preview_offset, p.preview_length,
      p.sidecar, r.path, r.write_xmp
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
    sidecar: r.sidecar == null ? null : String(r.sidecar),
    writeXmp: r.write_xmp === 1,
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
  /** The photo's edit as stored (JSON), or null for none. */
  recipe: string | null;
  /** When the edit was saved, to tell whether it changed while the sidecar was written. */
  editAt: number;
  /** The sidecar holds develop settings Virgo wrote. */
  xmpDevelop: boolean;
}

/**
 * Photos whose stars, label or edit changed since their sidecar was last
 * written, leaving out folders whose drive is not connected: theirs wait for it.
 */
export function dirtySidecars(limit = 200, offlineRoots: number[] = []): DirtySidecar[] {
  const skip = offlineRoots.length ? `AND p.root_id NOT IN (${offlineRoots.map(() => '?').join(',')})` : '';
  return sql(`SELECT p.id, p.dir, p.name, p.sidecar, p.flag, p.rating, p.label, p.xmp_develop, r.path, r.write_xmp,
      e.recipe, e.updated_at AS edit_at
    FROM photos p JOIN roots r ON r.id = p.root_id LEFT JOIN edits e ON e.photo_id = p.id
    WHERE p.xmp_dirty = 1 ${skip} LIMIT ?`)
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
      recipe: r.recipe == null ? null : String(r.recipe),
      editAt: Number(r.edit_at ?? 0),
      xmpDevelop: r.xmp_develop === 1,
    }));
}

/**
 * The sidecar now says what the catalog does. An edit saved while it was
 * being written leaves the photo dirty, for the next round to write.
 */
export function sidecarWritten(id: number, sidecar: string | null, develop?: { editAt: number; written: boolean }): void {
  if (!develop) {
    sql('UPDATE photos SET xmp_dirty = 0, sidecar = ? WHERE id = ?').run(sidecar, id);
    return;
  }
  sql(`UPDATE photos SET sidecar = ?, xmp_develop = ?,
      xmp_dirty = CASE WHEN COALESCE((SELECT updated_at FROM edits WHERE photo_id = ?), 0) = ? THEN 0 ELSE 1 END
    WHERE id = ?`).run(sidecar, develop.written ? 1 : 0, id, develop.editAt, id);
}

export function sidecarFailed(id: number): void {
  // Left dirty would retry forever against a read-only card: give up on this one.
  sql('UPDATE photos SET xmp_dirty = 0 WHERE id = ?').run(id);
}

export function setThumb(id: number, made: boolean): void {
  sql('UPDATE photos SET thumb = ? WHERE id = ?').run(made ? 1 : 0, id);
}

// ---------------------------------------------------------------- edits (L2a)

/**
 * A local photo's edit: the editor's recipe, as JSON, never looked inside
 * here. Edits change only the catalog and the sidecar; the RAW is never
 * written to.
 */
export interface StoredEdit {
  id: number;
  recipe: string | null;
  updatedAt: number | null;
}

export function edit(id: number): StoredEdit {
  const r = sql('SELECT recipe, updated_at FROM edits WHERE photo_id = ?').get(id);
  return { id, recipe: r ? String(r.recipe) : null, updatedAt: r ? Number(r.updated_at) : null };
}

/** The photos among `ids` that have an edit, with it. */
export function edits(ids: number[]): StoredEdit[] {
  const out: StoredEdit[] = [];
  for (const chunk of chunks(ids)) {
    const rows = sql(`SELECT photo_id, recipe, updated_at FROM edits WHERE photo_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk);
    for (const r of rows) out.push({ id: Number(r.photo_id), recipe: String(r.recipe), updatedAt: Number(r.updated_at) });
  }
  return out;
}

/**
 * Saves (or, with null, removes) each photo's edit, and marks its sidecar to
 * be written. Photos no longer in the catalog are left out of the answer.
 */
export function saveEdits(items: { id: number; recipe: string | null }[]): StoredEdit[] {
  const saved: StoredEdit[] = [];
  transaction(() => {
    for (const item of items) {
      if (!sql('SELECT 1 FROM photos WHERE id = ?').get(item.id)) continue;
      // Never the same millisecond twice for one photo: sidecarWritten compares it.
      const was = edit(item.id).updatedAt ?? 0;
      const at = Math.max(Date.now(), was + 1);
      if (item.recipe == null) sql('DELETE FROM edits WHERE photo_id = ?').run(item.id);
      else {
        sql(`INSERT INTO edits (photo_id, recipe, updated_at) VALUES (?, ?, ?)
          ON CONFLICT (photo_id) DO UPDATE SET recipe = excluded.recipe, updated_at = excluded.updated_at`).run(item.id, item.recipe, at);
      }
      sql('UPDATE photos SET xmp_dirty = 1 WHERE id = ?').run(item.id);
      saved.push({ id: item.id, recipe: item.recipe, updatedAt: item.recipe == null ? null : at });
    }
  });
  return saved;
}

/**
 * Marks the edited grid thumbnail as showing the edit saved at `updatedAt`;
 * false when the edit has changed since (or gone), and the thumbnail is stale.
 */
export function setEditedThumb(id: number, updatedAt: number): boolean {
  return Number(sql('UPDATE edits SET thumb_for = ? WHERE photo_id = ? AND updated_at = ?').run(updatedAt, id, updatedAt).changes) > 0;
}

export interface StoredVersion {
  id: number;
  photoId: number;
  name: string;
  recipe: string;
  createdAt: number;
  updatedAt: number;
}

function toVersion(r: Row): StoredVersion {
  return {
    id: Number(r.id),
    photoId: Number(r.photo_id),
    name: String(r.name),
    recipe: String(r.recipe),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

/** A photo's saved versions, oldest first. */
export function versions(photoId: number): StoredVersion[] {
  return sql('SELECT * FROM versions WHERE photo_id = ? ORDER BY id').all(photoId).map(toVersion);
}

export function versionCount(photoId: number): number {
  return Number(sql('SELECT COUNT(*) AS n FROM versions WHERE photo_id = ?').get(photoId)?.n ?? 0);
}

export function addVersion(photoId: number, name: string, recipe: string): StoredVersion | null {
  if (!sql('SELECT 1 FROM photos WHERE id = ?').get(photoId)) return null;
  const now = Date.now();
  const r = sql('INSERT INTO versions (photo_id, name, recipe, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(photoId, name, recipe, now, now);
  return toVersion(sql('SELECT * FROM versions WHERE id = ?').get(Number(r.lastInsertRowid))!);
}

export function updateVersion(id: number, changes: { name?: string; recipe?: string }): StoredVersion | null {
  const r = sql('SELECT * FROM versions WHERE id = ?').get(id);
  if (!r) return null;
  const was = toVersion(r);
  sql('UPDATE versions SET name = ?, recipe = ?, updated_at = ? WHERE id = ?').run(
    changes.name ?? was.name, changes.recipe ?? was.recipe, Date.now(), id,
  );
  return toVersion(sql('SELECT * FROM versions WHERE id = ?').get(id)!);
}

export function deleteVersion(id: number): boolean {
  return Number(sql('DELETE FROM versions WHERE id = ?').run(id).changes) > 0;
}

/** The lens chosen for each camera whose photos don't say which lens took them. */
export function lensChoices(): { camera: string; lens: string; focal: number | null }[] {
  return sql('SELECT camera, lens, focal FROM lens_choices ORDER BY chosen_at DESC').all().map((r) => ({
    camera: String(r.camera),
    lens: String(r.lens),
    focal: r.focal == null ? null : Number(r.focal),
  }));
}

export function saveLensChoice(camera: string, lens: string | null, focal: number | null): void {
  if (lens == null) sql('DELETE FROM lens_choices WHERE camera = ?').run(camera);
  else {
    sql(`INSERT INTO lens_choices (camera, lens, focal, chosen_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (camera) DO UPDATE SET lens = excluded.lens, focal = excluded.focal, chosen_at = excluded.chosen_at`).run(camera, lens, focal, Date.now());
  }
}

/** Something kept for offline under a name (the presets, as Virgo last sent them), as JSON. */
export function kept(name: string): { value: string; savedAt: number } | null {
  const r = sql('SELECT value, saved_at FROM kept WHERE name = ?').get(name);
  return r ? { value: String(r.value), savedAt: Number(r.saved_at) } : null;
}

export function keep(name: string, value: string): void {
  sql(`INSERT INTO kept (name, value, saved_at) VALUES (?, ?, ?)
    ON CONFLICT (name) DO UPDATE SET value = excluded.value, saved_at = excluded.saved_at`).run(name, value, Date.now());
}

/** Photos in these folders still waiting for a thumbnail. */
export function thumbsLeft(rootIds: number[]): number {
  if (!rootIds.length) return 0;
  const r = sql(`SELECT COUNT(*) AS n FROM photos
    WHERE thumb = 0 AND missing = 0 AND preview_offset IS NOT NULL
      AND root_id IN (${rootIds.map(() => '?').join(',')})`).get(...rootIds);
  return Number(r?.n ?? 0);
}

// ---------------------------------------------------------------- sending (L3)

/** Finished sends kept for the list after they are done. */
const FINISHED_KEPT = 10;

function toSend(r: Row): LibrarySend {
  let sectionIds: Record<string, string> = {};
  try {
    sectionIds = JSON.parse(String(r.section_ids)) as Record<string, string>;
  } catch {
    // Unreadable: the sections are looked up again.
  }
  return {
    id: Number(r.id),
    account: String(r.account),
    albumId: r.album_id == null ? null : String(r.album_id),
    albumName: String(r.album_name),
    workspaceId: r.workspace_id == null ? null : String(r.workspace_id),
    workspaceName: r.workspace_name == null ? null : String(r.workspace_name),
    newAlbum: Number(r.new_album) === 1,
    longEdge: r.long_edge == null ? null : Number(r.long_edge),
    quality: Number(r.quality),
    sections: Number(r.sections) === 1,
    sectionIds,
    paused: Number(r.paused) === 1,
    problem: r.problem == null ? null : String(r.problem),
    createdAt: Number(r.created_at),
    finishedAt: r.finished_at == null ? null : Number(r.finished_at),
    total: Number(r.total ?? 0),
    sent: Number(r.sent ?? 0),
    failed: Number(r.failed ?? 0),
    skipped: Number(r.skipped ?? 0),
    waiting: Number(r.waiting ?? 0),
    bytes: Number(r.sent_bytes ?? 0),
  };
}

const SEND_COLUMNS = `s.*,
  (SELECT count(*) FROM send_items i WHERE i.send_id = s.id) AS total,
  (SELECT count(*) FROM send_items i WHERE i.send_id = s.id AND i.state = 'sent') AS sent,
  (SELECT count(*) FROM send_items i WHERE i.send_id = s.id AND i.state = 'failed') AS failed,
  (SELECT count(*) FROM send_items i WHERE i.send_id = s.id AND i.state = 'skipped') AS skipped,
  (SELECT count(*) FROM send_items i WHERE i.send_id = s.id AND i.state = 'waiting') AS waiting,
  (SELECT coalesce(sum(i.bytes), 0) FROM send_items i WHERE i.send_id = s.id AND i.state = 'sent') AS sent_bytes`;

/** Every send still going, then the latest finished ones; oldest first within each. */
export function sends(): LibrarySend[] {
  const going = sql(`SELECT ${SEND_COLUMNS} FROM sends s WHERE s.finished_at IS NULL ORDER BY s.id`).all().map(toSend);
  const done = sql(`SELECT ${SEND_COLUMNS} FROM sends s WHERE s.finished_at IS NOT NULL ORDER BY s.finished_at DESC LIMIT ?`).all(FINISHED_KEPT).map(toSend);
  return [...going, ...done.reverse()];
}

export function sendById(id: number): LibrarySend | null {
  const r = sql(`SELECT ${SEND_COLUMNS} FROM sends s WHERE s.id = ?`).get(id);
  return r ? toSend(r) : null;
}

/** Queues a send; photos no longer in the catalog are left out. Null when none are left. */
export function createSend(input: NewSend): LibrarySend | null {
  const id = transaction(() => {
    const made = sql(`INSERT INTO sends (account, album_id, album_name, workspace_id, workspace_name, new_album, long_edge, quality, sections, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      input.account, input.albumId, input.albumName, input.workspaceId, input.workspaceName,
      input.albumId ? 0 : 1, input.longEdge, input.quality, input.sections ? 1 : 0, Date.now(),
    );
    const sendId = Number(made.lastInsertRowid);
    let position = 0;
    for (const photo of input.photos) {
      if (!sql('SELECT 1 FROM photos WHERE id = ?').get(photo.id)) continue;
      sql('INSERT OR IGNORE INTO send_items (send_id, photo_id, position, section) VALUES (?, ?, ?, ?)').run(sendId, photo.id, position++, photo.section);
    }
    if (position === 0) {
      sql('DELETE FROM sends WHERE id = ?').run(sendId);
      return null;
    }
    return sendId;
  });
  return id == null ? null : sendById(id);
}

export function changeSend(id: number, change: SendChange): LibrarySend | null {
  if (change.paused !== undefined) sql('UPDATE sends SET paused = ? WHERE id = ?').run(change.paused ? 1 : 0, id);
  if (change.albumId !== undefined) sql('UPDATE sends SET album_id = ? WHERE id = ?').run(change.albumId, id);
  if (change.problem !== undefined) sql('UPDATE sends SET problem = ? WHERE id = ?').run(change.problem, id);
  if (change.sectionIds !== undefined) sql('UPDATE sends SET section_ids = ? WHERE id = ?').run(JSON.stringify(change.sectionIds), id);
  return sendById(id);
}

/** Cancels a send. What it already sent stays in the album. */
export function removeSend(id: number): boolean {
  return Number(sql('DELETE FROM sends WHERE id = ?').run(id).changes) > 0;
}

function toSendItem(r: Row): SendItem {
  return {
    sendId: Number(r.send_id),
    photoId: Number(r.photo_id),
    position: Number(r.position),
    section: r.section == null ? null : String(r.section),
    state: String(r.state) as SendItemState,
    error: r.error == null ? null : String(r.error),
    key: r.sent_key == null ? null : String(r.sent_key),
    bytes: r.bytes == null ? null : Number(r.bytes),
    sentAt: r.sent_at == null ? null : Number(r.sent_at),
    name: String(r.name),
    dir: String(r.dir),
    root: Number(r.root_id),
    v: Number(r.mtime),
    et: r.et == null ? null : Number(r.et),
    thumb: Number(r.thumb) === 1,
    missing: Number(r.missing) === 1,
    taken: r.taken == null ? null : String(r.taken),
    camera: r.camera == null ? null : String(r.camera),
    lens: r.lens == null ? null : String(r.lens),
    iso: r.iso == null ? null : Number(r.iso),
    shutter: r.shutter == null ? null : Number(r.shutter),
    aperture: r.aperture == null ? null : Number(r.aperture),
    focal: r.focal == null ? null : Number(r.focal),
  };
}

const ITEM_COLUMNS = `i.*, p.name, p.dir, p.root_id, p.mtime, p.thumb, p.missing,
  p.taken, p.camera, p.lens, p.iso, p.shutter, p.aperture, p.focal,
  (SELECT e.thumb_for FROM edits e WHERE e.photo_id = p.id AND e.thumb_for = e.updated_at) AS et`;

/**
 * A send's photos in one state: waiting ones in the order they go, the rest
 * newest first. `after` skips waiting ones up to that position.
 */
export function sendItems(sendId: number, state: SendItemState, limit = 50, after = -1): SendItem[] {
  if (state === 'waiting') {
    return sql(`SELECT ${ITEM_COLUMNS} FROM send_items i JOIN photos p ON p.id = i.photo_id
      WHERE i.send_id = ? AND i.state = 'waiting' AND i.position > ? ORDER BY i.position LIMIT ?`).all(sendId, after, limit).map(toSendItem);
  }
  return sql(`SELECT ${ITEM_COLUMNS} FROM send_items i JOIN photos p ON p.id = i.photo_id
    WHERE i.send_id = ? AND i.state = ? ORDER BY coalesce(i.sent_at, 0) DESC, i.position DESC LIMIT ?`).all(sendId, state, limit).map(toSendItem);
}

/**
 * Records what happened to one photo. A send with nothing left waiting is
 * finished; one sent back to waiting (Try again) is not any more.
 */
export function changeSendItem(change: SendItemChange): LibrarySend | null {
  transaction(() => {
    sql(`UPDATE send_items SET state = ?, error = ?, sent_key = coalesce(?, sent_key), bytes = coalesce(?, bytes),
      sent_at = CASE WHEN ? = 'sent' THEN ? ELSE sent_at END WHERE send_id = ? AND photo_id = ?`).run(
      change.state, change.error ?? null, change.key ?? null, change.bytes ?? null, change.state, Date.now(), change.sendId, change.photoId,
    );
    const left = Number(sql("SELECT count(*) AS n FROM send_items WHERE send_id = ? AND state = 'waiting'").get(change.sendId)?.n ?? 0);
    if (left === 0) sql('UPDATE sends SET finished_at = coalesce(finished_at, ?) WHERE id = ?').run(Date.now(), change.sendId);
    else sql('UPDATE sends SET finished_at = NULL WHERE id = ?').run(change.sendId);
  });
  return sendById(change.sendId);
}

/** Every failed photo of a send back to waiting. */
export function retrySendFailures(sendId: number): LibrarySend | null {
  transaction(() => {
    const changed = Number(sql("UPDATE send_items SET state = 'waiting', error = NULL WHERE send_id = ? AND state = 'failed'").run(sendId).changes);
    if (changed) sql('UPDATE sends SET finished_at = NULL WHERE id = ?').run(sendId);
  });
  return sendById(sendId);
}
