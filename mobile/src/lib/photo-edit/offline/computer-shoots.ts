import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { ApiError, type StoredFile } from '@/src/api';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { shootsApi, type ShootFlag, type ShootItem, type ShootShare } from '@/src/api/endpoints/shoots';
import { nameFor } from './names';

/**
 * From the computer (board 222): shoots the desktop Library sends with
 * "Edit on my phone", kept on this phone so they edit with no signal.
 *
 * The computer uploads a 2048 px editing copy of each photo; this keeps every
 * copy and its thumbnail, the shoot's list and each photo's edit:
 *   computer-shoots/<account>/<share>/shoot.json, <photo>.jpg, <photo>.t.jpg
 *
 * Edits go through the editor's usual outbox (the copy is a Virgo file, keyed
 * like any other); picks and stars wait here until there is a connection, and
 * the computer collects both. A shoot the computer stops goes from the phone
 * at the next check.
 */

export interface KeptShoot {
  share: ShootShare;
  /** The photos, as last listed. Their addresses go stale; their keys don't. */
  items: ShootItem[];
  /** Each copy's edit when last asked for. */
  edits: Record<string, { recipe: Record<string, unknown> | null; updatedAt: string | null }>;
  /** Copies on the phone, and their size in bytes (copy and thumbnail). */
  copies: Record<string, number>;
  /** Picks and stars made here and not yet sent, by the computer's photo id. */
  marks: Record<string, { flag: ShootFlag; rating: number }>;
  checkedAt: string | null;
}

export type ShootState = 'getting' | 'waiting-connection' | 'ready' | 'failed';

export interface ShootStatus {
  shoot: KeptShoot;
  state: ShootState;
  done: number;
  total: number;
  bytes: number;
}

const AT_ONCE = 3;
/** How often a shoot is listed again, at most, unless asked. */
const CHECK_EVERY_MS = 2 * 60_000;

let owner: string | null = null;
let shoots = new Map<string, KeptShoot>();
let states = new Map<string, ShootState>();
let byKey = new Map<string, string>();
let snapshot: readonly ShootStatus[] = [];
let listed = false;
const listeners = new Set<() => void>();
let net: NetInfoState | null = null;

/** A copy made for the phone by the computer: `users/<id>/shoots/…`. */
export function isShootKey(key: string): boolean {
  return /^users\/[^/]+\/shoots\//.test(key);
}

function root(userId: string): Directory {
  return new Directory(Paths.document, 'computer-shoots', nameFor(userId));
}

function folder(shareId: string): Directory | null {
  return owner ? new Directory(root(owner), nameFor(shareId)) : null;
}

function copyFile(shareId: string, key: string, thumb = false): File | null {
  const dir = folder(shareId);
  return dir ? new File(dir, `${nameFor(key)}${thumb ? '.t' : ''}.jpg`) : null;
}

/** The item with the phone's own marks over it, until they are sent. */
export function markedItem(shoot: KeptShoot, item: ShootItem): ShootItem {
  const mark = shoot.marks[String(item.localId)];
  return mark ? { ...item, ...mark } : item;
}

function rebuild(): void {
  byKey = new Map();
  for (const shoot of shoots.values()) for (const item of shoot.items) byKey.set(item.key, shoot.share.id);
  snapshot = [...shoots.values()]
    .sort((a, b) => b.share.updatedAt.localeCompare(a.share.updatedAt))
    .map((shoot) => {
      const keys = Object.keys(shoot.copies);
      return {
        shoot,
        state: states.get(shoot.share.id) ?? 'ready',
        done: keys.length,
        total: shoot.items.length,
        bytes: keys.reduce((sum, key) => sum + (shoot.copies[key] ?? 0), 0),
      };
    });
  for (const listener of listeners) listener();
}

function write(shoot: KeptShoot): void {
  try {
    const dir = folder(shoot.share.id);
    if (!dir) return;
    dir.create({ intermediates: true, idempotent: true });
    new File(dir, 'shoot.json').write(JSON.stringify(shoot));
  } catch {
    // Out of space: memory still has it until the app closes.
  }
}

function setState(shareId: string, state: ShootState): void {
  if (states.get(shareId) === state) return;
  states.set(shareId, state);
  rebuild();
}

function load(userId: string): void {
  if (owner === userId) return;
  owner = userId;
  shoots = new Map();
  states = new Map();
  listed = false;
  try {
    const dir = root(userId);
    if (dir.exists) {
      for (const entry of dir.list()) {
        if (!(entry instanceof Directory)) continue;
        const manifest = new File(entry, 'shoot.json');
        if (!manifest.exists) continue;
        try {
          const shoot = JSON.parse(manifest.textSync()) as KeptShoot;
          if (shoot?.share?.id && Array.isArray(shoot.items)) {
            shoots.set(shoot.share.id, { ...shoot, edits: shoot.edits ?? {}, copies: shoot.copies ?? {}, marks: shoot.marks ?? {} });
          }
        } catch {
          // Cut short by a full disk: that shoot comes down again.
        }
      }
    }
  } catch {
    // Nothing kept yet.
  }
  rebuild();
}

function reset(): void {
  owner = null;
  shoots = new Map();
  states = new Map();
  listed = false;
  rebuild();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useComputerShoots(): readonly ShootStatus[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

/** Whether the list of shoots has been asked for since the app opened. */
export function computerShootsListed(): boolean {
  return listed;
}

export function useComputerShoot(shareId: string | undefined): ShootStatus | null {
  const all = useComputerShoots();
  return (shareId && all.find((status) => status.shoot.share.id === shareId)) || null;
}

/** The phone's copy of a shoot photo, as a file:// URI. */
export function shootCopy(key: string): string | null {
  return kept(key, false);
}

function kept(key: string, thumb: boolean): string | null {
  const shareId = byKey.get(key);
  try {
    const file = shareId ? copyFile(shareId, key, thumb) : null;
    return file?.exists ? file.uri : null;
  } catch {
    // Read during a render: no file system, no copy, never a crash.
    return null;
  }
}

export function shootThumb(key: string): string | null {
  return kept(key, true);
}

/** A shoot photo's edit as it was at the last check. */
export function shootEdit(key: string): { recipe: Record<string, unknown> | null; updatedAt: string | null } | null {
  const shareId = byKey.get(key);
  return (shareId && shoots.get(shareId)?.edits[key]) || null;
}

/** A shoot photo as the editor takes it: a Virgo file the phone may edit. */
export function shootFile(shoot: KeptShoot, item: ShootItem): StoredFile {
  const copy = shootCopy(item.key);
  const url = item.url ?? copy;
  const longEdge = Math.max(item.width ?? 0, item.height ?? 0) || 2048;
  return {
    key: item.key,
    sizeBytes: shoot.copies[item.key] ?? 0,
    contentType: 'image/jpeg',
    albumId: null,
    createdAt: shoot.share.createdAt,
    url,
    thumbnailUrl: item.thumbnailUrl,
    posterUrl: null,
    proxyUrl: null,
    displaySources: url ? [{ width: longEdge, url }] : [],
    hlsUrl: null,
    blurDataUrl: null,
    downloadUrl: url,
    originalName: item.name,
    width: item.width,
    height: item.height,
    durationMs: null,
    mediaTitle: null,
    mediaArtist: null,
    processingStatus: 'ready',
    takenAt: item.taken,
    sectionId: null,
    picked: false,
    capabilities: { download: true, delete: false, manage: true },
  };
}

function online(state: NetInfoState | null): boolean {
  return !!state && state.isConnected !== false && state.isInternetReachable !== false;
}

/** Picks a photo, rejects it or stars it: here now, on the computer when it can. */
export function markShootPhoto(shareId: string, localId: number, change: { flag?: ShootFlag; rating?: number }): void {
  const shoot = shoots.get(shareId);
  const item = shoot?.items.find((entry) => entry.localId === localId);
  if (!shoot || !item) return;
  const now = markedItem(shoot, item);
  const next: KeptShoot = {
    ...shoot,
    marks: { ...shoot.marks, [String(localId)]: { flag: change.flag ?? now.flag, rating: change.rating ?? now.rating } },
  };
  shoots.set(shareId, next);
  write(next);
  rebuild();
  void sendMarks(shareId);
}

const sending = new Map<string, Promise<void>>();

function sendMarks(shareId: string): Promise<void> {
  const already = sending.get(shareId);
  if (already) return already.then(() => sendMarks(shareId));
  const run = (async () => {
    if (net && !online(net)) return;
    for (;;) {
      const shoot = shoots.get(shareId);
      const entry = shoot && Object.entries(shoot.marks)[0];
      if (!shoot || !entry) return;
      const [localId, mark] = entry;
      try {
        await shootsApi.setMarks(shareId, Number(localId), mark);
      } catch (error) {
        // Gone on the computer's side: nothing to send it to.
        if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 400)) return;
      }
      const after = shoots.get(shareId);
      if (!after) return;
      const marks = { ...after.marks };
      // A newer mark made while this one was on its way waits for the next turn.
      if (marks[localId]?.flag === mark.flag && marks[localId]?.rating === mark.rating) delete marks[localId];
      const items = after.items.map((item) => (String(item.localId) === localId ? { ...item, ...mark } : item));
      const next = { ...after, marks, items };
      shoots.set(shareId, next);
      write(next);
      rebuild();
    }
  })().finally(() => sending.delete(shareId));
  sending.set(shareId, run);
  return run;
}

function drop(shareId: string): void {
  shoots.delete(shareId);
  states.delete(shareId);
  rebuild();
  try {
    const dir = folder(shareId);
    if (dir?.exists) dir.delete();
  } catch {
    // Something has a copy open; the next check takes it.
  }
}

async function fetchTo(url: string, file: File): Promise<number> {
  const response = await fetch(url);
  if (!response.ok) throw new ApiError(response.status, `The copy could not be fetched (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  file.write(bytes);
  return bytes.length;
}

const running = new Map<string, Promise<void>>();

/** Brings one shoot up to date: its list, the edits, the copies not yet here. */
function syncShoot(share: ShootShare, force: boolean): Promise<void> {
  const shareId = share.id;
  const already = running.get(shareId);
  if (already) return already;
  const run = (async () => {
    let shoot = shoots.get(shareId) ?? { share, items: [], edits: {}, copies: {}, marks: {}, checkedAt: null };
    const due = !shoot.checkedAt || Date.now() - Date.parse(shoot.checkedAt) > CHECK_EVERY_MS || shoot.share.updatedAt !== share.updatedAt;
    const complete = shoot.items.length > 0 && shoot.items.every((item) => shoot.copies[item.key] !== undefined);
    shoots.set(shareId, { ...shoot, share });
    if (!force && !due && complete) {
      setState(shareId, 'ready');
      return;
    }
    setState(shareId, 'getting');
    try {
      await sendMarks(shareId);
      const items = await shootsApi.items(shareId);
      const edits: KeptShoot['edits'] = {};
      for (let i = 0; i < items.length; i += 500) {
        const found = await photoEditsApi.lookup(items.slice(i, i + 500).map((item) => item.key));
        for (const edit of found) edits[edit.key] = { recipe: edit.recipe, updatedAt: edit.updatedAt };
      }
      if (!shoots.has(shareId)) return;
      const keep = new Set(items.map((item) => item.key));
      const copies = { ...shoots.get(shareId)!.copies };
      for (const key of Object.keys(copies)) {
        if (keep.has(key)) continue;
        delete copies[key];
        for (const thumb of [false, true]) {
          try {
            const gone = copyFile(shareId, key, thumb);
            if (gone?.exists) gone.delete();
          } catch {
            // Left for the next check.
          }
        }
      }
      shoot = { ...shoots.get(shareId)!, share, items, edits, copies, checkedAt: new Date().toISOString() };
      shoots.set(shareId, shoot);
      write(shoot);
      rebuild();

      const queue = items.filter((item) => copies[item.key] === undefined && item.url);
      const worker = async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          if (!shoots.has(shareId)) return;
          if (net && !online(net)) throw new ApiError(0, 'No connection.');
          let target: File | null = null;
          try {
            target = copyFile(shareId, item.key);
          } catch {
            // No file system to keep it in.
          }
          if (!target || !item.url) continue;
          let bytes = await fetchTo(item.url, target);
          const thumb = copyFile(shareId, item.key, true);
          if (item.thumbnailUrl && thumb) bytes += await fetchTo(item.thumbnailUrl, thumb).catch(() => 0);
          const now = shoots.get(shareId);
          if (!now) return;
          shoots.set(shareId, { ...now, copies: { ...now.copies, [item.key]: bytes } });
          rebuild();
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      const last = shoots.get(shareId);
      if (!last) return;
      write(last);
      setState(shareId, last.items.every((item) => last.copies[item.key] !== undefined) ? 'ready' : 'failed');
    } catch (error) {
      const now = shoots.get(shareId);
      if (!now) return;
      write(now);
      if (error instanceof ApiError && error.status === 404) return drop(shareId);
      setState(shareId, !(error instanceof ApiError) || error.status === 0 ? 'waiting-connection' : 'failed');
    }
  })().finally(() => running.delete(shareId));
  running.set(shareId, run);
  return run;
}

let listing: Promise<void> | null = null;

/** Asks for the shoots again, drops the ones the computer stopped, and brings each up to date. */
export function syncComputerShoots({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (listing) return listing;
  listing = (async () => {
    if (!owner) return;
    const state = net ?? (await NetInfo.fetch());
    if (!online(state)) {
      for (const shareId of shoots.keys()) setState(shareId, 'waiting-connection');
      return;
    }
    let shares: ShootShare[];
    try {
      shares = await shootsApi.list();
    } catch {
      return;
    }
    listed = true;
    const live = new Set(shares.map((share) => share.id));
    for (const shareId of [...shoots.keys()]) if (!live.has(shareId)) drop(shareId);
    rebuild();
    await Promise.all(shares.map((share) => syncShoot(share, force)));
  })().finally(() => {
    listing = null;
  });
  return listing;
}

/** Mounted once with the session: reads what was kept and keeps it current. */
export function useComputerShootsSync(userId: string | undefined): void {
  useEffect(() => {
    if (!userId) {
      reset();
      return undefined;
    }
    load(userId);
    let was: boolean | null = null;
    const offNet = NetInfo.addEventListener((state) => {
      net = state;
      const now = online(state);
      if (was === null || (now && !was)) void syncComputerShoots();
      was = now;
    });
    const offApp = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncComputerShoots();
    });
    return () => {
      offNet();
      offApp.remove();
    };
  }, [userId]);
}

/** The photos a shoot's grid is showing, for the one-photo view to swipe through in the same order. */
let loupe: number[] = [];

export function handToShootLoupe(localIds: number[]): void {
  loupe = localIds;
}

export function shootLoupe(): number[] {
  return loupe;
}
