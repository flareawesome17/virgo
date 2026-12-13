'use client';

/**
 * Send to Virgo's queue runner (L3).
 *
 * Runs in the desktop app on whatever page is open, while someone is signed
 * in, so a send carries on through the rest of the app; the queue itself is
 * in the catalog (app/desktop-library/sends), so quitting, a reload or a lost
 * connection only pauses it, and it picks up at the next photo.
 *
 * One photo is drawn at a time — the graphics card does one thing at once —
 * while the next one develops on the decoder and up to four finished copies
 * upload. A photo that can't be sent is set aside with the reason; what stops
 * the whole send (no connection, storage full, the album gone, the drive
 * unplugged) leaves every photo still to go waiting.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { albumSectionsApi, albumsApi, ApiError, isStorageFull, storageApi, type AlbumSection } from '@/api';
import { IS_DESKTOP } from '@/lib/desktop';
import { PhotoEngine } from '@/lib/photo-edit/engine';
import { sameSection } from '@/lib/library/send-plan';
import type { LibraryRoot, LibrarySend, NewSend, SendItem } from '@/lib/library/types';
import { countText } from '@/lib/library/view';
import { libraryApi } from './library-api';
import { draw, lensContext, prepare, type LensContext, type Prepared } from './send-render';
import { startRoundTrip, stopRoundTrip } from './round-trip';
import { startPhoneSync, stopPhoneSync } from './phone-sync';

/** Copies uploading at once. */
export const SEND_UPLOADS = 4;
/** How long to wait before looking again after losing the connection. */
const OFFLINE_RETRY_MS = 20_000;
/** How often an idle runner looks for new sends anyway. */
const IDLE_MS = 30_000;
/** The hidden engine is let go once nothing has been drawn for this long. */
const ENGINE_IDLE_MS = 30_000;

export const STORAGE_FULL_TEXT = 'Your Virgo storage is full. Free some space or get more, then press Try again.';
const ALBUM_GONE_TEXT = 'The album isn’t there any more, or you can’t add to it now. Cancel this send and send the photos again.';
const SIGN_IN_TEXT = 'Sign in to Virgo again, then press Try again.';
const NOT_IN_ALBUM_TEXT = 'This photo isn’t in the album any more, so there’s nothing to update. Skip it, or send it again.';

export interface Working {
  photoId: number;
  name: string;
  stage: 'reading' | 'drawing' | 'uploading';
  /** 0–1 while uploading. */
  progress: number;
}

export interface SenderState {
  /** The account sends run as; null when signed out (sends wait). */
  account: string | null;
  sends: LibrarySend[];
  /** The send being worked on. */
  activeId: number | null;
  /** Waiting for a connection. */
  offline: boolean;
  working: Working[];
  bytesPerSecond: number | null;
  /** The list has been read once. */
  ready: boolean;
}

const INITIAL: SenderState = { account: null, sends: [], activeId: null, offline: false, working: [], bytesPerSecond: null, ready: false };
let state: SenderState = INITIAL;
const listeners = new Set<() => void>();

function publish(change: Partial<SenderState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The queue as it stands, for the Library's button and the Sending view. */
export function useSender(): SenderState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}

// ---------------------------------------------------------------- waking and the list

let wakeUp: (() => void) | null = null;

function nap(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      if (wakeUp === done) wakeUp = null;
      resolve();
    }
    wakeUp = done;
  });
}

/** Looks at the queue again now (a send was added, a connection came back). */
export function wakeSender(): void {
  wakeUp?.();
}

let listTimer: ReturnType<typeof setTimeout> | null = null;

/** Reads the list again, at most once a second while photos are going up. */
function refreshSoon(): void {
  if (listTimer) return;
  listTimer = setTimeout(() => {
    listTimer = null;
    void refreshSends();
  }, 1000);
}

export async function refreshSends(): Promise<void> {
  try {
    publish({ sends: await libraryApi.sends(), ready: true });
  } catch {
    // The local server is restarting; the next look gets it.
  }
}

// ---------------------------------------------------------------- the engine

let engine: PhotoEngine | null = null;
let engineIdle: ReturnType<typeof setTimeout> | null = null;

/** The engine, for the phone's copies too (phone-sync.ts): one picture on the graphics card at a time. */
export function libraryEngine(): PhotoEngine {
  return engineNow();
}

/** Lets the engine go once nothing has drawn for a while. */
export function libraryEngineDone(): void {
  letEngineGoSoon();
}

/** A send is being worked on: the phone's copies wait for it. */
export function senderBusy(): boolean {
  return state.activeId != null;
}

function engineNow(): PhotoEngine {
  if (engineIdle) clearTimeout(engineIdle);
  engineIdle = null;
  if (engine && !engine.lost) return engine;
  engine?.dispose();
  engine = new PhotoEngine(document.createElement('canvas'));
  return engine;
}

function letEngineGoSoon(): void {
  if (engineIdle) clearTimeout(engineIdle);
  engineIdle = setTimeout(() => {
    engine?.dispose();
    engine = null;
    engineIdle = null;
  }, ENGINE_IDLE_MS);
}

// ---------------------------------------------------------------- progress

const working = new Map<number, Working>();
const inFlight = new Map<number, number>();
let doneBytes = 0;
let samples: { at: number; bytes: number }[] = [];
let lastSample = 0;

function setWorking(item: SendItem, stage: Working['stage'], progress = 0): void {
  working.set(item.photoId, { photoId: item.photoId, name: item.name, stage, progress });
  publish({ working: [...working.values()] });
}

function clearWorking(item: SendItem): void {
  working.delete(item.photoId);
  inFlight.delete(item.photoId);
  publish({ working: [...working.values()] });
}

function sample(): void {
  const now = Date.now();
  if (now - lastSample < 500) return;
  lastSample = now;
  let bytes = doneBytes;
  for (const value of inFlight.values()) bytes += value;
  samples.push({ at: now, bytes });
  samples = samples.filter((s) => now - s.at <= 8000);
  const first = samples[0];
  const span = (now - first.at) / 1000;
  publish({ bytesPerSecond: span >= 2 ? Math.max(0, (bytes - first.bytes) / span) : null });
}

// ---------------------------------------------------------------- what went wrong

/** A reason the whole send stops, written onto it. */
class SendStop extends Error {}

function offline(err: unknown): boolean {
  return (err instanceof ApiError && err.isNetworkError) || (err instanceof TypeError && /fetch/i.test(err.message));
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Something went wrong with this photo.';
}

/** "D:" on Windows, the volume's name on a Mac, or the shoot's name. */
export function driveOf(root: Pick<LibraryRoot, 'path' | 'name'> | undefined): string {
  if (!root) return 'its drive';
  const windows = root.path.match(/^([A-Za-z]:)/);
  if (windows) return windows[1].toUpperCase();
  const volume = root.path.match(/^\/Volumes\/([^/]+)/);
  return volume ? volume[1] : root.name;
}

// ---------------------------------------------------------------- the run

let runId = 0;
let current: AbortController | null = null;
/** Sends whose finish was already said. */
const announced = new Set<number>();

export function startSender(account: string): void {
  if (state.account === account) return;
  stopSender();
  publish({ account });
  void loop(++runId, account);
}

/** No account to send as: the sends are listed, waiting for a connection or a sign-in. */
function holdSender(unreachable: boolean): void {
  stopSender();
  publish({ offline: unreachable });
  void refreshSends();
}

export function stopSender(): void {
  runId += 1;
  current?.abort();
  wakeSender();
  working.clear();
  publish({ account: null, activeId: null, working: [], offline: false, bytesPerSecond: null });
}

async function loop(id: number, account: string): Promise<void> {
  while (id === runId) {
    let sends: LibrarySend[];
    try {
      sends = await libraryApi.sends();
    } catch {
      await nap(10_000);
      continue;
    }
    if (id !== runId) return;
    publish({ sends, ready: true });
    const send = sends.find((s) => s.account === account && s.finishedAt == null && s.waiting > 0 && !s.paused && !s.problem);
    if (!send) {
      publish({ activeId: null, offline: false, bytesPerSecond: null });
      await nap(IDLE_MS);
      continue;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      publish({ activeId: send.id, offline: true });
      await nap(OFFLINE_RETRY_MS);
      continue;
    }
    const controller = new AbortController();
    current = controller;
    publish({ activeId: send.id, offline: false });
    let moved = false;
    try {
      moved = await work(send, controller.signal);
    } catch (err) {
      if (controller.signal.aborted) {
        // Paused, cancelled or signed out: whatever asked has moved on.
      } else if (offline(err)) {
        publish({ offline: true });
        await nap(OFFLINE_RETRY_MS);
      } else {
        const problem = err instanceof SendStop ? err.message : `The send stopped: ${messageOf(err)}`;
        await libraryApi.changeSend(send.id, { problem }).catch(() => undefined);
      }
    } finally {
      if (current === controller) current = null;
      working.clear();
      inFlight.clear();
      publish({ working: [] });
      letEngineGoSoon();
    }
    await refreshSends();
    // Finished: said once, wherever in the app the person is.
    const ended = state.sends.find((s) => s.id === send.id);
    if (ended?.finishedAt != null && !announced.has(send.id)) {
      announced.add(send.id);
      const photos = `${countText(ended.sent)} photo${ended.sent === 1 ? '' : 's'}`;
      const said = ended.auto ? `Brought ${ended.albumName} up to date: ${photos}` : `Sent ${photos} to ${ended.albumName}`;
      if (ended.failed) toast.warning(said, { description: `${countText(ended.failed)} couldn’t be sent. They’re listed in the Photo editor.` });
      else toast.success(said);
    }
    // Nothing moved and nothing said why: wait a little rather than spin.
    if (!moved && id === runId) await nap(5000);
  }
}

/**
 * Sends what is waiting of `send`, in order. True when at least one photo
 * was sent or set aside.
 */
async function work(send: LibrarySend, signal: AbortSignal): Promise<boolean> {
  let moved = false;

  // A new album is made now that there is a connection.
  let albumId = send.albumId;
  if (!albumId) {
    if (!send.workspaceId) throw new SendStop('This send has no album to go to. Cancel it and send the photos again.');
    try {
      albumId = (await albumsApi.create({ workspace_id: send.workspaceId, name: send.albumName })).id;
    } catch (err) {
      if (offline(err)) throw err;
      throw new SendStop(`Virgo couldn’t make the album “${send.albumName}”: ${messageOf(err)}`);
    }
    await libraryApi.changeSend(send.id, { albumId });
  }
  const album = albumId;

  // Sections by name, made the first time a photo needs one.
  const sections = new Map(Object.entries(send.sectionIds));
  let albumSections: AlbumSection[] | null = null;
  const sectionId = async (name: string | null): Promise<string | null> => {
    if (!send.sections || !name) return null;
    const known = sections.get(name);
    if (known) return known;
    albumSections ??= (await albumSectionsApi.list(album)).data;
    let found = albumSections.find((s) => sameSection(s.name, name));
    if (!found) {
      found = await albumSectionsApi.create(album, name);
      albumSections.push(found);
    }
    sections.set(name, found.id);
    await libraryApi.changeSend(send.id, { sectionIds: Object.fromEntries(sections) });
    return found.id;
  };

  const roots = await libraryApi.roots();
  const lens: LensContext = await lensContext();

  const fail = async (item: SendItem, error: string) => {
    moved = true;
    await libraryApi.changeSendItem({ sendId: send.id, photoId: item.photoId, state: 'failed', error });
    refreshSoon();
  };

  // A whole drive unplugged stops the send; one file gone is set aside.
  const gone = (item: SendItem): string | null => {
    const root = roots.find((r) => r.id === item.root);
    if (!root || !root.online) throw new SendStop(`The drive these photos are on (${driveOf(root)}) isn’t plugged in. Plug it in, then press Try again.`);
    return item.missing ? `The file isn’t on ${driveOf(root)} any more. Plug the drive in, or skip it.` : null;
  };

  let fatal: unknown = null;
  const uploads = new Set<Promise<void>>();
  // Uploads stop with the run. Left going after it, one could finish while the
  // next run sends the same photo again.
  const uploadsStop = new AbortController();
  const stopUploads = () => uploadsStop.abort();
  signal.addEventListener('abort', stopUploads);

  const upload = async (item: SendItem, blob: Blob, name: string, editAt: number) => {
    setWorking(item, 'uploading', 0);
    try {
      const file = new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
      const result = await storageApi.uploadFile(file, {
        contentType: 'image/jpeg',
        scope: 'albums',
        albumId: album,
        // An update goes in place of the copy already there (L4): its link,
        // the client's pick and its section stay.
        replacing: item.replaces ?? undefined,
        signal: uploadsStop.signal,
        onProgress: (fraction) => {
          inFlight.set(item.photoId, fraction * file.size);
          const was = working.get(item.photoId);
          if (was && (fraction >= 1 || fraction - was.progress >= 0.05)) setWorking(item, 'uploading', fraction);
          sample();
        },
      });
      inFlight.delete(item.photoId);
      doneBytes += file.size;
      // The photo is in the album now; a section that couldn't be set doesn't undo that.
      if (!item.replaces) {
        try {
          const section = await sectionId(item.section);
          if (section) await albumSectionsApi.assign(album, [result.key], section);
        } catch {
          // It stays unsorted in the album.
        }
      }
      await libraryApi.changeSendItem({ sendId: send.id, photoId: item.photoId, state: 'sent', key: result.key, bytes: file.size, editAt });
      moved = true;
      refreshSoon();
    } catch (err) {
      if (uploadsStop.signal.aborted) return;
      // The photo being updated was deleted from the album: only it is affected.
      if (item.replaces && err instanceof ApiError && err.status === 404) {
        await fail(item, NOT_IN_ALBUM_TEXT);
        return;
      }
      const stop = offline(err)
        ? err
        : isStorageFull(err)
          ? new SendStop(STORAGE_FULL_TEXT)
          : err instanceof ApiError && err.isAuthError
            ? new SendStop(SIGN_IN_TEXT)
            : err instanceof ApiError && (err.status === 404 || err.status === 403)
              ? new SendStop(ALBUM_GONE_TEXT)
              : null;
      if (!stop) {
        await fail(item, messageOf(err));
        return;
      }
      // The whole send stops: the other uploads would meet the same thing.
      fatal ??= stop;
      // Said now, not once the other uploads have worn out their retries.
      if (stop === err) publish({ offline: true });
      stopUploads();
    } finally {
      clearWorking(item);
    }
  };

  // Waiting photos, a few at a time, in the order they go.
  const pending: SendItem[] = [];
  let fetchedTo = -1;
  let exhausted = false;
  const refill = async () => {
    if (exhausted || pending.length >= 3) return;
    const more = await libraryApi.sendItems(send.id, 'waiting', 16, fetchedTo);
    if (!more.length) exhausted = true;
    else fetchedTo = more[more.length - 1].position;
    pending.push(...more);
  };

  const caps = engineNow();
  let ahead: { item: SendItem; promise: Promise<Prepared> } | null = null;
  const startPrepare = (item: SendItem) => {
    const promise = prepare(item, caps, signal, send.longEdge);
    promise.catch(() => undefined);
    return { item, promise };
  };

  try {
    while (!signal.aborted) {
      if (fatal) throw fatal;
      await refill();
      const item = pending.shift();
      if (!item) break;
      const missing = gone(item);
      if (missing) {
        await fail(item, missing);
        continue;
      }

      setWorking(item, 'reading');
      const job: { item: SendItem; promise: Promise<Prepared> } = ahead && ahead.item === item ? ahead : startPrepare(item);
      ahead = null;
      let prepared: Prepared;
      try {
        prepared = await job.promise;
      } catch (err) {
        clearWorking(item);
        if (signal.aborted || offline(err)) throw err;
        await fail(item, messageOf(err));
        continue;
      }

      // The next photo develops while this one draws.
      await refill();
      if (pending[0] && !pending[0].missing) ahead = startPrepare(pending[0]);

      setWorking(item, 'drawing');
      let copy: { blob: Blob; name: string } | null = null;
      const { editAt } = prepared;
      try {
        try {
          copy = await draw(prepared, engineNow(), { longEdge: send.longEdge, quality: send.quality }, lens);
        } catch (err) {
          // Graphics that went away are made again once.
          if (!engine?.lost) throw err;
          copy = await draw(prepared, engineNow(), { longEdge: send.longEdge, quality: send.quality }, lens);
        }
      } catch (err) {
        clearWorking(item);
        await fail(item, messageOf(err));
      } finally {
        prepared.release();
      }
      if (!copy) continue;

      while (uploads.size >= SEND_UPLOADS) await Promise.race(uploads);
      if (fatal) throw fatal;
      const sending: Promise<void> = upload(item, copy.blob, copy.name, editAt).finally(() => uploads.delete(sending));
      uploads.add(sending);
    }
    await Promise.allSettled([...uploads]);
    if (fatal) throw fatal;
  } finally {
    stopUploads();
    await Promise.allSettled([...uploads]);
    signal.removeEventListener('abort', stopUploads);
    const left = ahead as { promise: Promise<Prepared> } | null;
    if (left) void left.promise.then((p) => p.release(), () => undefined);
  }
  return moved;
}

// ---------------------------------------------------------------- what the screens do

export async function queueSend(input: NewSend): Promise<LibrarySend> {
  const made = await libraryApi.createSend(input);
  await refreshSends();
  wakeSender();
  return made;
}

export async function pauseSend(id: number, paused: boolean): Promise<void> {
  await libraryApi.changeSend(id, { paused });
  if (paused && state.activeId === id) current?.abort();
  await refreshSends();
  wakeSender();
}

/** Stops it; what it already sent stays in the album. */
export async function cancelSend(id: number): Promise<void> {
  if (state.activeId === id) current?.abort();
  await libraryApi.cancelSend(id);
  await refreshSends();
  wakeSender();
}

/** Clears what stopped it and puts the photos it couldn't send back in line. */
export async function retrySend(id: number): Promise<void> {
  await libraryApi.changeSend(id, { problem: null, paused: false });
  await libraryApi.retrySend(id);
  await refreshSends();
  wakeSender();
}

export async function retryPhoto(item: SendItem): Promise<void> {
  await libraryApi.changeSendItem({ sendId: item.sendId, photoId: item.photoId, state: 'waiting' });
  await refreshSends();
  wakeSender();
}

export async function skipPhoto(item: SendItem): Promise<void> {
  await libraryApi.changeSendItem({ sendId: item.sendId, photoId: item.photoId, state: 'skipped', error: item.error });
  await refreshSends();
}

/**
 * Runs the queue for the signed-in account, in the desktop app. Mounted once,
 * above every page; signing out (or in as someone else) stops it, and the
 * sends it held wait for their own account.
 */
/**
 * Runs the queue for the account Virgo confirmed. Opened offline, the app
 * can't confirm one (useAuth believes no saved session until the API has), so
 * the sends are shown waiting for a connection and the session is asked
 * about again until it answers.
 */
export function useLibrarySender(
  session: { account: string | undefined; checking: boolean; unreachable: boolean },
  recheck: () => void,
): void {
  const { account, checking, unreachable } = session;
  useEffect(() => {
    if (!IS_DESKTOP || checking) return;
    if (account) {
      startSender(account);
      startRoundTrip(account);
      startPhoneSync(account);
    } else {
      holdSender(unreachable);
      stopRoundTrip();
      stopPhoneSync();
    }
  }, [account, checking, unreachable]);
  useEffect(() => {
    if (!IS_DESKTOP) return;
    window.addEventListener('online', wakeSender);
    return () => window.removeEventListener('online', wakeSender);
  }, []);
  useEffect(() => {
    if (!IS_DESKTOP || !unreachable) return;
    const timer = setInterval(recheck, OFFLINE_RETRY_MS);
    window.addEventListener('online', recheck);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', recheck);
    };
  }, [unreachable, recheck]);
}
