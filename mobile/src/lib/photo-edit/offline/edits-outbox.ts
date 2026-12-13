import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '@/src/api';
import { photoEditsApi, type PhotoEdit } from '@/src/api/endpoints/photoEdits';
import { photoEditKey } from '../editor-handoff';

/**
 * Photo edits made on the phone, kept here until Virgo has them (board 218).
 *
 * Every change in the editor lands here first and is sent from here, so an
 * edit made with no signal, or left when the app closed, is not lost: it goes
 * up the moment there is a connection. One entry a photo: a newer edit
 * replaces the one waiting. Null is "put it back as shot".
 *
 * Mobile only, the way money-outbox is: the web is online by definition.
 */

export interface WaitingEdit {
  key: string;
  recipe: Record<string, unknown> | null;
  /** When it was made on this phone. */
  at: string;
  attempts: number;
}

const EMPTY: readonly WaitingEdit[] = [];

let owner: string | null = null;
let items: readonly WaitingEdit[] = EMPTY;
const listeners = new Set<() => void>();

const storageKey = (userId: string) => `virgo.photo-edit-outbox.v1:${userId}`;

function publish(next: readonly WaitingEdit[]): void {
  items = next;
  const userId = owner;
  if (userId) {
    const write = items.length > 0 ? AsyncStorage.setItem(storageKey(userId), JSON.stringify(items)) : AsyncStorage.removeItem(storageKey(userId));
    write.catch(() => {
      // Storage full or unavailable: the queue still works while the app is open.
    });
  }
  for (const listener of listeners) listener();
}

export async function loadEditsOutbox(userId: string): Promise<void> {
  if (owner === userId) return;
  if (owner !== null) items = EMPTY;
  owner = userId;
  let stored: WaitingEdit[] = [];
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (raw) stored = JSON.parse(raw) as WaitingEdit[];
  } catch {
    stored = [];
  }
  if (owner !== userId) return;
  const valid = stored.filter((item) => item && typeof item.key === 'string');
  // Made before the account had loaded: newer, so they win.
  const fresh = new Set(items.map((item) => item.key));
  publish([...valid.filter((item) => !fresh.has(item.key)), ...items]);
}

/** Signing out takes the queue with it: those are that account's photos. */
export function resetEditsOutbox(): void {
  const userId = owner;
  owner = null;
  items = EMPTY;
  for (const listener of listeners) listener();
  if (userId) AsyncStorage.removeItem(storageKey(userId)).catch(() => undefined);
}

/** Keeps a photo's edit to send; it replaces any edit of that photo still waiting. */
export function keepEdit(key: string, recipe: Record<string, unknown> | null): void {
  publish([...items.filter((item) => item.key !== key), { key, recipe, at: new Date().toISOString(), attempts: 0 }]);
}

/** The edit of this photo still waiting to go, if there is one: newer than anything Virgo has. */
export function waitingEdit(key: string): WaitingEdit | undefined {
  return items.find((item) => item.key === key);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Everything waiting, oldest first. */
export function useEditsOutbox(): readonly WaitingEdit[] {
  return useSyncExternalStore(subscribe, () => items, () => EMPTY);
}

let flushing: Promise<void> | null = null;
let again = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Sends what is waiting, oldest first.
 *
 * No connection stops the run and tries again later, backing off. A refusal
 * (the photo is gone, or no longer this person's to edit) drops the edit:
 * sending it again would be refused again.
 */
export function flushEditsOutbox(queryClient: QueryClient): Promise<void> {
  if (flushing) {
    // An edit kept while a run is under way goes in the next one.
    again = true;
    return flushing;
  }
  flushing = (async () => {
    clearTimeout(retryTimer);
    let sent = false;
    for (const item of items) {
      try {
        const result: PhotoEdit | void = item.recipe ? await photoEditsApi.save(item.key, item.recipe) : await photoEditsApi.reset(item.key);
        // Only if it wasn't replaced while it was on its way.
        const now = items.find((entry) => entry.key === item.key);
        if (now && now.at === item.at) publish(items.filter((entry) => entry !== now));
        queryClient.setQueryData<PhotoEdit>(photoEditKey(item.key), result || { key: item.key, recipe: null, updatedAt: new Date().toISOString() });
        sent = true;
      } catch (error) {
        if (!(error instanceof ApiError) || error.status === 0 || error.status === 429 || error.status >= 500) {
          publish(items.map((entry) => (entry.key === item.key && entry.at === item.at ? { ...entry, attempts: entry.attempts + 1 } : entry)));
          retryTimer = setTimeout(() => void flushEditsOutbox(queryClient), Math.min(5000 * 2 ** Math.min(item.attempts, 5), 120_000));
          break;
        }
        publish(items.filter((entry) => !(entry.key === item.key && entry.at === item.at)));
      }
    }
    if (sent) void queryClient.invalidateQueries({ queryKey: ['photo-edits-lookup'] });
  })().finally(() => {
    flushing = null;
    if (again) {
      again = false;
      void flushEditsOutbox(queryClient);
    }
  });
  return flushing;
}

/** Mounted once with the session: loads what was left and sends it whenever there is a connection. */
export function useEditsOutboxSender(userId: string | undefined): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!userId) {
      resetEditsOutbox();
      return undefined;
    }
    void loadEditsOutbox(userId).then(() => flushEditsOutbox(queryClient));
    let wasOnline = true;
    const offNet = NetInfo.addEventListener((state) => {
      const online = !!state.isConnected && state.isInternetReachable !== false;
      if (online && !wasOnline) void flushEditsOutbox(queryClient);
      wasOnline = online;
    });
    const offApp = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flushEditsOutbox(queryClient);
    });
    return () => {
      offNet();
      offApp.remove();
      clearTimeout(retryTimer);
    };
  }, [userId, queryClient]);
}
