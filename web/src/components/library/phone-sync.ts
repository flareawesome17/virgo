'use client';

/**
 * From the computer's runner (phone editor part 4; boards 227–229), beside
 * Send to Virgo's and running with it, signed in, in the desktop app.
 *
 * For each shoot also edited on the phone, a round:
 * - Stop was pressed: Virgo deletes the copies, and the shoot is forgotten.
 * - Made on Virgo the first time there is a connection.
 * - Kept as its rule says (new picks wait to go up, rejects leave).
 * - What leaves is taken off Virgo.
 * - Edits and marks: Virgo's changes since the last round come here, this
 *   computer's go there, and a photo changed on both keeps the newer edit,
 *   the other in History.
 * - Photos waiting go up, one drawn at a time as shot, at 2048 px, while no
 *   send is using the graphics card.
 * - Then, with "Find subjects, skies and people for the phone" on, each copy
 *   on the phone is found as the editor finds a photo, and what is found goes
 *   to Virgo under the copy's key, so the phone's Subject, Sky, Background
 *   and People masks work there with no signal (boards 232–235).
 *
 * Offline it all waits; the catalog keeps where each photo stands.
 */
import { useSyncExternalStore } from 'react';
import { ApiError, isStorageFull, storageApi } from '@/api';
import { photoEditsApi } from '@/api/endpoints/photoEdits';
import { SHOOT_ITEMS_PER_CALL, shootsApi, type ShootItemInput } from '@/api/endpoints/shoots';
import { phoneEditStep } from '@/lib/library/phone-rules';
import type { PhoneItem, PhoneShoot } from '@/lib/library/types';
import { maskFinder } from '@/lib/photo-edit/detect';
import { PERSON_AREAS } from '@/lib/photo-edit/masks';
import { sendMatte } from '@/lib/photo-edit/matte-share';
import { libraryApi } from './library-api';
import { draw, lensContext, prepare, type LensContext } from './send-render';
import { libraryEngine, libraryEngineDone, senderBusy } from './sender';

/** The editing copy's long edge, and its JPEG quality: about 1.2 MB. */
export const PHONE_EDGE = 2048;
const PHONE_QUALITY = 85;
/** Copies uploading at once. */
const PHONE_UPLOADS = 3;
const ROUND_MS = 30_000;
const OFFLINE_MS = 20_000;
/** Edits saved on Virgo in one call (its paste limit). */
const SAVE_BATCH = 200;
/** How far back each round asks again, for an edit saved as the last one was asked. */
const OVERLAP_MS = 60_000;
/** What is found for each copy: the phone's Subject, Sky, Background and People (and its areas). */
const FIND = ['subject', 'sky', 'person', ...PERSON_AREAS] as const;
/** Photos in a row that couldn't be found before a round gives up: the finder itself is failing. */
const FIND_FAILS = 3;

export const PHONE_STORAGE_FULL = 'Your Virgo storage is full, so no more copies can go to the phone. Free some space, then press Try again.';
const SIGN_IN_TEXT = 'Sign in to Virgo again, then press Try again.';
const GONE_TEXT = 'This shoot isn’t on Virgo any more. Stop editing it on your phone, then start again.';

export interface PhoneSyncState {
  account: string | null;
  computer: string | null;
  shoots: PhoneShoot[];
  /** The photo being drawn or sent now. */
  working: { root: number; name: string; stage: 'drawing' | 'uploading' | 'finding' } | null;
  offline: boolean;
  /** Bumped when phone edits or marks changed photos here: the Library reloads them. */
  photosChangedAt: number;
}

const INITIAL: PhoneSyncState = { account: null, computer: null, shoots: [], working: null, offline: false, photosChangedAt: 0 };
let state: PhoneSyncState = INITIAL;
const listeners = new Set<() => void>();

function publish(change: Partial<PhoneSyncState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePhoneSync(): PhoneSyncState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}

let runId = 0;
let poke: (() => void) | null = null;
let current: AbortController | null = null;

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

/** Runs a round now (a shoot was started or changed, a connection came back). */
export function wakePhoneSync(): void {
  poke?.();
}

export async function refreshPhone(): Promise<void> {
  const account = state.account;
  if (!account) return;
  try {
    const { computer, shoots } = await libraryApi.phone(account);
    if (state.account === account) publish({ computer, shoots });
  } catch {
    // The local server answers next round.
  }
}

export function startPhoneSync(account: string): void {
  if (state.account === account) return;
  stopPhoneSync();
  publish({ account });
  if (typeof window !== 'undefined') window.addEventListener('online', wakePhoneSync);
  void loop(++runId, account);
}

export function stopPhoneSync(): void {
  runId += 1;
  current?.abort();
  wakePhoneSync();
  if (typeof window !== 'undefined') window.removeEventListener('online', wakePhoneSync);
  publish({ account: null, shoots: [], working: null, offline: false });
}

class ShootStop extends Error {}

function offline(err: unknown): boolean {
  return (err instanceof ApiError && err.isNetworkError) || (err instanceof TypeError && /fetch/i.test(err.message));
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Something went wrong with this photo.';
}

/** A failure that stops the shoot, as the words it is stopped with; null for one that's the photo's own. */
function stopFor(err: unknown): string | null {
  if (isStorageFull(err)) return PHONE_STORAGE_FULL;
  if (err instanceof ApiError && err.isAuthError) return SIGN_IN_TEXT;
  return null;
}

async function loop(id: number, account: string): Promise<void> {
  while (id === runId) {
    let shoots: PhoneShoot[];
    let leftovers: string[];
    try {
      const answer = await libraryApi.phone(account);
      shoots = answer.shoots;
      leftovers = answer.leftovers ?? [];
      publish({ computer: answer.computer, shoots });
    } catch {
      await nap(10_000);
      continue;
    }
    if (id !== runId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      publish({ offline: true });
      await nap(OFFLINE_MS);
      continue;
    }
    let wentOffline = false;
    for (const share of leftovers) {
      if (id !== runId) return;
      try {
        await removeLeftover(account, share);
      } catch (err) {
        if (offline(err)) {
          wentOffline = true;
          break;
        }
        // Tried again next round.
      }
    }
    for (const shoot of wentOffline ? [] : shoots) {
      if (id !== runId) return;
      const controller = new AbortController();
      current = controller;
      try {
        await round(account, shoot, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) break;
        if (offline(err)) {
          wentOffline = true;
          break;
        }
        const problem = err instanceof ShootStop ? err.message : stopFor(err) ?? `Editing on the phone stopped: ${messageOf(err)}`;
        await libraryApi.changePhone(account, shoot.root, { problem }).catch(() => undefined);
      } finally {
        if (current === controller) current = null;
        publish({ working: null });
      }
    }
    publish({ offline: wentOffline });
    await refreshPhone();
    if (id !== runId) return;
    await nap(wentOffline ? OFFLINE_MS : ROUND_MS);
  }
}

/** Deletes, on Virgo, the shoot of a folder that left the Library, and its copies with it. */
async function removeLeftover(account: string, share: string): Promise<void> {
  try {
    await shootsApi.remove(share);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
  await libraryApi.phoneLeftoverGone(account, share);
}

async function round(account: string, shoot: PhoneShoot, signal: AbortSignal): Promise<void> {
  const root = shoot.root;
  if (shoot.stopping) {
    if (shoot.shareId) {
      try {
        await shootsApi.remove(shoot.shareId);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
    }
    await libraryApi.phoneDo(account, root, 'end');
    return;
  }
  if (shoot.problem) return;

  let shareId = shoot.shareId;
  if (!shareId) {
    shareId = (await shootsApi.create(shoot.name, state.computer, shoot.findMattes)).id;
    told.set(shareId, shoot.findMattes);
    await libraryApi.changePhone(account, root, { shareId });
  }
  const share = shareId;
  const gone = (err: unknown) => {
    if (err instanceof ApiError && err.status === 404) throw new ShootStop(GONE_TEXT);
    throw err;
  };

  // Whether this computer finds for the phone, so it can say "still finding" or "off".
  if (told.get(share) !== shoot.findMattes) {
    await shootsApi.update(share, { findMattes: shoot.findMattes }).catch(gone);
    told.set(share, shoot.findMattes);
  }

  await libraryApi.phoneDo(account, root, 'step');

  // Off the phone.
  for (;;) {
    const leaving = await libraryApi.phoneItems(account, root, 'leaving', SHOOT_ITEMS_PER_CALL);
    if (!leaving.length) break;
    const ids = leaving.map((item) => item.photoId);
    await shootsApi.removeItems(share, ids).catch(gone);
    await libraryApi.phoneDo(account, root, 'gone', { photoIds: ids });
    if (leaving.length < SHOOT_ITEMS_PER_CALL) break;
  }

  await syncEdits(account, shoot, share, signal).catch(gone);
  const sentAll = await sendWaiting(account, root, share, signal).catch(gone);
  if (sentAll && shoot.findMattes) await findMattes(account, root, share, signal).catch(gone);
}

/** What Virgo was last told of each shoot's finding, this run. */
const told = new Map<string, boolean>();

/**
 * Finds the subject, sky and people of the copies on the phone, one photo at
 * a time and only while no send needs the graphics card, and puts them on
 * Virgo under each copy's key. Finding is the editor's own (detect.ts): the
 * copy, as Virgo has it, is what is found, so the phone's masks line up.
 */
async function findMattes(account: string, root: number, share: string, signal: AbortSignal): Promise<void> {
  let urls: Map<string, string> | null = null;
  const urlOf = async (key: string, fresh = false): Promise<string | null> => {
    if (!urls || fresh) urls = new Map((await shootsApi.items(share)).map((item) => [item.key, item.url ?? '']));
    return urls.get(key) || null;
  };
  let after = 0;
  let fails = 0;
  const letGo = maskFinder().retain();
  try {
    while (!signal.aborted) {
      if (senderBusy()) return;
      const [item] = await libraryApi.phoneToFind(account, root, 1, after);
      if (!item?.key) return;
      after = item.photoId;
      const key = item.key;
      publish({ working: { root, name: item.name, stage: 'finding' } });
      let photo: ImageBitmap | null = null;
      try {
        let url = await urlOf(key);
        let response = url ? await fetch(url, { signal }) : null;
        // A link that ran out, or a copy that went up after the list: ask again once.
        if (!response?.ok) {
          url = await urlOf(key, true);
          response = url ? await fetch(url, { signal }) : null;
        }
        if (!response) continue;
        if (!response.ok) throw new Error(`The copy couldn’t be fetched from Virgo (${response.status}).`);
        photo = await createImageBitmap(await response.blob());
        const finder = maskFinder();
        for (const model of FIND) {
          const matte = await finder.find(key, model, photo);
          if (!matte.grey) throw new Error('The finder gave nothing back.');
          await sendMatte(key, model, matte.grey);
        }
        await libraryApi.phoneDo(account, root, 'mattes', { photoId: item.photoId, key, found: true });
        fails = 0;
      } catch (err) {
        if (signal.aborted || offline(err) || stopFor(err)) throw err;
        if (typeof navigator !== 'undefined' && !navigator.onLine) throw new ApiError(0, 'No connection.');
        // Taken off the phone while it was found: nothing to keep it for.
        if (err instanceof ApiError && err.status === 404) continue;
        // The finder was stopped under it: found next round.
        if (err instanceof Error && err.message === 'The editor was closed.') return;
        await libraryApi.phoneDo(account, root, 'mattes', { photoId: item.photoId, key, found: false });
        fails += 1;
        if (fails >= FIND_FAILS) return;
      } finally {
        photo?.close();
      }
    }
  } finally {
    letGo();
  }
}

/** Every photo of the shoot on Virgo, in pages. */
async function allSent(account: string, root: number): Promise<PhoneItem[]> {
  const out: PhoneItem[] = [];
  let after = 0;
  for (;;) {
    const page = await libraryApi.phoneItems(account, root, 'sent', 500, after);
    out.push(...page);
    if (page.length < 500) return out;
    after = page[page.length - 1].photoId;
  }
}

const recipeOf = (text: unknown): Record<string, unknown> | null => (text && typeof text === 'object' ? (text as Record<string, unknown>) : null);

function timeText(ms: number): string {
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Edits and marks, both ways. */
async function syncEdits(account: string, shoot: PhoneShoot, share: string, signal: AbortSignal): Promise<void> {
  const root = shoot.root;
  const since = shoot.since ? new Date(Date.parse(shoot.since) - OVERLAP_MS).toISOString() : null;
  const changes = await shootsApi.changes(share, since);
  if (signal.aborted) return;
  const sent = await allSent(account, root);
  const byId = new Map(sent.map((item) => [item.photoId, item]));
  let photosChanged = false;

  // The phone's marks first, so this computer's below don't undo them.
  if (shoot.marksBack && changes.marks.length) {
    const marks = changes.marks
      .filter((m) => byId.has(m.localId))
      .map((m) => ({ photoId: m.localId, flag: m.flag, rating: m.rating }));
    if (marks.length) {
      const { changed } = await libraryApi.phoneMarks(account, root, marks);
      if (changed) photosChanged = true;
      for (const m of marks) {
        const item = byId.get(m.photoId);
        if (item) Object.assign(item, { flag: m.flag, rating: m.rating, marks: `${m.flag},${m.rating}`, fromPhone: true });
      }
    }
  }

  // Edits.
  const toSave: { item: PhoneItem; recipe: Record<string, unknown> | null }[] = [];
  for (const remote of changes.edits) {
    const item = byId.get(remote.localId);
    if (!item || item.key !== remote.key || item.syncedEdit == null || item.serverEdit == null) continue;
    const serverNow = remote.updatedAt ?? '';
    const step = phoneEditStep({ editAt: item.editAt, syncedEdit: item.syncedEdit, serverEdit: item.serverEdit }, remote.updatedAt);
    if (step === 'none') continue;
    if (step === 'send') {
      // Changed here only (or never sent): to the phone, as the Library reads it, an .xmp's included.
      const recipe = (await libraryApi.edit(item.photoId)).recipe;
      if (recipe == null && !serverNow) {
        // No edit here and none on Virgo: nothing to send, only to note.
        await libraryApi.phoneDo(account, root, 'synced', { photoId: item.photoId, syncedEdit: item.editAt, serverEdit: '' });
        continue;
      }
      toSave.push({ item, recipe });
      continue;
    }
    // Changed on the phone. Its edit, whole.
    let phone: Record<string, unknown> | null = null;
    if (remote.updatedAt) phone = recipeOf(remote.recipe) ?? (await photoEditsApi.get(remote.key)).recipe;
    const phoneAt = remote.updatedAt ? Date.parse(remote.updatedAt) : Date.now();
    if (step === 'keep') {
      // Changed on both, and this computer's is newer: it stays and goes to the phone; the phone's is kept.
      await libraryApi.phoneDo(account, root, 'keep', {
        photoId: item.photoId, recipe: phone, name: `From the phone, ${timeText(phoneAt)}`,
      });
      toSave.push({ item, recipe: (await libraryApi.edit(item.photoId)).recipe });
      continue;
    }
    await libraryApi.phoneDo(account, root, 'apply', {
      photoId: item.photoId,
      recipe: phone,
      serverEdit: serverNow,
      keptAs: item.editAt !== item.syncedEdit ? `This computer, ${timeText(item.editAt)}` : 'Before the phone’s edit',
    });
    photosChanged = true;
  }
  for (let i = 0; i < toSave.length; i += SAVE_BATCH) {
    if (signal.aborted) return;
    const batch = toSave.slice(i, i + SAVE_BATCH);
    const result = await photoEditsApi.saveMany(batch.map(({ item, recipe }) => ({ key: item.key!, recipe })));
    const savedAt = new Map(result.saved.map((s) => [s.key, s.updatedAt ?? '']));
    for (const { item } of batch) {
      if (!savedAt.has(item.key!)) continue;
      await libraryApi.phoneDo(account, root, 'synced', { photoId: item.photoId, syncedEdit: item.editAt, serverEdit: savedAt.get(item.key!) });
    }
  }

  // This computer's picks and stars, to the phone (a mark the phone made stands until changed here).
  const marksOut = sent.filter((item) => !item.fromPhone && item.marks !== `${item.flag},${item.rating}`);
  for (let i = 0; i < marksOut.length; i += SHOOT_ITEMS_PER_CALL) {
    if (signal.aborted) return;
    const batch = marksOut.slice(i, i + SHOOT_ITEMS_PER_CALL);
    await shootsApi.putItems(share, batch.map((item) => itemInput(item, item.key!)));
    await libraryApi.phoneDo(account, root, 'marks-sent', {
      marks: batch.map((item) => ({ photoId: item.photoId, marks: `${item.flag},${item.rating}` })),
    });
  }

  await libraryApi.changePhone(account, root, { since: changes.now });
  if (photosChanged) publish({ photosChangedAt: Date.now() });
}

function itemInput(item: PhoneItem, key: string, size?: { width: number; height: number }): ShootItemInput {
  return {
    localId: item.photoId,
    key,
    name: item.name,
    taken: item.taken,
    ...(size ? { width: size.width, height: size.height } : {}),
    flag: item.flag,
    rating: item.rating,
  };
}

/**
 * The photos waiting, drawn as shot and sent up, while no send needs the
 * graphics card. True when none is left waiting.
 */
async function sendWaiting(account: string, root: number, share: string, signal: AbortSignal): Promise<boolean> {
  let lens: LensContext | null = null;
  const uploads = new Set<Promise<void>>();
  let fatal: unknown = null;
  let after = 0;
  let drained = false;
  try {
    while (!signal.aborted && !fatal) {
      if (senderBusy()) return false;
      const [item] = await libraryApi.phoneItems(account, root, 'waiting', 1, after);
      if (!item) {
        drained = true;
        break;
      }
      after = item.photoId;
      if (item.missing) {
        await libraryApi.phoneDo(account, root, 'failed', { photoId: item.photoId, error: 'The file isn’t on its drive any more. Plug the drive in, then press Try again.' });
        continue;
      }
      lens ??= await lensContext();
      publish({ working: { root, name: item.name, stage: 'drawing' } });
      let copy: { blob: Blob; name: string; size: { width: number; height: number } } | null = null;
      try {
        const engine = libraryEngine();
        const prepared = await prepare(item, engine, signal, PHONE_EDGE, { asShot: true });
        try {
          const made = await draw(prepared, engine, { longEdge: PHONE_EDGE, quality: PHONE_QUALITY }, lens);
          const scale = Math.min(1, PHONE_EDGE / Math.max(prepared.size.width, prepared.size.height));
          copy = { ...made, size: { width: Math.round(prepared.size.width * scale), height: Math.round(prepared.size.height * scale) } };
        } finally {
          prepared.release();
        }
      } catch (err) {
        if (signal.aborted || offline(err)) throw err;
        await libraryApi.phoneDo(account, root, 'failed', { photoId: item.photoId, error: messageOf(err) });
        continue;
      }
      while (uploads.size >= PHONE_UPLOADS) await Promise.race(uploads);
      if (fatal) break;
      const made = copy;
      publish({ working: { root, name: item.name, stage: 'uploading' } });
      const going: Promise<void> = (async () => {
        try {
          const file = new File([made.blob], made.name, { type: 'image/jpeg', lastModified: Date.now() });
          const result = await storageApi.uploadFile(file, { contentType: 'image/jpeg', scope: 'shoots', signal });
          await shootsApi.putItems(share, [itemInput(item, result.key, made.size)]);
          await libraryApi.phoneDo(account, root, 'sent', {
            photoId: item.photoId, key: result.key, bytes: file.size, marks: `${item.flag},${item.rating}`,
          });
        } catch (err) {
          if (signal.aborted) return;
          if (offline(err) || stopFor(err) || (err instanceof ApiError && err.status === 404)) {
            fatal ??= err;
            return;
          }
          await libraryApi.phoneDo(account, root, 'failed', { photoId: item.photoId, error: messageOf(err) }).catch(() => undefined);
        }
      })().finally(() => uploads.delete(going));
      uploads.add(going);
    }
    await Promise.allSettled([...uploads]);
    if (fatal) throw fatal;
    return drained && !signal.aborted;
  } finally {
    await Promise.allSettled([...uploads]);
    libraryEngineDone();
  }
}

// ---------------------------------------------------------------- what the screens do

export async function startPhone(account: string, root: number, options: Parameters<typeof libraryApi.startPhone>[2]): Promise<PhoneShoot> {
  const shoot = await libraryApi.startPhone(account, root, options);
  await refreshPhone();
  wakePhoneSync();
  return shoot;
}

export async function changePhone(account: string, root: number, change: Parameters<typeof libraryApi.changePhone>[2]): Promise<void> {
  await libraryApi.changePhone(account, root, change);
  await refreshPhone();
  wakePhoneSync();
}

/** Stops it: the copies on Virgo are deleted (at once if online, else when the connection is back). */
export async function stopPhone(account: string, root: number): Promise<void> {
  current?.abort();
  await libraryApi.changePhone(account, root, { stopping: true });
  await refreshPhone();
  wakePhoneSync();
}

export async function retryPhone(account: string, root: number): Promise<void> {
  await libraryApi.changePhone(account, root, { problem: null });
  await libraryApi.phoneDo(account, root, 'retry');
  await refreshPhone();
  wakePhoneSync();
}

export async function phoneEditsSeen(account: string, root: number): Promise<void> {
  await libraryApi.phoneDo(account, root, 'seen');
  await refreshPhone();
}

/** Puts back the computer's edit the phone's replaced; it goes to the phone next round. */
export async function takeComputersEdit(account: string, root: number, photoId: number): Promise<void> {
  await libraryApi.phoneDo(account, root, 'computer-edit', { photoId });
  await refreshPhone();
  publish({ photosChangedAt: Date.now() });
  wakePhoneSync();
}
