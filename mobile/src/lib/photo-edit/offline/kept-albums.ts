import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { ApiError, displaySourceAtLeast, storageApi, type StoredFile } from '@/src/api';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { phoneCanEdit } from '../editor-handoff';
import { nameFor } from './names';

/**
 * Albums kept on the phone for editing with no signal (board 220).
 *
 * Album ⋯ → Edit offline keeps an editing copy of every photo the phone can
 * edit (the 2048 px display copy, not the original), its thumbnail, the
 * album's list of photos and each photo's edit. The editor, the viewer and the
 * album's grid read them when there is no connection, so the editor opens on a
 * plane. Stop keeping it, and the folder goes.
 *
 * One folder an album under the account's own folder:
 *   offline-albums/<account>/<album>/album.json, <photo>.jpg, <photo>.t.jpg
 *
 * Each time there is a connection (and Wi‑Fi, when asked), the list is asked
 * for again, new photos are fetched and removed ones let go: the copies follow
 * the album, the way a kept playlist follows its songs.
 */

/** What is kept of one album, written to album.json. */
export interface KeptAlbum {
  albumId: string;
  name: string;
  keptAt: string;
  wifiOnly: boolean;
  /** The photos, as the album last listed them. Their addresses are stale; their keys and sizes aren't. */
  files: StoredFile[];
  /** Each photo's edit when the list was last asked for. */
  edits: Record<string, { recipe: Record<string, unknown> | null; updatedAt: string | null }>;
  /** Photos whose copy is on the phone, and its size in bytes (copy and thumbnail). */
  copies: Record<string, number>;
  /** When the list was last asked for. */
  checkedAt: string | null;
}

export type KeepState =
  /** Fetching copies. */
  | 'getting'
  | 'waiting-wifi'
  | 'waiting-connection'
  | 'ready'
  /** Something other than the connection went wrong; tried again next time. */
  | 'failed';

export interface KeptStatus {
  album: KeptAlbum;
  state: KeepState;
  /** Copies on the phone, of how many. */
  done: number;
  total: number;
  bytes: number;
}

/** About what one editing copy and its thumbnail take, for the estimate before keeping. */
export const BYTES_PER_PHOTO_ESTIMATE = 1.15 * 1024 * 1024;
const EDIT_EDGE = 2048;
const AT_ONCE = 3;
/** How often an album already kept is checked for new photos, at most. */
const CHECK_EVERY_MS = 10 * 60_000;

let owner: string | null = null;
let albums = new Map<string, KeptAlbum>();
let states = new Map<string, KeepState>();
/** Photo key → album, for the editor and the viewer. */
let byPhoto = new Map<string, string>();
let snapshot: readonly KeptStatus[] = [];
const listeners = new Set<() => void>();
let net: NetInfoState | null = null;

function root(userId: string): Directory {
  return new Directory(Paths.document, 'offline-albums', nameFor(userId));
}

function folder(albumId: string): Directory | null {
  return owner ? new Directory(root(owner), nameFor(albumId)) : null;
}

function copyFile(albumId: string, key: string, thumb = false): File | null {
  const dir = folder(albumId);
  return dir ? new File(dir, `${nameFor(key)}${thumb ? '.t' : ''}.jpg`) : null;
}

function rebuild(): void {
  byPhoto = new Map();
  for (const album of albums.values()) for (const key of Object.keys(album.copies)) byPhoto.set(key, album.albumId);
  snapshot = [...albums.values()].map((album) => {
    const keys = Object.keys(album.copies);
    return {
      album,
      state: states.get(album.albumId) ?? 'ready',
      done: keys.length,
      total: album.files.length,
      bytes: keys.reduce((sum, key) => sum + (album.copies[key] ?? 0), 0),
    };
  });
  for (const listener of listeners) listener();
}

function write(album: KeptAlbum): void {
  const dir = folder(album.albumId);
  if (!dir) return;
  try {
    dir.create({ intermediates: true, idempotent: true });
    new File(dir, 'album.json').write(JSON.stringify(album));
  } catch {
    // Out of space: what is in memory still works until the app closes.
  }
}

function setState(albumId: string, state: KeepState): void {
  if (states.get(albumId) === state) return;
  states.set(albumId, state);
  rebuild();
}

/** Reads what this account kept, from the last session. */
export function loadKeptAlbums(userId: string): void {
  if (owner === userId) return;
  owner = userId;
  albums = new Map();
  states = new Map();
  try {
    const dir = root(userId);
    if (dir.exists) {
      for (const entry of dir.list()) {
        if (!(entry instanceof Directory)) continue;
        const manifest = new File(entry, 'album.json');
        if (!manifest.exists) continue;
        try {
          const album = JSON.parse(manifest.textSync()) as KeptAlbum;
          if (album && typeof album.albumId === 'string' && Array.isArray(album.files)) albums.set(album.albumId, { ...album, copies: album.copies ?? {}, edits: album.edits ?? {} });
        } catch {
          // A manifest cut short by a full disk: that album starts again.
        }
      }
    }
  } catch {
    // No folder yet.
  }
  rebuild();
}

export function resetKeptAlbums(): void {
  owner = null;
  albums = new Map();
  states = new Map();
  rebuild();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useKeptAlbums(): readonly KeptStatus[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

/** One album's status, or null when it isn't kept. */
export function useKeptAlbum(albumId: string | undefined): KeptStatus | null {
  const all = useKeptAlbums();
  return (albumId && all.find((status) => status.album.albumId === albumId)) || null;
}

/** The phone's editing copy of a photo, as a file:// URI, when an album kept it. */
export function keptCopy(key: string): string | null {
  const albumId = byPhoto.get(key);
  const file = albumId ? copyFile(albumId, key) : null;
  return file?.exists ? file.uri : null;
}

/** The kept thumbnail, as a file:// URI. */
export function keptThumb(key: string): string | null {
  const albumId = byPhoto.get(key);
  const file = albumId ? copyFile(albumId, key, true) : null;
  return file?.exists ? file.uri : null;
}

/** A photo's edit as it was when its album was last checked. */
export function keptEdit(key: string): { recipe: Record<string, unknown> | null; updatedAt: string | null } | null {
  for (const album of albums.values()) {
    const edit = album.edits[key];
    if (edit) return edit;
  }
  return null;
}

/** A kept album's photos, for its grid when the album can't be listed. */
export function keptFiles(albumId: string): StoredFile[] | null {
  return albums.get(albumId)?.files ?? null;
}

/** Starts keeping an album: its list now, its copies as the connection allows. */
export function keepAlbum(albumId: string, name: string, wifiOnly: boolean): void {
  if (!owner) return;
  const existing = albums.get(albumId);
  const album: KeptAlbum = existing
    ? { ...existing, name, wifiOnly }
    : { albumId, name, keptAt: new Date().toISOString(), wifiOnly, files: [], edits: {}, copies: {}, checkedAt: null };
  albums.set(albumId, album);
  write(album);
  rebuild();
  void syncKeptAlbum(albumId, { force: true });
}

export function setKeptWifiOnly(albumId: string, wifiOnly: boolean): void {
  const album = albums.get(albumId);
  if (!album) return;
  const next = { ...album, wifiOnly };
  albums.set(albumId, next);
  write(next);
  rebuild();
  if (!wifiOnly) void syncKeptAlbum(albumId, { force: true });
}

/** Stops keeping an album and frees the space it took. */
export function releaseAlbum(albumId: string): void {
  const dir = folder(albumId);
  albums.delete(albumId);
  states.delete(albumId);
  running.delete(albumId);
  rebuild();
  try {
    if (dir?.exists) dir.delete();
  } catch {
    // Something has a copy open; the next release takes it.
  }
}

function online(state: NetInfoState | null): boolean {
  return !!state && state.isConnected !== false && state.isInternetReachable !== false;
}

/** Albums being fetched: a second sync of the same album waits for the first. */
const running = new Map<string, Promise<void>>();

async function listAll(albumId: string): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await storageApi.listFiles({ albumId, kind: 'image', limit: 500, cursor });
    files.push(...page.data);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return files.filter((file) => phoneCanEdit(file) && file.processingStatus !== 'pending');
}

async function fetchTo(url: string, file: File): Promise<number> {
  const response = await fetch(url);
  if (!response.ok) throw new ApiError(response.status, `The copy could not be fetched (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  file.write(bytes);
  return bytes.length;
}

/**
 * Brings one kept album up to date: the list, each photo's edit, a copy of
 * every photo not yet on the phone, and lets go of photos no longer in it.
 */
export function syncKeptAlbum(albumId: string, { force = false }: { force?: boolean } = {}): Promise<void> {
  const already = running.get(albumId);
  if (already) return already;
  const run = (async () => {
    const start = albums.get(albumId);
    if (!start || !owner) return;
    const state = net ?? (await NetInfo.fetch());
    if (!online(state)) return setState(albumId, 'waiting-connection');
    if (start.wifiOnly && state.type !== 'wifi' && state.type !== 'ethernet') return setState(albumId, 'waiting-wifi');
    const due = !start.checkedAt || Date.now() - Date.parse(start.checkedAt) > CHECK_EVERY_MS;
    const complete = start.files.length > 0 && start.files.every((file) => start.copies[file.key] !== undefined);
    if (!force && !due && complete) return setState(albumId, 'ready');

    setState(albumId, 'getting');
    try {
      let files = await listAll(albumId);
      const edits: KeptAlbum['edits'] = {};
      for (let i = 0; i < files.length; i += 500) {
        const found = await photoEditsApi.lookup(files.slice(i, i + 500).map((file) => file.key));
        for (const edit of found) edits[edit.key] = { recipe: edit.recipe, updatedAt: edit.updatedAt };
      }
      if (!albums.has(albumId)) return;
      // Photos no longer in the album go.
      const keep = new Set(files.map((file) => file.key));
      const copies = { ...albums.get(albumId)!.copies };
      for (const key of Object.keys(copies)) {
        if (keep.has(key)) continue;
        delete copies[key];
        for (const thumb of [false, true]) {
          const gone = copyFile(albumId, key, thumb);
          try {
            if (gone?.exists) gone.delete();
          } catch {
            // Left for the next check.
          }
        }
      }
      let album: KeptAlbum = { ...albums.get(albumId)!, files, edits, copies, checkedAt: new Date().toISOString() };
      albums.set(albumId, album);
      write(album);
      rebuild();

      let missing = files.filter((file) => copies[file.key] === undefined);
      let relisted = false;
      while (missing.length) {
        const queue = [...missing];
        let expired = false;
        const worker = async () => {
          for (let file = queue.shift(); file; file = queue.shift()) {
            if (!albums.has(albumId) || expired) return;
            const now = net;
            if (now && !online(now)) throw new ApiError(0, 'No connection.');
            if (now && album.wifiOnly && now.type !== 'wifi' && now.type !== 'ethernet') throw new ApiError(0, 'Not on Wi‑Fi.');
            const url = displaySourceAtLeast(file, EDIT_EDGE) ?? file.url;
            const target = copyFile(albumId, file.key);
            if (!url || !target) continue;
            try {
              let bytes = await fetchTo(url, target);
              const thumb = copyFile(albumId, file.key, true);
              if (file.thumbnailUrl && thumb) bytes += await fetchTo(file.thumbnailUrl, thumb).catch(() => 0);
              album = { ...albums.get(albumId)!, copies: { ...albums.get(albumId)!.copies, [file.key]: bytes } };
              albums.set(albumId, album);
              rebuild();
            } catch (error) {
              // Addresses are signed for minutes: a long album outlives them.
              if (error instanceof ApiError && (error.status === 403 || error.status === 400)) expired = true;
              else throw error;
            }
          }
        };
        await Promise.all(Array.from({ length: AT_ONCE }, worker));
        album = albums.get(albumId) ?? album;
        write(album);
        if (!expired || relisted) break;
        relisted = true;
        files = await listAll(albumId);
        album = { ...albums.get(albumId)!, files };
        albums.set(albumId, album);
        missing = files.filter((file) => album.copies[file.key] === undefined);
      }
      const last = albums.get(albumId);
      if (last) setState(albumId, last.files.every((file) => last.copies[file.key] !== undefined) ? 'ready' : 'failed');
    } catch (error) {
      if (!albums.has(albumId)) return;
      write(albums.get(albumId)!);
      const offline = !(error instanceof ApiError) || error.status === 0;
      const wifi = albums.get(albumId)!.wifiOnly && !!net && online(net) && net.type !== 'wifi' && net.type !== 'ethernet';
      setState(albumId, wifi ? 'waiting-wifi' : offline ? 'waiting-connection' : 'failed');
    }
  })().finally(() => running.delete(albumId));
  running.set(albumId, run);
  return run;
}

function syncAll(): void {
  for (const albumId of albums.keys()) void syncKeptAlbum(albumId);
}

/** Mounted once with the session: reads what was kept and keeps it current. */
export function useKeptAlbumsSync(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) {
      resetKeptAlbums();
      return undefined;
    }
    loadKeptAlbums(userId);
    let was: { online: boolean; wifi: boolean } | null = null;
    const offNet = NetInfo.addEventListener((state) => {
      net = state;
      const now = { online: online(state), wifi: state.type === 'wifi' || state.type === 'ethernet' };
      // Back online, or onto Wi‑Fi: carry on where it stopped.
      if (!was || (now.online && !was.online) || (now.wifi && !was.wifi)) syncAll();
      was = now;
    });
    const offApp = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncAll();
    });
    return () => {
      offNet();
      offApp.remove();
    };
  }, [userId]);
}
