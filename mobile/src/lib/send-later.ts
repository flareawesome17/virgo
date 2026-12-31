import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { toast, TOAST_ACTION_MS } from './toast';

/**
 * Something the server cannot take back, held for as long as its Undo is on
 * screen and only then sent: deleting a notification, turning a booking offer
 * down, declining somebody.
 *
 * Held here and not in the screen, so leaving it neither drops the thing nor
 * sends it early, and coming back does not show it again. Going to the
 * background sends what is waiting: the phone may never bring the app back.
 */
type Waiting = { timer: ReturnType<typeof setTimeout>; send: () => Promise<unknown> };

const waiting = new Map<string, Waiting>();
/** Waiting or on their way: what a list leaves out. */
let held: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function setHeld(change: (next: Set<string>) => void) {
  const next = new Set(held);
  change(next);
  held = next;
  for (const listener of listeners) listener();
}

function sendNow(key: string): void {
  const item = waiting.get(key);
  if (!item) return;
  clearTimeout(item.timer);
  waiting.delete(key);
  // Too late for Undo now, which a card showing one has to know.
  setHeld(() => undefined);
  // Left out until it is answered: let go when it went out, the row was back
  // for as long as the server took.
  void item
    .send()
    .catch(() => undefined)
    .finally(() => setHeld((next) => next.delete(key)));
}

/** The toast goes a moment before the thing does, so its Undo is never a dead button. */
const SEND_AFTER_MS = TOAST_ACTION_MS + 400;

/**
 * Says `text` with Undo, and sends once that is gone. `key` is what it is
 * about, for `useHeld`. `send` says its own failure: whoever asked may be on
 * another screen by then.
 */
export function sendLater(key: string, text: string, send: () => Promise<unknown>): void {
  if (held.has(key)) return;
  hold(key, send, SEND_AFTER_MS);
  toast({ text, action: { label: 'Undo', onPress: () => takeBack(key) } });
}

/** The same, without a toast: for a card that says so itself and has its own Undo. */
export function hold(key: string, send: () => Promise<unknown>, ms: number): void {
  if (held.has(key)) return;
  waiting.set(key, { timer: setTimeout(() => sendNow(key), ms), send });
  setHeld((next) => next.add(key));
}

/** Undo. Nothing once it has been sent. */
export function takeBack(key: string): void {
  const item = waiting.get(key);
  if (!item) return;
  clearTimeout(item.timer);
  waiting.delete(key);
  setHeld((next) => next.delete(key));
}

AppState.addEventListener('change', (state) => {
  if (state === 'background') for (const key of [...waiting.keys()]) sendNow(key);
});

function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What is held just now, by the keys it was given: for a list to leave out. */
export function useHeld(): ReadonlySet<string> {
  return useSyncExternalStore(
    listen,
    () => held,
    () => held,
  );
}

/** Where one of them is: still undoable, on its way, or not held at all. */
export function useHeldState(key: string): 'waiting' | 'sending' | null {
  const state = () => (waiting.has(key) ? 'waiting' : held.has(key) ? 'sending' : null);
  return useSyncExternalStore(listen, state, state);
}
