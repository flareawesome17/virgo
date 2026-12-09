/**
 * The Library's background work, in the app's local server: finding the
 * photos in a folder, reading each one's preview and details, copying a shoot
 * to a backup drive, and writing changed stars and edits into sidecars.
 *
 * One scan runs at a time, so adding three shoots does not have three walks
 * fighting over one drive. Progress is kept here and read by the page.
 *
 * Nothing in here writes to a photo. The only files written beside photos are
 * sidecars, and only in folders added with "Write .xmp files" on.
 */
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, opendir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  dirtySidecars, knownFiles, rootById, roots, setMissing, setRootScanned, sidecarFailed, sidecarWritten,
  transaction, upsertPhoto, type IndexedFile, type RootRow,
} from './catalog';
import { RAW_EXTENSIONS, readRawMeta, type RawMeta, type Source } from './raw-meta';
import { LABELS, readSidecar, sidecarNames, writeSidecar } from './xmp';
import { developProps } from './xmp-develop';
import { normaliseRecipe } from '../photo-edit/recipe';
import type { FolderInspection, LibraryJob } from './types';

const RAW = new Set<string>(RAW_EXTENSIONS);
const JPEG = new Set(['jpg', 'jpeg']);

/** Folders no photographer keeps photos in, and that a walk should never enter. */
const SKIP = /^(\$recycle\.bin|system volume information|\.trashes|\.spotlight-v100|\.fseventsd|@eadir|node_modules)$/i;

function ext(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

interface FoundFile {
  dir: string;
  name: string;
  size: number;
  mtime: number;
}

interface Walked {
  files: FoundFile[];
  /** Sidecars by folder, lower-cased name → the name as it is on disk. */
  sidecars: Map<string, Map<string, string>>;
}

/**
 * Every photo under `root`: RAWs, and JPEGs that are not the other half of a
 * RAW+JPEG pair (the RAW is the photo; Lightroom treats the JPEG the same).
 */
async function walk(root: string, exclude: string[], onCount?: (n: number) => void): Promise<Walked> {
  const files: FoundFile[] = [];
  const sidecars = new Map<string, Map<string, string>>();
  const excluded = (dir: string) => exclude.some((e) => dir === e || dir.startsWith(`${e}/`));

  const visit = async (dir: string): Promise<void> => {
    let handle;
    try {
      handle = await opendir(dir ? join(root, ...dir.split('/')) : root);
    } catch {
      return;
    }
    const here: FoundFile[] = [];
    const subdirs: string[] = [];
    for await (const entry of handle) {
      const name = entry.name;
      if (name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (SKIP.test(name)) continue;
        const sub = dir ? `${dir}/${name}` : name;
        if (!excluded(sub)) subdirs.push(sub);
        continue;
      }
      if (!entry.isFile()) continue;
      const kind = ext(name);
      if (kind === 'xmp') {
        let map = sidecars.get(dir);
        if (!map) sidecars.set(dir, (map = new Map()));
        map.set(name.toLowerCase(), name);
        continue;
      }
      if (!RAW.has(kind) && !JPEG.has(kind)) continue;
      try {
        const s = await stat(join(root, ...(dir ? dir.split('/') : []), name));
        here.push({ dir, name, size: s.size, mtime: Math.round(s.mtimeMs) });
      } catch {
        // Gone between listing and looking: not a photo any more.
      }
    }
    const raws = new Set(here.filter((f) => RAW.has(ext(f.name))).map((f) => stem(f.name)));
    for (const f of here) if (RAW.has(ext(f.name)) || !raws.has(stem(f.name))) files.push(f);
    onCount?.(files.length);
    for (const sub of subdirs.sort()) await visit(sub);
  };

  await visit('');
  return { files, sidecars };
}

function stem(name: string): string {
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
}

/** A file, read in pieces, as raw-meta.ts reads it. */
export async function fileSource<T>(path: string, size: number, work: (s: Source) => Promise<T>): Promise<T> {
  const handle = await open(path, 'r');
  try {
    return await work({
      size,
      async read(offset, length) {
        const buffer = new Uint8Array(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return buffer.subarray(0, bytesRead);
      },
    });
  } finally {
    await handle.close();
  }
}

// ---------------------------------------------------------------- inspecting

/** What a folder holds, for the Add dialog: counted, not read, but for a few cameras. */
export async function inspectFolder(path: string): Promise<Omit<FolderInspection, 'existing'>> {
  const { files } = await walk(path, []);
  const byDir = new Map<string, number>();
  let bytes = 0;
  for (const f of files) {
    const top = f.dir.split('/')[0];
    byDir.set(top, (byDir.get(top) ?? 0) + 1);
    bytes += f.size;
  }
  // A camera name from the first photo of each folder, at most eight reads.
  const cameras = new Set<string>();
  const firsts = [...new Map(files.map((f) => [f.dir.split('/')[0], f])).values()].slice(0, 8);
  for (const f of firsts) {
    try {
      const full = join(path, ...(f.dir ? f.dir.split('/') : []), f.name);
      const meta = await fileSource(full, f.size, readRawMeta);
      if (meta.camera) cameras.add(meta.camera);
    } catch {
      // An unreadable file says nothing about cameras.
    }
  }
  return {
    path,
    name: basename(path) || path,
    files: files.length,
    bytes,
    cameras: [...cameras],
    folders: [...byDir.entries()].filter(([dir]) => dir).map(([dir, n]) => ({ dir, files: n })).sort((a, b) => a.dir.localeCompare(b.dir)),
  };
}

// ---------------------------------------------------------------- jobs

interface State {
  jobs: LibraryJob[];
  queue: number[];
  running: boolean;
  sidecarTimer: ReturnType<typeof setTimeout> | null;
  /** Goes up whenever a scan changes the catalog, so the page knows to read it again. */
  revision: number;
}

const holder = globalThis as unknown as { __virgoLibraryJobs?: State };
const state: State = (holder.__virgoLibraryJobs ??= { jobs: [], queue: [], running: false, sidecarTimer: null, revision: 1 });
state.revision ??= 1;

export function revision(): number {
  return state.revision;
}

/** Something the grid shows changed outside a scan (an edited thumbnail, L2b). */
export function bumpRevision(): void {
  state.revision += 1;
}

export function jobs(): LibraryJob[] {
  return state.jobs.map((j) => ({ ...j }));
}

/** Queues a scan of a folder; one already queued or running is not queued twice. */
export function scanSoon(rootId: number): void {
  if (state.queue.includes(rootId) || state.jobs.some((j) => j.kind === 'scan' && j.root === rootId)) return;
  state.queue.push(rootId);
  void drain();
}

async function drain(): Promise<void> {
  if (state.running) return;
  state.running = true;
  try {
    while (state.queue.length) {
      const id = state.queue.shift()!;
      const root = rootById(id);
      if (root) await scan(root);
    }
  } finally {
    state.running = false;
  }
}

const READERS = 6;

async function scan(root: RootRow): Promise<void> {
  const job: LibraryJob = { kind: 'scan', root: root.id, rootName: root.name, done: 0, total: 0 };
  state.jobs.push(job);
  try {
    try {
      await stat(root.path);
    } catch {
      // The drive is not plugged in. Its photos stay as they are.
      return;
    }
    const { files, sidecars } = await walk(root.path, root.exclude, (n) => {
      job.total = n;
    });
    const known = new Map(knownFiles(root.id).map((k) => [`${k.dir}/${k.name}`, k]));
    const seen = new Set<number>();
    const toRead: FoundFile[] = [];
    for (const f of files) {
      const k = known.get(`${f.dir}/${f.name}`);
      if (k) seen.add(k.id);
      if (!k || k.size !== f.size || k.mtime !== f.mtime) toRead.push(f);
    }
    const gone = [...known.values()].filter((k) => !seen.has(k.id) && !k.missing).map((k) => k.id);
    const back = [...known.values()].filter((k) => seen.has(k.id) && k.missing).map((k) => k.id);
    transaction(() => {
      setMissing(gone, true);
      setMissing(back, false);
    });
    if (gone.length || back.length) state.revision += 1;

    job.total = toRead.length;
    job.done = 0;
    let next = 0;
    let batch: IndexedFile[] = [];
    const flush = () => {
      const rows = batch;
      batch = [];
      if (!rows.length) return;
      transaction(() => rows.forEach((r) => upsertPhoto(root.id, r)));
      state.revision += 1;
    };
    const reader = async () => {
      while (next < toRead.length) {
        const f = toRead[next++];
        // Read first, then push: `batch.push(await …)` takes `batch` before the
        // wait, and a flush by another reader meanwhile would lose the row.
        const row = await index(root, f, sidecars.get(f.dir));
        batch.push(row);
        job.done += 1;
        if (batch.length >= 100) flush();
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    flush();
    setRootScanned(root.id);
    // Stars given while this drive was out were kept for it: write them now.
    writeSidecarsSoon();
  } catch (err) {
    job.error = err instanceof Error ? err.message : String(err);
  } finally {
    state.jobs = state.jobs.filter((j) => j !== job);
  }
}

const NO_META: RawMeta = {
  camera: null, lens: null, taken: null, iso: null, shutter: null, aperture: null, focal: null,
  orientation: 1, width: null, height: null, preview: null,
};

async function index(root: RootRow, f: FoundFile, sidecars: Map<string, string> | undefined): Promise<IndexedFile> {
  const path = join(root.path, ...(f.dir ? f.dir.split('/') : []), f.name);
  let meta = NO_META;
  try {
    meta = await fileSource(path, f.size, readRawMeta);
  } catch {
    // Unreadable now (a card pulled mid-scan): listed, with no preview yet.
  }
  let sidecar: string | null = null;
  let rating: number | null = null;
  let label: string | null = null;
  for (const name of sidecarNames(f.name)) {
    const onDisk = sidecars?.get(name.toLowerCase());
    if (!onDisk) continue;
    sidecar = onDisk;
    try {
      const read = readSidecar(await readFile(join(dirname(path), onDisk), 'utf8'));
      rating = read.rating ?? null;
      label = read.label ?? null;
    } catch {
      // Unreadable sidecar: the photo arrives without its stars.
    }
    break;
  }
  return { dir: f.dir, name: f.name, size: f.size, mtime: f.mtime, meta, sidecar, rating, label };
}

// ---------------------------------------------------------------- backup copy

/**
 * Copies a shoot to another folder as it is added: the same subfolders, each
 * file written under a temporary name and renamed when complete, so a copy cut
 * short never leaves a half file that looks whole. A file already there at the
 * same size is skipped, which makes running it again a resume.
 */
export async function copyRoot(rootId: number, to: string): Promise<void> {
  const root = rootById(rootId);
  if (!root || state.jobs.some((j) => j.kind === 'copy' && j.root === rootId)) return;
  const job: LibraryJob = { kind: 'copy', root: root.id, rootName: root.name, done: 0, total: 0, bytesDone: 0, bytesTotal: 0 };
  state.jobs.push(job);
  try {
    const { files, sidecars } = await walk(root.path, root.exclude);
    const all = [
      ...files,
      ...[...sidecars.entries()].flatMap(([dir, names]) => [...names.values()].map((name) => ({ dir, name, size: 0, mtime: 0 }))),
    ];
    job.total = all.length;
    job.bytesTotal = files.reduce((n, f) => n + f.size, 0);
    const target = join(to, root.name);
    for (const f of all) {
      const parts = f.dir ? f.dir.split('/') : [];
      const from = join(root.path, ...parts, f.name);
      const into = join(target, ...parts, f.name);
      const there = await stat(into).catch(() => null);
      if (!there || (f.size && there.size !== f.size)) {
        await mkdir(dirname(into), { recursive: true });
        const partial = `${into}.virgo-partial`;
        await pipeline(createReadStream(from), createWriteStream(partial));
        await rename(partial, into);
      }
      job.done += 1;
      job.bytesDone = (job.bytesDone ?? 0) + f.size;
    }
  } catch (err) {
    job.error = err instanceof Error ? err.message : String(err);
    // Shown until the next status read has carried it to the page.
    setTimeout(() => {
      state.jobs = state.jobs.filter((j) => j !== job);
    }, 60_000);
    return;
  }
  state.jobs = state.jobs.filter((j) => j !== job);
}

// ---------------------------------------------------------------- sidecars

/** Writes changed stars, labels and edits a second after the last change, in batches. */
export function writeSidecarsSoon(): void {
  if (state.sidecarTimer) clearTimeout(state.sidecarTimer);
  state.sidecarTimer = setTimeout(() => {
    state.sidecarTimer = null;
    void writeDirtySidecars();
  }, 1000);
}

async function writeDirtySidecars(): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    const offline = roots().filter((r) => !existsSync(r.path)).map((r) => r.id);
    const dirty = dirtySidecars(200, offline);
    if (!dirty.length) return;
    for (const d of dirty) {
      const dir = join(d.rootPath, ...(d.dir ? d.dir.split('/') : []));
      const name = d.sidecar ?? sidecarNames(d.name)[0];
      const path = join(dir, name);
      try {
        const existing = await readFile(path, 'utf8').catch(() => null);
        const rating = d.flag === -1 ? -1 : d.rating;
        const label = LABELS.find((l) => l === d.label) ?? null;
        // The edit's settings, or (once Virgo wrote some) taking them out again.
        // A sidecar whose develop settings are Lightroom's, untouched here, is left as it is.
        const recipe = d.recipe ? normaliseRecipe(JSON.parse(d.recipe)) : null;
        const develop = recipe || d.xmpDevelop ? developProps(recipe) : undefined;
        const settled = { editAt: d.editAt, written: !!recipe };
        // Nothing to say and no file yet (stars taken off again): leave the folder as it was.
        if (existing === null && !rating && !label && !recipe) {
          sidecarWritten(d.id, d.sidecar, settled);
          continue;
        }
        const text = writeSidecar(existing, { rating, label }, develop);
        if (text !== existing) {
          const temp = `${path}.virgo-partial`;
          await writeFile(temp, text, 'utf8');
          await rename(temp, path);
        }
        sidecarWritten(d.id, name, settled);
      } catch {
        // Pulled out mid-write: leave it for when the drive is back (the next
        // round leaves this folder out). Anything else, like a read-only card,
        // would fail forever: give up on that one.
        if (existsSync(d.rootPath)) sidecarFailed(d.id);
      }
    }
  }
}
