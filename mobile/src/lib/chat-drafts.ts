import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * What was typed in each chat and not sent yet.
 *
 * The words lived only in the composer, so a swipe back, a tap on a
 * notification or the app being closed threw a half-written reply away.
 * They are kept here, per conversation, and saved on the phone under the
 * signed-in account, the way the outbox is: the box opens with them again and
 * the inbox shows "Draft:" on that chat. Signing out takes them with it.
 *
 * Only the words. A reply target or a message being edited is the screen's
 * business and does not come back.
 */

const EMPTY = '';

let owner: string | null = null;
/** Every keystroke lands here. */
let drafts = new Map<string, string>();
/**
 * What the inbox shows, published with each save rather than each keystroke,
 * so typing in a chat does not redraw its row in the list behind it.
 */
let shown = new Map<string, string>();
const listeners = new Set<() => void>();
let loaded: Promise<void> = Promise.resolve();

const storageKey = (userId: string) => `virgo.chat-drafts.v1:${userId}`;

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}

function flush(): void {
  clearTimeout(saveTimer);
  shown = new Map(drafts);
  for (const listener of listeners) listener();
  const userId = owner;
  if (!userId) return;
  const write =
    drafts.size > 0
      ? AsyncStorage.setItem(storageKey(userId), JSON.stringify(Object.fromEntries(drafts)))
      : AsyncStorage.removeItem(storageKey(userId));
  write.catch(() => {
    // Storage full or unavailable. Drafts still last for this session.
  });
}

/** Loads the signed-in person's drafts from the last session. */
export function loadChatDrafts(userId: string): Promise<void> {
  if (owner === userId) return loaded;
  owner = userId;
  loaded = (async () => {
    let stored: Record<string, unknown> = {};
    try {
      const raw = await AsyncStorage.getItem(storageKey(userId));
      if (raw) stored = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      stored = {};
    }
    // Someone else signed in while storage was being read.
    if (owner !== userId) return;
    const next = new Map<string, string>();
    for (const [id, body] of Object.entries(stored)) {
      if (typeof body === 'string' && body.trim()) next.set(id, body);
    }
    // Anything typed in the moments before the read finished wins.
    for (const [id, body] of drafts) next.set(id, body);
    drafts = next;
    flush();
  })();
  return loaded;
}

/** Signing out takes the drafts with it: they are that account's words. */
export function resetChatDrafts(): void {
  const userId = owner;
  owner = null;
  clearTimeout(saveTimer);
  drafts = new Map();
  shown = new Map();
  loaded = Promise.resolve();
  for (const listener of listeners) listener();
  if (userId) AsyncStorage.removeItem(storageKey(userId)).catch(() => undefined);
}

export const chatDrafts = {
  get(conversationId: string): string {
    return drafts.get(conversationId) ?? EMPTY;
  },
  /** Keeps the words; an empty box forgets the draft. */
  set(conversationId: string, body: string): void {
    const had = drafts.get(conversationId) ?? EMPTY;
    if (body.trim()) {
      if (had === body) return;
      drafts.set(conversationId, body);
    } else {
      if (!drafts.has(conversationId)) return;
      drafts.delete(conversationId);
    }
    scheduleSave();
  },
  /** Sent: gone at once, not after the save delay, so the inbox never shows it as a draft. */
  clear(conversationId: string): void {
    if (!drafts.delete(conversationId)) return;
    flush();
  },
  /** Leaving a chat saves straight away rather than waiting for the delay. */
  flush,
  /** Resolves once the last session's drafts are read. */
  whenLoaded(): Promise<void> {
    return loaded;
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A chat's draft as the inbox shows it, or '' for none. */
export function useChatDraft(conversationId: string): string {
  return useSyncExternalStore(
    subscribe,
    () => shown.get(conversationId) ?? EMPTY,
    () => EMPTY,
  );
}
