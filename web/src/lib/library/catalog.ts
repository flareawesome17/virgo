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
  AlbumRemoval, Flag, LibraryFolder, LibraryPhoto, LibrarySend, NewSend, PhotoChange, SendChange, SendItem, SendItemChange,
  SendItemState, VirgoAlbum, VirgoAlbumChange,
} from './types';
import { sectionFor } from './send-plan';
import type { RawMeta } from './raw-meta';

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, SqlValue>;

export interface Statement {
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
CREATE TABLE IF NOT EXISTS camera_fits (
  camera TEXT NOT NULL,
  style TEXT NOT NULL DEFAULT '',
  fit TEXT NOT NULL,
  fitted_at INTEGER NOT NULL,
  PRIMARY KEY (camera, style)
);
CREATE TABLE IF NOT EXISTS user_profiles (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  kind TEXT NOT NULL,
  camera TEXT,
  file_name TEXT NOT NULL,
  file BLOB NOT NULL,
  added_at INTEGER NOT NULL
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
  auto INTEGER NOT NULL DEFAULT 0,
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
  replaces TEXT,
  edit_at INTEGER,
  PRIMARY KEY (send_id, photo_id)
);
CREATE INDEX IF NOT EXISTS send_items_waiting ON send_items (send_id, state, position);
CREATE INDEX IF NOT EXISTS send_items_photo ON send_items (photo_id, state);
CREATE INDEX IF NOT EXISTS send_items_key ON send_items (sent_key);
CREATE TABLE IF NOT EXISTS virgo_albums (
  account TEXT NOT NULL,
  album_id TEXT NOT NULL,
  album_name TEXT NOT NULL,
  root_id INTEGER REFERENCES roots(id) ON DELETE SET NULL,
  dir TEXT,
  long_edge INTEGER,
  quality INTEGER NOT NULL,
  sections INTEGER NOT NULL DEFAULT 0,
  keep_in_step INTEGER NOT NULL DEFAULT 0,
  ask_first INTEGER NOT NULL DEFAULT 1,
  reject_removes INTEGER NOT NULL DEFAULT 0,
  picks_back INTEGER NOT NULL DEFAULT 1,
  picks_synced_at INTEGER,
  gone INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account, album_id)
);
CREATE TABLE IF NOT EXISTS client_picks (
  account TEXT NOT NULL,
  album_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (account, album_id, file_key)
);
CREATE TABLE IF NOT EXISTS phone_shoots (
  account TEXT NOT NULL,
  root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
  share_id TEXT,
  name TEXT NOT NULL,
  which TEXT NOT NULL DEFAULT 'picks',
  follow INTEGER NOT NULL DEFAULT 1,
  marks_back INTEGER NOT NULL DEFAULT 1,
  find_mattes INTEGER NOT NULL DEFAULT 1,
  since TEXT,
  problem TEXT,
  stopping INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (account, root_id)
);
CREATE TABLE IF NOT EXISTS phone_items (
  account TEXT NOT NULL,
  root_id INTEGER NOT NULL,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'waiting',
  key TEXT,
  bytes INTEGER,
  error TEXT,
  synced_edit INTEGER,
  server_edit TEXT,
  marks TEXT,
  from_phone INTEGER NOT NULL DEFAULT 0,
  phone_edit_at INTEGER,
  phone_edited_at INTEGER,
  before_version INTEGER,
  seen INTEGER NOT NULL DEFAULT 1,
  mattes INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (account, root_id, photo_id),
  FOREIGN KEY (account, root_id) REFERENCES phone_shoots(account, root_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS phone_items_photo ON phone_items (photo_id);
CREATE INDEX IF NOT EXISTS phone_items_state ON phone_items (account, root_id, state, photo_id);
-- Shoots on Virgo whose folder left the Library: their copies still count
-- toward storage until the runner deletes them there.
CREATE TABLE IF NOT EXISTS phone_leftovers (
  account TEXT NOT NULL,
  share_id TEXT NOT NULL,
  PRIMARY KEY (account, share_id)
);
`;

/**
 * 1: L1, the cull. 2: L2a, edits, versions, lens choices, the presets kept
 * for offline, and xmp_develop (the sidecar holds develop settings Virgo
 * wrote, so a reset knows to take them out again). 3: L2b, edits.thumb_for
 * (which edit the grid's edited thumbnail shows). 4: L3, sends and
 * send_items (Send to Virgo's queue, kept so it survives quitting). 5: L4,
 * the round trip: send_items.replaces and edit_at (an update, and which edit
 * a photo went up with), sends.auto (the queue Update and "kept in step"
 * add to), virgo_albums (each album photos went to, with its settings) and
 * client_picks (what the client picked there, as Virgo last said). 6: From
 * the computer (phone editor part 4): phone_shoots (a shoot also edited on
 * the phone, as a shoot on Virgo) and phone_items (each photo's editing copy
 * there, and how its edit and marks stand against Virgo's); see
 * phone-catalog.ts. 7: phone_shoots.find_mattes and phone_items.mattes
 * (the subject, sky and people this computer finds for each copy: 0 not yet,
 * 1 found and on Virgo, 2 couldn't be found).
 */
const VERSION = 7;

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
  // And one from L3 has its send queue without what L4 records.
  const itemColumns = db.prepare("SELECT name FROM pragma_table_info('send_items')").all().map((r) => String(r.name));
  if (itemColumns.length && !itemColumns.includes('replaces')) {
    db.exec('ALTER TABLE send_items ADD COLUMN replaces TEXT; ALTER TABLE send_items ADD COLUMN edit_at INTEGER; ALTER TABLE sends ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;');
  }
  // And one from 6 has phone shoots without finding for the phone.
  const shootColumns = db.prepare("SELECT name FROM pragma_table_info('phone_shoots')").all().map((r) => String(r.name));
  if (shootColumns.length && !shootColumns.includes('find_mattes')) {
    db.exec('ALTER TABLE phone_shoots ADD COLUMN find_mattes INTEGER NOT NULL DEFAULT 1; ALTER TABLE phone_items ADD COLUMN mattes INTEGER NOT NULL DEFAULT 0;');
  }
  db.exec(SCHEMA);
  // JPEGs scanned before v1.20.72 took their size from EXIF, which an editor
  // that turned the pixels upright can leave saying landscape: a JPEG is its
  // own preview, so its frame's size is the photo's.
  db.exec(`UPDATE photos SET width = preview_width, height = preview_height
    WHERE preview_offset = 0 AND preview_length = size AND preview_width IS NOT NULL
      AND (width IS NOT preview_width OR height IS NOT preview_height)`);
  db.exec(`PRAGMA user_version = ${VERSION}`);
  holder.__virgoLibraryCatalog = { db, statements: new Map() };
  noteEarlierAlbums();
  return holder.__virgoLibraryCatalog;
}

/** A prepared statement, kept: for phone-catalog.ts, which works on the same catalog. */
export function statement(text: string): Statement {
  return sql(text);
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

let transactionDepth = 0;

/**
 * Runs `work` in one transaction: thousands of writes in one go, not
 * thousands of syncs. One inside another joins it (SQLite has no nesting):
 * phone-catalog.ts saves edits and versions as one change.
 */
export function transaction<T>(work: () => T): T {
  if (transactionDepth > 0) return work();
  const { db } = held();
  db.exec('BEGIN');
  transactionDepth += 1;
  try {
    const out = work();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    transactionDepth -= 1;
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
    // A shoot also edited on the phone goes with the folder; its copies on
    // Virgo are left for the runner to delete.
    sql(
      'INSERT OR IGNORE INTO phone_leftovers (account, share_id) SELECT account, share_id FROM phone_shoots WHERE root_id = ? AND share_id IS NOT NULL',
    ).run(id);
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
  (SELECT e.updated_at FROM edits e WHERE e.photo_id = photos.id AND e.thumb_for = e.updated_at) AS et,
  (SELECT CASE WHEN pi.phone_edit_at IS NOT NULL
      AND pi.phone_edit_at = COALESCE((SELECT e.updated_at FROM edits e WHERE e.photo_id = photos.id), -1) THEN 2 ELSE 1 END
    FROM phone_items pi WHERE pi.photo_id = photos.id AND pi.state <> 'leaving' LIMIT 1) AS phone`;

/** What each photo is on Virgo, worked out once for a whole list. */
interface RoundTrip {
  albums: Map<number, string[]>;
  changed: Set<number>;
  client: Set<number>;
}

function toPhoto(r: Row, trip?: RoundTrip): LibraryPhoto {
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
    albums: trip?.albums.get(Number(r.id)) ?? [],
    changed: trip?.changed.has(Number(r.id)) ?? false,
    client: trip?.client.has(Number(r.id)) ?? false,
    phone: r.phone == null ? 0 : (Number(r.phone) as 1 | 2),
  };
}

/** Every photo in a folder, or in the whole library, in the order they were taken. */
export function photos(rootId: number | null): LibraryPhoto[] {
  const order = "ORDER BY COALESCE(taken, '9999'), name";
  const rows = rootId == null
    ? sql(`SELECT ${PHOTO_COLUMNS} FROM photos ${order}`).all()
    : sql(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE root_id = ? ${order}`).all(rootId);
  const trip = roundTrip();
  return rows.map((r) => toPhoto(r, trip));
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
  /** Its size as it stands (orientation applied), when known. */
  upright?: { width: number; height: number } | null;
}

export function photoFile(id: number): PhotoFile | null {
  const r = sql(`SELECT p.id, p.root_id, p.dir, p.name, p.size, p.mtime, p.orientation, p.preview_offset, p.preview_length,
      p.sidecar, p.width, p.height, r.path, r.write_xmp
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
    upright:
      Number(r.width) > 0 && Number(r.height) > 0
        ? Number(r.orientation) >= 5
          ? { width: Number(r.height), height: Number(r.width) }
          : { width: Number(r.width), height: Number(r.height) }
        : null,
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
      // Picked or rejected here: "rejects leave the phone" applies to it again (phone-catalog.ts).
      if (change.flag !== undefined || change.rating !== undefined) {
        held().db.prepare(`UPDATE phone_items SET from_phone = 0 WHERE photo_id IN (${marks})`).run(...chunk);
      }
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

/** Camera Matching's fits (photo-edit/camera-match.ts), newest first, as they were saved. */
export function cameraFits(): unknown[] {
  return sql('SELECT fit FROM camera_fits ORDER BY fitted_at DESC')
    .all()
    .flatMap((r) => {
      try {
        return [JSON.parse(String(r.fit)) as unknown];
      } catch {
        return [];
      }
    });
}

/** Keeps a camera's fit, in place of any before it for that camera and picture style. */
export function saveCameraFit(camera: string, style: string, fit: string): void {
  sql(`INSERT INTO camera_fits (camera, style, fit, fitted_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (camera, style) DO UPDATE SET fit = excluded.fit, fitted_at = excluded.fitted_at`).run(camera, style, fit, Date.now());
}

/** A profile someone brought (photo-edit/user-profiles.ts), as listed. */
export interface UserProfileRow {
  name: string;
  kind: 'cube' | 'dcp';
  camera: string | null;
  fileName: string;
  size: number;
  addedAt: number;
}

/** The profiles brought to this computer, by name. */
export function userProfiles(): UserProfileRow[] {
  return sql('SELECT name, kind, camera, file_name, length(file) AS size, added_at FROM user_profiles ORDER BY name COLLATE NOCASE').all().map((r) => ({
    name: String(r.name),
    kind: r.kind === 'dcp' ? 'dcp' : 'cube',
    camera: r.camera == null ? null : String(r.camera),
    fileName: String(r.file_name),
    size: Number(r.size),
    addedAt: Number(r.added_at),
  }));
}

/** A brought profile's file, as it came. */
export function userProfileFile(name: string): Uint8Array | null {
  const row = sql('SELECT file FROM user_profiles WHERE name = ?').get(name);
  return row ? new Uint8Array(row.file as Uint8Array) : null;
}

/** Keeps a profile, in place of one with the same name (any case). */
export function saveUserProfile(name: string, kind: 'cube' | 'dcp', camera: string | null, fileName: string, file: Uint8Array): void {
  sql(`INSERT INTO user_profiles (name, kind, camera, file_name, file, added_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (name) DO UPDATE SET name = excluded.name, kind = excluded.kind, camera = excluded.camera,
      file_name = excluded.file_name, file = excluded.file, added_at = excluded.added_at`).run(name, kind, camera, fileName, file, Date.now());
}

/** Forgets a brought profile; whether there was one. */
export function removeUserProfile(name: string): boolean {
  return Number(sql('DELETE FROM user_profiles WHERE name = ?').run(name).changes) > 0;
}

/**
 * Each camera with RAWs in the Library that can still be read, how many, and
 * up to `most` of them to fit Camera Matching from, spread evenly over when
 * they were taken so one shoot's light doesn't decide it.
 */
export function camerasToFit(most: number): { name: string; raws: number; sample: number[] }[] {
  const rows = sql(`SELECT id, camera FROM photos
    WHERE camera IS NOT NULL AND missing = 0 AND preview_length > 0
      AND lower(name) NOT LIKE '%.jpg' AND lower(name) NOT LIKE '%.jpeg'
    ORDER BY camera, taken, id`).all();
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const name = String(r.camera);
    const ids = by.get(name) ?? [];
    ids.push(Number(r.id));
    by.set(name, ids);
  }
  return [...by].map(([name, ids]) => {
    const step = ids.length / Math.min(most, ids.length);
    const sample = Array.from({ length: Math.min(most, ids.length) }, (_, i) => ids[Math.floor(i * step + step / 2)]);
    return { name, raws: ids.length, sample };
  });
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
    auto: Number(r.auto ?? 0) === 1,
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
      sql('INSERT OR IGNORE INTO send_items (send_id, photo_id, position, section, replaces) VALUES (?, ?, ?, ?, ?)')
        .run(sendId, photo.id, position++, photo.section, photo.replaces ?? null);
    }
    if (position === 0) {
      sql('DELETE FROM sends WHERE id = ?').run(sendId);
      return null;
    }
    if (input.albumId) noteAlbum(sendId);
    return sendId;
  });
  return id == null ? null : sendById(id);
}

export function changeSend(id: number, change: SendChange): LibrarySend | null {
  if (change.paused !== undefined) sql('UPDATE sends SET paused = ? WHERE id = ?').run(change.paused ? 1 : 0, id);
  if (change.albumId !== undefined) {
    sql('UPDATE sends SET album_id = ? WHERE id = ?').run(change.albumId, id);
    noteAlbum(id);
  }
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
    replaces: r.replaces == null ? null : String(r.replaces),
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
      edit_at = coalesce(?, edit_at), sent_at = CASE WHEN ? = 'sent' THEN ? ELSE sent_at END WHERE send_id = ? AND photo_id = ?`).run(
      change.state, change.error ?? null, change.key ?? null, change.bytes ?? null, change.editAt ?? null, change.state, Date.now(),
      change.sendId, change.photoId,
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

// ---------------------------------------------------------------- the round trip (L4)

/**
 * Each photo's latest copy in each album it was sent to: its key there, and
 * the edit it went up with. A later send of the same photo to the same album
 * (an update) is the one that counts. SQLite takes the bare columns from the
 * row max() picked.
 */
const LATEST = `SELECT s.account, s.album_id, i.photo_id, i.sent_key, i.edit_at, max(i.sent_at) AS sent_at
  FROM send_items i JOIN sends s ON s.id = i.send_id
  WHERE i.state = 'sent' AND s.album_id IS NOT NULL AND i.sent_key IS NOT NULL
  GROUP BY s.account, s.album_id, i.photo_id`;

/**
 * The copy in the album is older than the photo's edit. Sends from before L4
 * didn't record the edit, so for those an edit saved after the copy went up
 * is the sign.
 */
const CHANGED = `(CASE WHEN l.edit_at IS NOT NULL THEN l.edit_at != coalesce(e.updated_at, 0)
  ELSE coalesce(e.updated_at, 0) > l.sent_at END)`;

/** Not already waiting to replace it. */
const NOT_QUEUED = `NOT EXISTS (SELECT 1 FROM send_items w WHERE w.photo_id = l.photo_id AND w.state = 'waiting' AND w.replaces = l.sent_key)`;

const LIVE = `JOIN virgo_albums a ON a.account = l.account AND a.album_id = l.album_id AND a.gone = 0`;

function roundTrip(): RoundTrip {
  const albums = new Map<number, string[]>();
  const changed = new Set<number>();
  const client = new Set<number>();
  const rows = sql(`SELECT l.photo_id, l.album_id, ${CHANGED} AND ${NOT_QUEUED} AS changed,
      EXISTS (SELECT 1 FROM client_picks c WHERE c.account = l.account AND c.album_id = l.album_id AND c.file_key = l.sent_key) AS client
    FROM (${LATEST}) l ${LIVE} LEFT JOIN edits e ON e.photo_id = l.photo_id`).all();
  for (const r of rows) {
    const id = Number(r.photo_id);
    const list = albums.get(id);
    if (list) list.push(String(r.album_id));
    else albums.set(id, [String(r.album_id)]);
    if (Number(r.changed) === 1) changed.add(id);
    if (Number(r.client) === 1) client.add(id);
  }
  return { albums, changed, client };
}

/**
 * Records the album a send goes to, the first time with the folder its
 * photos came from (when they all came from one), and each time with the
 * size and sections it was last sent at, which updates and "kept in step"
 * use.
 */
function noteAlbum(sendId: number): void {
  const s = sql('SELECT account, album_id, album_name, long_edge, quality, sections FROM sends WHERE id = ?').get(sendId);
  if (!s || s.album_id == null) return;
  const from = sql(`SELECT p.root_id, p.dir FROM send_items i JOIN photos p ON p.id = i.photo_id WHERE i.send_id = ?`).all(sendId);
  let root: number | null = from.length ? Number(from[0].root_id) : null;
  let dir: string | null = from.length ? String(from[0].dir) : null;
  for (const r of from) {
    if (Number(r.root_id) !== root) {
      root = null;
      dir = null;
      break;
    }
    // The folder they all share: Reception and Reception/Speeches → Reception.
    while (dir && dir !== String(r.dir) && !String(r.dir).startsWith(`${dir}/`)) dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
  }
  sql(`INSERT INTO virgo_albums (account, album_id, album_name, root_id, dir, long_edge, quality, sections)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (account, album_id) DO UPDATE SET album_name = excluded.album_name, long_edge = excluded.long_edge,
      quality = excluded.quality, sections = excluded.sections, gone = 0`).run(
    s.account, s.album_id, s.album_name, root, root == null ? null : dir, s.long_edge, s.quality, s.sections,
  );
}

/**
 * Albums sent to before L4 recorded them: from the first send to each, for
 * the folder, then the latest, for its settings. Cheap once they all are.
 */
function noteEarlierAlbums(): void {
  const missing = sql(`SELECT min(s.id) AS first, max(s.id) AS last FROM sends s
    WHERE s.album_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM virgo_albums a WHERE a.account = s.account AND a.album_id = s.album_id)
    GROUP BY s.account, s.album_id`).all();
  for (const r of missing) {
    noteAlbum(Number(r.first));
    if (Number(r.last) !== Number(r.first)) noteAlbum(Number(r.last));
  }
}

function toVirgoAlbum(r: Row): VirgoAlbum {
  return {
    account: String(r.account),
    albumId: String(r.album_id),
    albumName: String(r.album_name),
    root: r.root_id == null ? null : Number(r.root_id),
    dir: r.dir == null ? null : String(r.dir),
    longEdge: r.long_edge == null ? null : Number(r.long_edge),
    quality: Number(r.quality),
    sections: Number(r.sections) === 1,
    keepInStep: Number(r.keep_in_step) === 1,
    askFirst: Number(r.ask_first) === 1,
    rejectRemoves: Number(r.reject_removes) === 1,
    picksBack: Number(r.picks_back) === 1,
    picksSyncedAt: r.picks_synced_at == null ? null : Number(r.picks_synced_at),
    gone: Number(r.gone) === 1,
    sent: Number(r.sent ?? 0),
    changed: Number(r.changed ?? 0),
    client: Number(r.client ?? 0),
    waiting: Number(r.waiting ?? 0),
  };
}

/** The albums photos were sent to from here, for one account, newest first. */
export function virgoAlbums(account: string): VirgoAlbum[] {
  return sql(`WITH l AS (${LATEST})
    SELECT a.*,
      (SELECT count(*) FROM l WHERE l.account = a.account AND l.album_id = a.album_id) AS sent,
      (SELECT count(*) FROM l LEFT JOIN edits e ON e.photo_id = l.photo_id
        WHERE l.account = a.account AND l.album_id = a.album_id AND ${CHANGED} AND ${NOT_QUEUED}) AS changed,
      (SELECT count(*) FROM l JOIN client_picks c ON c.account = l.account AND c.album_id = l.album_id AND c.file_key = l.sent_key
        WHERE l.account = a.account AND l.album_id = a.album_id) AS client,
      (SELECT count(*) FROM send_items i JOIN sends s ON s.id = i.send_id
        WHERE s.account = a.account AND s.album_id = a.album_id AND i.state = 'waiting') AS waiting
    FROM virgo_albums a WHERE a.account = ?
    ORDER BY (SELECT max(s.created_at) FROM sends s WHERE s.account = a.account AND s.album_id = a.album_id) DESC`).all(account).map(toVirgoAlbum);
}

export function virgoAlbum(account: string, albumId: string): VirgoAlbum | null {
  return virgoAlbums(account).find((a) => a.albumId === albumId) ?? null;
}

export function changeVirgoAlbum(account: string, albumId: string, change: VirgoAlbumChange): VirgoAlbum | null {
  const columns: [keyof VirgoAlbumChange, string][] = [
    ['keepInStep', 'keep_in_step'], ['askFirst', 'ask_first'], ['rejectRemoves', 'reject_removes'], ['picksBack', 'picks_back'], ['gone', 'gone'],
  ];
  for (const [field, column] of columns) {
    const value = change[field];
    if (value !== undefined) sql(`UPDATE virgo_albums SET ${column} = ? WHERE account = ? AND album_id = ?`).run(value ? 1 : 0, account, albumId);
  }
  return virgoAlbum(account, albumId);
}

/**
 * Keeps what the client has picked in an album, as Virgo says now. With
 * "Bring client picks back as picks" on, a photo newly picked there is picked
 * here too, unless it was rejected here: that is the photographer's call.
 * Answers with how many were newly picked.
 */
export function setClientPicks(account: string, albumId: string, keys: string[]): number {
  return transaction(() => {
    const album = sql('SELECT picks_back FROM virgo_albums WHERE account = ? AND album_id = ?').get(account, albumId);
    if (!album) return 0;
    const had = new Set(sql('SELECT file_key FROM client_picks WHERE account = ? AND album_id = ?').all(account, albumId).map((r) => String(r.file_key)));
    const now = new Set(keys);
    for (const key of had) if (!now.has(key)) sql('DELETE FROM client_picks WHERE account = ? AND album_id = ? AND file_key = ?').run(account, albumId, key);
    const added = keys.filter((key) => !had.has(key));
    const at = Date.now();
    for (const key of added) sql('INSERT OR IGNORE INTO client_picks (account, album_id, file_key, seen_at) VALUES (?, ?, ?, ?)').run(account, albumId, key, at);
    sql('UPDATE virgo_albums SET picks_synced_at = ?, gone = 0 WHERE account = ? AND album_id = ?').run(at, account, albumId);
    if (Number(album.picks_back) !== 1 || !added.length) return 0;
    let picked = 0;
    for (const chunk of chunks(added)) {
      const r = sql(`UPDATE photos SET flag = 1 WHERE flag = 0 AND id IN (
          SELECT i.photo_id FROM send_items i JOIN sends s ON s.id = i.send_id
          WHERE s.account = ? AND s.album_id = ? AND i.state = 'sent' AND i.sent_key IN (${chunk.map(() => '?').join(',')}))`)
        .run(account, albumId, ...chunk);
      picked += Number(r.changes);
    }
    return picked;
  });
}

/**
 * The album's send that updates and "kept in step" add to: the one of theirs
 * still going, or a new one at the album's settings.
 */
function autoSend(a: VirgoAlbum): number {
  const going = sql('SELECT id FROM sends WHERE account = ? AND album_id = ? AND auto = 1 AND finished_at IS NULL ORDER BY id DESC LIMIT 1')
    .get(a.account, a.albumId);
  if (going) return Number(going.id);
  const made = sql(`INSERT INTO sends (account, album_id, album_name, new_album, long_edge, quality, sections, auto, created_at)
    VALUES (?, ?, ?, 0, ?, ?, ?, 1, ?)`).run(a.account, a.albumId, a.albumName, a.longEdge, a.quality, a.sections ? 1 : 0, Date.now());
  return Number(made.lastInsertRowid);
}

/** Puts photos into the album's own send, each new or back to waiting. */
function addToAutoSend(a: VirgoAlbum, items: { photoId: number; section: string | null; replaces: string | null }[]): number {
  if (!items.length) return 0;
  const sendId = autoSend(a);
  let position = Number(sql('SELECT coalesce(max(position), -1) AS n FROM send_items WHERE send_id = ?').get(sendId)?.n ?? -1);
  for (const item of items) {
    sql(`INSERT INTO send_items (send_id, photo_id, position, section, replaces) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (send_id, photo_id) DO UPDATE SET state = 'waiting', error = NULL, position = excluded.position,
        section = excluded.section, replaces = excluded.replaces`).run(sendId, item.photoId, ++position, item.section, item.replaces);
  }
  sql('UPDATE sends SET finished_at = NULL, problem = NULL WHERE id = ?').run(sendId);
  return items.length;
}

/** Sent photos edited since, as replacements for the copies in the album. */
function changedIn(a: VirgoAlbum): { photoId: number; section: null; replaces: string }[] {
  return sql(`SELECT l.photo_id, l.sent_key FROM (${LATEST}) l LEFT JOIN edits e ON e.photo_id = l.photo_id
    WHERE l.account = ? AND l.album_id = ? AND ${CHANGED} AND ${NOT_QUEUED}`)
    .all(a.account, a.albumId)
    .map((r) => ({ photoId: Number(r.photo_id), section: null, replaces: String(r.sent_key) }));
}

/**
 * Queues the changed photos in the album (all of them, or those among
 * `photoIds`) to replace their copies there: Update.
 */
export function queueUpdates(account: string, albumId: string, photoIds?: number[]): number {
  return transaction(() => {
    const a = virgoAlbum(account, albumId);
    if (!a || a.gone) return 0;
    const only = photoIds ? new Set(photoIds) : null;
    return addToAutoSend(a, changedIn(a).filter((c) => !only || only.has(c.photoId)));
  });
}

/**
 * One round of "Keep it in step with this folder": picks in the folder that
 * aren't in the album yet are queued, and, unless it asks first, changed
 * edits too. Rejected photos to take out of the album come back for the page
 * to remove, with that on.
 */
export function stepAlbum(account: string, albumId: string): { queued: number; removals: AlbumRemoval[] } {
  return transaction(() => {
    const a = virgoAlbum(account, albumId);
    if (!a || a.gone || !a.keepInStep || a.root == null) return { queued: 0, removals: [] };
    const inFolder = a.dir ? `AND (p.dir = ? OR p.dir LIKE ? ESCAPE '\\')` : '';
    const folderArgs = a.dir ? [a.dir, `${a.dir.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`] : [];
    const fresh = sql(`SELECT p.id, p.root_id, p.dir FROM photos p
      WHERE p.root_id = ? ${inFolder} AND p.flag = 1 AND p.missing = 0
        AND NOT EXISTS (SELECT 1 FROM send_items i JOIN sends s ON s.id = i.send_id
          WHERE i.photo_id = p.id AND s.account = ? AND s.album_id = ? AND i.state IN ('sent', 'waiting', 'failed'))
      ORDER BY COALESCE(p.taken, '9999'), p.name`).all(a.root, ...folderArgs, a.account, a.albumId);
    const rootRows = roots();
    const items: { photoId: number; section: string | null; replaces: string | null }[] = fresh.map((r) => ({
      photoId: Number(r.id),
      section: a.sections ? sectionFor({ root: Number(r.root_id), dir: String(r.dir) }, rootRows) : null,
      replaces: null,
    }));
    if (!a.askFirst) items.push(...changedIn(a));
    const queued = addToAutoSend(a, items);
    const removals = a.rejectRemoves
      ? sql(`SELECT l.photo_id, l.sent_key FROM (${LATEST}) l JOIN photos p ON p.id = l.photo_id
          WHERE l.account = ? AND l.album_id = ? AND p.flag = -1`).all(a.account, a.albumId)
        .map((r) => ({ photoId: Number(r.photo_id), key: String(r.sent_key) }))
      : [];
    return { queued, removals };
  });
}

/** Photos taken out of the album: they count as not sent there any more. */
export function removedFromAlbum(account: string, albumId: string, photoIds: number[]): void {
  transaction(() => {
    for (const chunk of chunks(photoIds)) {
      sql(`DELETE FROM send_items WHERE photo_id IN (${chunk.map(() => '?').join(',')})
        AND send_id IN (SELECT id FROM sends WHERE account = ? AND album_id = ?)`).run(...chunk, account, albumId);
    }
  });
}
