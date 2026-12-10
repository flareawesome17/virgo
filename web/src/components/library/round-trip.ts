'use client';

/**
 * The round trip (L4), beside the send queue and running with it: for each
 * album photos were sent to from here, it reads what the client has picked
 * on the album's client link and keeps it in the catalog (which, with "Bring
 * client picks back as picks" on, picks them here too), and runs a round of
 * "Keep it in step with this folder" for the albums that have it on.
 *
 * Picks are read every two minutes while online, and at once when asked
 * (the Library opening, Sync now). Keeping in step is local work and runs
 * more often, so a photo picked here is on its way within half a minute.
 * Offline, both wait; the culling and editing they follow work as usual.
 */
import { useSyncExternalStore } from 'react';
import { ApiError, storageApi } from '@/api';
import type { VirgoAlbum } from '@/lib/library/types';
import { libraryApi } from './library-api';
import { wakeSender } from './sender';

const PICKS_MS = 120_000;
const STEP_MS = 30_000;
/** A page of the client's picks. */
const PAGE = 500;

export interface RoundTripState {
  account: string | null;
  albums: VirgoAlbum[];
  /** Reading the client's picks now. */
  syncing: boolean;
  /** Bumped when the catalog's photos changed here (picks came back): the Library reloads them. */
  photosChangedAt: number;
}

let state: RoundTripState = { account: null, albums: [], syncing: false, photosChangedAt: 0 };
const listeners = new Set<() => void>();

function publish(change: Partial<RoundTripState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRoundTrip(): RoundTripState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

let runId = 0;
let lastPicks = 0;
let poke: (() => void) | null = null;

function nap(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      if (poke === done) poke = null;
      resolve();
    }
    poke = done;
  });
}

/** The albums and their counts again, as the catalog has them now. */
export async function refreshAlbums(): Promise<void> {
  const account = state.account;
  if (!account) return;
  try {
    const albums = await libraryApi.virgoAlbums(account);
    if (state.account === account) publish({ albums });
  } catch {
    // The Library's server answers again next round.
  }
}

/** Reads the client's picks now rather than at the next round. */
export function syncPicksSoon(): void {
  lastPicks = 0;
  poke?.();
}

/** A round of keeping in step now: something was picked, rejected or edited. */
export function stepSoon(): void {
  poke?.();
}

export function startRoundTrip(account: string): void {
  if (state.account === account) return;
  stopRoundTrip();
  publish({ account, albums: [] });
  lastPicks = 0;
  void loop(++runId, account);
}

export function stopRoundTrip(): void {
  runId += 1;
  poke?.();
  publish({ account: null, albums: [], syncing: false });
}

function online(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine;
}

/** Every key the client has picked in the album, a page at a time. */
async function picksOf(albumId: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await storageApi.listFiles({ albumId, picked: true, limit: PAGE, cursor });
    keys.push(...page.data.map((f) => f.key));
    if (!page.nextCursor) return keys;
    cursor = page.nextCursor;
  }
}

async function syncPicks(id: number, account: string, albums: VirgoAlbum[]): Promise<boolean> {
  let changed = false;
  publish({ syncing: true });
  try {
    for (const album of albums) {
      if (id !== runId || !online()) break;
      try {
        const keys = await picksOf(album.albumId);
        if (id !== runId) break;
        const { picked } = await libraryApi.setClientPicks(account, album.albumId, keys);
        changed ||= picked > 0;
      } catch (err) {
        // Deleted, or this account can't see it any more: it stops being kept.
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          await libraryApi.changeVirgoAlbum(account, album.albumId, { gone: true }).catch(() => undefined);
        }
        // Anything else (offline, Virgo busy) is tried again next round.
      }
    }
  } finally {
    if (id === runId) publish({ syncing: false });
  }
  return changed;
}

/** True when photos were queued or taken out: what the Library shows of them changed. */
async function step(id: number, account: string, albums: VirgoAlbum[]): Promise<boolean> {
  let changed = false;
  for (const album of albums) {
    if (id !== runId || !album.keepInStep || album.gone) continue;
    let round: Awaited<ReturnType<typeof libraryApi.stepAlbum>>;
    try {
      round = await libraryApi.stepAlbum(account, album.albumId);
    } catch {
      continue;
    }
    if (round.queued) {
      wakeSender();
      changed = true;
    }
    if (!round.removals.length || !online()) continue;
    const removed: number[] = [];
    for (const r of round.removals) {
      try {
        await storageApi.remove(r.key);
        removed.push(r.photoId);
      } catch (err) {
        // Already gone from the album is as good as removed.
        if (err instanceof ApiError && err.status === 404) removed.push(r.photoId);
      }
    }
    if (removed.length) {
      await libraryApi.removedFromAlbum(account, album.albumId, removed).catch(() => undefined);
      changed = true;
    }
  }
  return changed;
}

async function loop(id: number, account: string): Promise<void> {
  while (id === runId) {
    let albums: VirgoAlbum[];
    try {
      albums = await libraryApi.virgoAlbums(account);
    } catch {
      await nap(STEP_MS);
      continue;
    }
    if (id !== runId) return;
    publish({ albums });
    const live = albums.filter((a) => !a.gone);
    if (live.length && online() && Date.now() - lastPicks >= PICKS_MS) {
      lastPicks = Date.now();
      if (await syncPicks(id, account, live)) publish({ photosChangedAt: Date.now() });
    }
    const stepped = await step(id, account, live);
    if (id !== runId) return;
    if (stepped) publish({ photosChangedAt: Date.now() });
    await refreshAlbums();
    await nap(STEP_MS);
  }
}
