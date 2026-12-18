import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { ApiError, storageApi, type StoredFile } from '@/src/api';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { useUploadActions } from '@/src/providers/UploadProvider';
import { crsNumber } from '../crs';
import { lookupLens } from '../lens';
import { loadLensTable, originalHead } from '../lens-table';
import { readCameraDetails } from '../exif';
import { normaliseRecipe, type CrsSettings } from '../recipe';
import { PhotoEngine } from '../skia-engine';
import { mattesFor, type MatteSet } from '../skia-masks';
import { matteFor } from '../use-photo-mattes';
import { decodePhoto, drawSavedJpeg, uprightSize } from './draw-save';
import { loadEditorCopy } from './editor-source';
import { serverWords } from '@/src/lib/say-error';

/**
 * Saves asked for with no connection (board 219: "Waits for a connection,
 * then goes by itself").
 *
 * The edit itself is already kept (edits-outbox). What waits here is the
 * JPEG: it needs the original, which only Virgo has. When there is a
 * connection the original is fetched, the edit drawn on it as the editor
 * would, and the JPEG added to the album or saved to Photos.
 */

export interface PendingSave {
  id: string;
  where: 'album' | 'phone';
  /** The photo as it was handed to the editor. Its addresses are stale by now. */
  file: StoredFile;
  albumId: string;
  albumName: string | null;
  recipe: Record<string, unknown>;
  queuedAt: string;
  attempts: number;
}

const EMPTY: readonly PendingSave[] = [];
let owner: string | null = null;
let items: readonly PendingSave[] = EMPTY;
const listeners = new Set<() => void>();

const storageKey = (userId: string) => `virgo.photo-edit-saves.v1:${userId}`;

function publish(next: readonly PendingSave[]): void {
  items = next;
  if (owner) {
    const write = items.length ? AsyncStorage.setItem(storageKey(owner), JSON.stringify(items)) : AsyncStorage.removeItem(storageKey(owner));
    write.catch(() => undefined);
  }
  for (const listener of listeners) listener();
}

async function load(userId: string): Promise<void> {
  if (owner === userId) return;
  if (owner !== null) items = EMPTY;
  owner = userId;
  let stored: PendingSave[] = [];
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (raw) stored = JSON.parse(raw) as PendingSave[];
  } catch {
    stored = [];
  }
  if (owner !== userId) return;
  const known = new Set(items.map((item) => item.id));
  publish([...stored.filter((item) => item && typeof item.id === 'string' && !known.has(item.id)), ...items]);
}

function reset(): void {
  const userId = owner;
  owner = null;
  items = EMPTY;
  for (const listener of listeners) listener();
  if (userId) AsyncStorage.removeItem(storageKey(userId)).catch(() => undefined);
}

let wake: (() => void) | null = null;

/** Keeps a save to make when there is a connection. */
export function queueSave(save: Omit<PendingSave, 'id' | 'queuedAt' | 'attempts'>): void {
  publish([...items, { ...save, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, queuedAt: new Date().toISOString(), attempts: 0 }]);
  wake?.();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePendingSaves(): readonly PendingSave[] {
  return useSyncExternalStore(subscribe, () => items, () => EMPTY);
}

/** Thrown for a save that can't be made however often it is tried. */
class Refused extends Error {}

async function make(save: PendingSave, enqueue: ReturnType<typeof useUploadActions>['enqueue']): Promise<void> {
  const recipe = normaliseRecipe(save.recipe);
  let source: string;
  try {
    source = await storageApi.downloadUrl(save.file.key);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) throw new Refused('The photo is gone from the album, or no longer yours to edit.');
    throw error;
  }
  const copy = await loadEditorCopy(save.file);
  const preview = decodePhoto(copy.bytes);
  if (!preview) throw new Refused('This phone could not read the photo.');
  const engine = new PhotoEngine();
  const folder = `${FileSystem.cacheDirectory}photo-edit-${Date.now()}/`;
  let keepFolder = false;
  try {
    engine.setSource(preview, uprightSize(save.file, preview));
    const mattes: MatteSet = {};
    for (const model of mattesFor(recipe.masks.filter((mask) => !mask.off))) {
      const matte = await matteFor(save.file.key, model);
      if (!matte) throw new Refused('It has a mask that hasn’t been found on this photo yet. Open it in the editor, find the mask on Virgo, then save it again.');
      mattes[model] = matte;
    }
    engine.setMattes(mattes);
    if (crsNumber(recipe.crs, 'LensProfileEnable') > 0) {
      const [table, head, choices] = await Promise.all([loadLensTable(), originalHead(source), photoEditsApi.lensChoices().catch(() => [])]);
      const own: CrsSettings = {};
      for (const name of ['LensProfileSetup', 'LensProfileName', 'LensProfileFocalLength'] as const) if (recipe.crs[name] !== undefined) own[name] = recipe.crs[name];
      engine.setLensProfile(lookupLens(table, (head ? readCameraDetails(head) : null) ?? {}, own, choices).profile);
    }
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    const jpeg = await drawSavedJpeg({ engine, source, file: save.file, recipe, preview, folder, onProgress: () => {} });
    const stem = save.file.originalName.replace(/\.[^.]+$/, '') || 'photo';
    const name = `${stem}-edit.jpg`;
    const target = `${folder}${name}`;
    new File(target).write(jpeg);
    if (save.where === 'album') {
      keepFolder = true;
      enqueue([{ uri: target, name, mimeType: 'image/jpeg', sizeBytes: jpeg.length, albumId: save.albumId }]);
    } else {
      const permission = await MediaLibrary.getPermissionsAsync(true);
      if (!permission.granted) throw new Refused('Saving to Photos is off for Virgo.');
      await MediaLibrary.saveToLibraryAsync(target);
    }
  } finally {
    engine.dispose();
    if (!keepFolder) await FileSystem.deleteAsync(folder, { idempotent: true }).catch(() => {});
  }
}

let running: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function run(enqueue: ReturnType<typeof useUploadActions>['enqueue']): Promise<void> {
  if (running) return running;
  running = (async () => {
    clearTimeout(retryTimer);
    for (const save of items) {
      const state = await NetInfo.fetch();
      if (state.isConnected === false || state.isInternetReachable === false) break;
      try {
        await make(save, enqueue);
        publish(items.filter((item) => item.id !== save.id));
      } catch (error) {
        const offline = !(error instanceof Refused) && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500);
        if (offline && save.attempts < 8) {
          publish(items.map((item) => (item.id === save.id ? { ...item, attempts: item.attempts + 1 } : item)));
          retryTimer = setTimeout(() => wake?.(), Math.min(10_000 * 2 ** save.attempts, 300_000));
          break;
        }
        publish(items.filter((item) => item.id !== save.id));
        Alert.alert(
          'Couldn’t save an edited photo',
          `${save.file.originalName}: ${serverWords(error) ?? 'It didn’t reach Virgo.'} Your edit is kept: open the photo and save it again.`,
        );
      }
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Mounted once with the session, inside the upload provider: makes waiting saves when there is a connection. */
export function usePendingSavesSender(userId: string | undefined): void {
  const { enqueue } = useUploadActions();
  const enqueueRef = useRef(enqueue);
  enqueueRef.current = enqueue;
  useEffect(() => {
    if (!userId) {
      reset();
      return undefined;
    }
    wake = () => void run(enqueueRef.current);
    void load(userId).then(() => wake?.());
    let wasOnline = true;
    const offNet = NetInfo.addEventListener((state) => {
      const online = state.isConnected !== false && state.isInternetReachable !== false;
      if (online && !wasOnline) wake?.();
      wasOnline = online;
    });
    const offApp = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake?.();
    });
    return () => {
      wake = null;
      offNet();
      offApp.remove();
      clearTimeout(retryTimer);
    };
  }, [userId]);
}
