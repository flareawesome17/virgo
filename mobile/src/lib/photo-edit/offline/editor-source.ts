import NetInfo from '@react-native-community/netinfo';
import type { QueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { Directory, File, Paths } from 'expo-file-system';
import { displaySourceAtLeast, type StoredFile } from '@/src/api';
import { photoEditsApi, type PhotoEdit } from '@/src/api/endpoints/photoEdits';
import { stableCacheKey } from '@/components/RemoteImage';
import { photoEditKey } from '../editor-handoff';
import { waitingEdit } from './edits-outbox';
import { keptCopy, keptEdit } from './kept-albums';
import { shootCopy, shootEdit } from './computer-shoots';
import { fileUri, nameFor } from './names';
import { assetIdOf, isPhoneKey, phoneCopy } from '../phone/phone-photos';
import { phoneMark } from '../phone/phone-marks';

/**
 * Where the editor gets its photo and its edit, with a connection or without
 * one (board 218: "works with no signal on any photo this phone has shown, or
 * a whole album kept for offline").
 *
 * With a connection, Virgo's copy and edit, as before, and the copy is kept
 * in the phone's cache for next time. Without one, or when the request fails:
 * the album's kept copy, the editor's own cache, then whatever the viewer and
 * grid left in expo-image's cache, the sharpest first.
 */

const EDIT_EDGE = 2048;
const FETCH_MS = 15_000;
/** Editing copies the cache keeps (about a megabyte each); the oldest go first. */
const CACHE_KEEPS = 40;

export type CopyFrom = 'virgo' | 'kept' | 'cache' | 'seen' | 'phone';

export async function isOnline(): Promise<boolean> {
  const state = await NetInfo.fetch();
  return state.isConnected !== false && state.isInternetReachable !== false;
}

function cacheDir(): Directory {
  return new Directory(Paths.cache, 'editor-copies');
}

function cacheFile(url: string): File {
  return new File(cacheDir(), `${nameFor(stableCacheKey(url))}.jpg`);
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('It took too long.')), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

function remember(url: string, bytes: Uint8Array): void {
  try {
    const dir = cacheDir();
    dir.create({ intermediates: true, idempotent: true });
    cacheFile(url).write(bytes);
    const files = dir.list().filter((entry): entry is File => entry instanceof File);
    if (files.length > CACHE_KEEPS) {
      files.sort((a, b) => (a.modificationTime ?? 0) - (b.modificationTime ?? 0));
      for (const old of files.slice(0, files.length - CACHE_KEEPS)) old.delete();
    }
  } catch {
    // A full disk costs only the next offline open.
  }
}

async function readFile(uri: string | null): Promise<Uint8Array | null> {
  if (!uri) return null;
  try {
    const file = new File(fileUri(uri));
    return file.exists ? await file.bytes() : null;
  } catch {
    return null;
  }
}

async function fromPhone(file: StoredFile, url: string | null): Promise<{ bytes: Uint8Array; from: CopyFrom } | null> {
  const kept = (await readFile(keptCopy(file.key))) ?? (await readFile(shootCopy(file.key)));
  if (kept) return { bytes: kept, from: 'kept' };
  if (url) {
    const cached = await readFile(cacheFile(url).uri);
    if (cached) return { bytes: cached, from: 'cache' };
  }
  // What the viewer showed, keyed the way RemoteImage keys it: sharpest first.
  const seen = [...file.displaySources].reverse().map((source) => source.url);
  if (file.thumbnailUrl) seen.push(file.thumbnailUrl);
  for (const address of seen) {
    try {
      const bytes = await readFile(await Image.getCachePathAsync(stableCacheKey(address)));
      if (bytes) return { bytes, from: 'seen' };
    } catch {
      // Not in the cache.
    }
  }
  return null;
}

/** The photo to edit: its 2048 display copy, from Virgo or from the phone. */
export async function loadEditorCopy(file: StoredFile): Promise<{ bytes: Uint8Array; from: CopyFrom }> {
  // A photo from the phone's own library (the Photo editor tab): no Virgo involved.
  if (isPhoneKey(file.key)) return { bytes: await phoneCopy(assetIdOf(file.key)), from: 'phone' };
  const url = displaySourceAtLeast(file, EDIT_EDGE) ?? file.url;
  if (url && (await isOnline())) {
    try {
      const response = await withTimeout(fetch(url), FETCH_MS);
      if (!response.ok) throw new Error(`The photo could not be fetched (${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      remember(url, bytes);
      return { bytes, from: 'virgo' };
    } catch (error) {
      const local = await fromPhone(file, url);
      if (local) return local;
      throw error;
    }
  }
  const local = await fromPhone(file, url);
  if (local) return local;
  throw new Error('You’re offline, and this phone hasn’t kept this photo. Open it once with a connection, or keep its album for offline editing (album ⋯ → Edit offline).');
}

export interface OpenedEdit {
  recipe: Record<string, unknown> | null;
  /** Where it came from: an edit still waiting on this phone, Virgo, the phone's memory of it, or nothing known. */
  from: 'waiting' | 'virgo' | 'phone' | 'unknown' | 'library';
}

const time = (at: string | null | undefined) => (at ? Date.parse(at) || 0 : 0);

/**
 * The photo's edit to open with. An edit still waiting to go is the newest
 * there is. Then Virgo's, with a connection. Without one, the newest the phone
 * knows: the editor's last answer, an album's lookup, a kept album.
 */
export async function loadEditorEdit(queryClient: QueryClient, key: string): Promise<OpenedEdit> {
  if (isPhoneKey(key)) return { recipe: phoneMark(assetIdOf(key))?.recipe ?? null, from: 'library' };
  const waiting = waitingEdit(key);
  if (waiting) return { recipe: waiting.recipe, from: 'waiting' };
  if (await isOnline()) {
    try {
      const edit = await withTimeout(photoEditsApi.get(key), FETCH_MS);
      queryClient.setQueryData<PhotoEdit>(photoEditKey(key), edit);
      return { recipe: edit.recipe, from: 'virgo' };
    } catch {
      // Fall through to what the phone knows.
    }
  }
  const known: { recipe: Record<string, unknown> | null; updatedAt: string | null }[] = [];
  const cached = queryClient.getQueryData<PhotoEdit>(photoEditKey(key));
  if (cached) known.push(cached);
  for (const [, rows] of queryClient.getQueriesData<PhotoEdit[]>({ queryKey: ['photo-edits-lookup'] })) {
    const row = rows?.find((entry) => entry.key === key);
    if (row) known.push(row);
  }
  const kept = keptEdit(key) ?? shootEdit(key);
  if (kept) known.push(kept);
  if (!known.length) return { recipe: null, from: 'unknown' };
  known.sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  return { recipe: known[0].recipe, from: 'phone' };
}
