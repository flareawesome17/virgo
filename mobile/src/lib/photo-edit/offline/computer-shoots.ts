import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { ApiError, type StoredFile } from '@/src/api';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { FOUND_MATTES, SHOOT_MATTE_KEYS, shootsApi, type ShootFlag, type ShootItem, type ShootShare } from '@/src/api/endpoints/shoots';
import { nameFor } from './names';

/**
 * From the computer (board 222): shoots the desktop Library sends with
 * "Edit on my phone", kept on this phone so they edit with no signal.
 *
 * The computer uploads a 2048 px editing copy of each photo; this keeps every
 * copy and its thumbnail, the shoot's list, each photo's edit, and the
 * subject, sky and people the computer found on it (boards 232–233):
 *   computer-shoots/<account>/<share>/shoot.json, <photo>.jpg, <photo>.t.jpg,
 *   <photo>.m.<subject|sky|person|…>.png
 *
 * Copies and mattes wait for Wi‑Fi unless mobile data is allowed, or asked
 * for once for a shoot (boards 230–231). Edits, picks and stars go on any
 * connection: they're tiny.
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
  /** Mattes kept for a copy: when the computer made the newest, which, and their bytes. */
  mattes: Record<string, { at: string; models: string[]; bytes: number }>;
  /** Picks and stars made here and not yet sent, by the computer's photo id. */
  marks: Record<string, { flag: ShootFlag; rating: number }>;
  checkedAt: string | null;
}

export type ShootState = 'getting' | 'waiting-connection' | 'waiting-wifi' | 'ready' | 'failed';

export interface ShootStatus {
  shoot: KeptShoot;
  state: ShootState;
  done: number;
  total: number;
  bytes: number;
  /** What the copies (and mattes) still to come take, about. */
  bytesLeft: number;
}

/** A copy's size before any has come down, about. */
const COPY_BYTES = 1.2 * 1024 * 1024;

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
/** Copies may come down on mobile data (board 231). Off by default, kept on this phone. */
let mobileData = false;
/** Shoots asked for now on mobile data, just this once. */
const onceNow = new Set<string>();
let copyRules: { mobileData: boolean; onMobileData: boolean } = { mobileData: false, onMobileData: false };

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

function matteFile(shareId: string, key: string, model: string): File | null {
  const dir = folder(shareId);
  return dir ? new File(dir, `${nameFor(key)}.m.${model.replace(/[^a-z0-9-]/g, '')}.png`) : null;
}

function settingsFile(): File {
  return new File(new Directory(Paths.document, 'computer-shoots'), 'settings.json');
}

function onMobileData(state: NetInfoState | null): boolean {
  return !!state && state.type === 'cellular';
}

/** Copies and mattes for this shoot wait: on mobile data, not allowed, not asked for now. */
function waitsForWifi(shareId: string): boolean {
  return onMobileData(net) && !mobileData && !onceNow.has(shareId);
}

function publishRules(): void {
  const next = { mobileData, onMobileData: onMobileData(net) };
  if (next.mobileData === copyRules.mobileData && next.onMobileData === copyRules.onMobileData) return;
  copyRules = next;
  for (const listener of listeners) listener();
}

class WaitForWifi extends Error {}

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
      const bytes = keys.reduce((sum, key) => sum + (shoot.copies[key] ?? 0) + (shoot.mattes[key]?.bytes ?? 0), 0);
      const left = Math.max(0, shoot.items.length - keys.length);
      return {
        shoot,
        state: states.get(shoot.share.id) ?? 'ready',
        done: keys.length,
        total: shoot.items.length,
        bytes,
        bytesLeft: left * (keys.length ? bytes / keys.length : COPY_BYTES),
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
    const saved = settingsFile();
    mobileData = saved.exists ? (JSON.parse(saved.textSync()) as { mobileData?: boolean }).mobileData === true : false;
  } catch {
    mobileData = false;
  }
  publishRules();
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
            shoots.set(shoot.share.id, { ...shoot, edits: shoot.edits ?? {}, copies: shoot.copies ?? {}, mattes: shoot.mattes ?? {}, marks: shoot.marks ?? {} });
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

/** Whether copies may use mobile data, and whether the phone is on it now (boards 230–231). */
export function useCopyRules(): { mobileData: boolean; onMobileData: boolean } {
  return useSyncExternalStore(subscribe, () => copyRules, () => copyRules);
}

/** Lets copies come down on mobile data, or keeps them for Wi‑Fi. Kept on this phone. */
export function setCopiesOnMobileData(on: boolean): void {
  mobileData = on;
  try {
    const file = settingsFile();
    file.parentDirectory.create({ intermediates: true, idempotent: true });
    file.write(JSON.stringify({ mobileData: on }));
  } catch {
    // Kept until the app closes.
  }
  publishRules();
  if (on) void syncComputerShoots({ force: true });
}

/** Gets one shoot's copies now on mobile data, just this once. */
export function getShootNow(shareId: string): void {
  onceNow.add(shareId);
  const shoot = shoots.get(shareId);
  if (shoot) void syncShoot(shoot.share, true);
}

/**
 * What the add-mask sheet says of a copy from the computer: the computer's
 * name, whether it finds subjects, skies and people for this shoot, and how
 * far it has got. Null for a photo that isn't one.
 */
export function shootFinding(key: string): ShootFinding | null {
  const shareId = byKey.get(key);
  const shoot = shareId ? shoots.get(shareId) : null;
  if (!shoot) return null;
  const isFound = (item: ShootItem) => FOUND_MATTES.every((model) => item.mattes?.includes(model));
  const item = shoot.items.find((entry) => entry.key === key);
  return {
    computer: shoot.share.computer,
    on: shoot.share.findMattes === true,
    found: shoot.items.filter(isFound).length,
    total: shoot.items.length,
    thisOne: !!item && isFound(item),
  };
}

export interface ShootFinding {
  /** The computer's name, as it names itself. */
  computer: string | null;
  /** It finds subjects, skies and people for this shoot. */
  on: boolean;
  /** Photos it has found, of the shoot's. */
  found: number;
  total: number;
  /** This photo is found on the computer (it may not have come down yet). */
  thisOne: boolean;
}

/** A matte the computer found for a copy, kept on this phone; null until it came down. */
export function shootMatte(key: string, model: string): { file: File; madeAt: string } | null {
  const shareId = byKey.get(key);
  const kept = shareId ? shoots.get(shareId)?.mattes[key] : undefined;
  if (!shareId || !kept?.models.includes(model)) return null;
  try {
    const file = matteFile(shareId, key, model);
    return file?.exists ? { file, madeAt: kept.at } : null;
  } catch {
    return null;
  }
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
  onceNow.delete(shareId);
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
    let shoot = shoots.get(shareId) ?? { share, items: [], edits: {}, copies: {}, mattes: {}, marks: {}, checkedAt: null };
    const due = !shoot.checkedAt || Date.now() - Date.parse(shoot.checkedAt) > CHECK_EVERY_MS || shoot.share.updatedAt !== share.updatedAt;
    const complete = shoot.items.length > 0 && shoot.items.every((item) => shoot.copies[item.key] !== undefined && !matteDue(shoot, item));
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
      const mattes = { ...shoots.get(shareId)!.mattes };
      for (const key of new Set([...Object.keys(copies), ...Object.keys(mattes)])) {
        if (keep.has(key)) continue;
        const files = [copyFile(shareId, key, false), copyFile(shareId, key, true), ...(mattes[key]?.models ?? []).map((model) => matteFile(shareId, key, model))];
        delete copies[key];
        delete mattes[key];
        for (const gone of files) {
          try {
            if (gone?.exists) gone.delete();
          } catch {
            // Left for the next check.
          }
        }
      }
      shoot = { ...shoots.get(shareId)!, share, items, edits, copies, mattes, checkedAt: new Date().toISOString() };
      shoots.set(shareId, shoot);
      write(shoot);
      rebuild();

      const queue = items.filter((item) => copies[item.key] === undefined && item.url);
      if ((queue.length || items.some((item) => matteDue(shoot, item))) && waitsForWifi(shareId)) throw new WaitForWifi();
      const worker = async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          if (!shoots.has(shareId)) return;
          if (net && !online(net)) throw new ApiError(0, 'No connection.');
          if (waitsForWifi(shareId)) throw new WaitForWifi();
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
      await getMattes(shareId);
      const last = shoots.get(shareId);
      if (!last) return;
      write(last);
      const done = last.items.every((item) => last.copies[item.key] !== undefined && !matteDue(last, item));
      if (done) onceNow.delete(shareId);
      setState(shareId, done ? 'ready' : 'failed');
    } catch (error) {
      const now = shoots.get(shareId);
      if (!now) return;
      write(now);
      if (error instanceof WaitForWifi) return setState(shareId, 'waiting-wifi');
      if (error instanceof ApiError && error.status === 404) return drop(shareId);
      setState(shareId, !(error instanceof ApiError) || error.status === 0 ? 'waiting-connection' : 'failed');
    }
  })().finally(() => running.delete(shareId));
  running.set(shareId, run);
  return run;
}

/** A copy the computer found mattes for that this phone hasn't kept, or kept older ones of. */
function matteDue(shoot: KeptShoot, item: ShootItem): boolean {
  return !!item.mattesAt && (item.mattes?.length ?? 0) > 0 && shoot.mattes[item.key]?.at !== item.mattesAt;
}

/** The mattes the computer found, kept beside each copy, a few photos a call. */
async function getMattes(shareId: string): Promise<void> {
  const start = shoots.get(shareId);
  if (!start) return;
  const due = start.items.filter((item) => start.copies[item.key] !== undefined && matteDue(start, item));
  for (let i = 0; i < due.length; i += SHOOT_MATTE_KEYS) {
    if (!shoots.has(shareId)) return;
    if (net && !online(net)) throw new ApiError(0, 'No connection.');
    if (waitsForWifi(shareId)) throw new WaitForWifi();
    const batch = due.slice(i, i + SHOOT_MATTE_KEYS);
    const found = await shootsApi.mattes(shareId, batch.map((item) => item.key));
    const kept: KeptShoot['mattes'] = {};
    for (const item of batch) {
      const mine = found.filter((matte) => matte.key === item.key);
      let bytes = 0;
      const models: string[] = [];
      for (const matte of mine) {
        const file = matteFile(shareId, item.key, matte.model);
        if (!file) continue;
        file.write(matte.png, { encoding: 'base64' });
        bytes += Math.floor((matte.png.length * 3) / 4);
        models.push(matte.model);
      }
      // As listed: a find made since shows a newer time at the next check, and comes down then.
      kept[item.key] = { at: item.mattesAt ?? '', models, bytes };
    }
    const now = shoots.get(shareId);
    if (!now) return;
    shoots.set(shareId, { ...now, mattes: { ...now.mattes, ...kept } });
    rebuild();
  }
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
    let wasData = false;
    const offNet = NetInfo.addEventListener((state) => {
      net = state;
      publishRules();
      const now = online(state);
      const data = onMobileData(state);
      // Online again, or off mobile data onto Wi‑Fi: what waited comes down.
      if (was === null || (now && !was) || (now && wasData && !data)) void syncComputerShoots();
      was = now;
      wasData = data;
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
