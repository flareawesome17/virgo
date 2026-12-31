import { Alert } from 'react-native';
import { announce } from './announce';
import { sayError, sayErrorLine, type Said } from './say-error';

/**
 * The app's one way of saying a thing is done, or that a quick action failed.
 *
 * Every success outside chat was an alert — "Saved", "Copied", "Restored" —
 * that stopped you until you tapped OK. Chat already had the better answer, a
 * dark bar over the foot of the screen that goes away by itself; this is that
 * bar for the whole app. One at a time: a new one replaces the one showing.
 *
 * A store rather than a context, so a mutation's onSuccess, a helper or a
 * hook can call `toast()` without being handed anything. `ToastHost`, mounted
 * once at the root, draws it.
 */

export type ToastIcon = 'done' | 'offline' | 'failed' | 'none';

export interface ToastAction {
  label: string;
  onPress: () => void;
}

export interface ToastInput {
  text: string;
  /** The mark before the text. Default: a tick. */
  icon?: ToastIcon;
  /** One button on the right: "Try again", "Undo", "Change". */
  action?: ToastAction;
  /**
   * Points above the phone's own bottom edge, or above the keyboard while it
   * is up. Default: clear of the tab bar and of a form's pinned button. The
   * host adds the edge itself; do not add an inset to it.
   */
  bottom?: number;
}

export interface ShownToast extends ToastInput {
  id: number;
  /** How long it stays, in milliseconds. */
  duration: number;
}

/** Long enough to read twice. */
export const TOAST_MS = 3200;
/** With a button: long enough to reach it. */
export const TOAST_ACTION_MS = 6000;

type Listener = (toast: ShownToast | null) => void;

let current: ShownToast | null = null;
let nextId = 1;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener(current);
}

/** For ToastHost. Returns the unsubscribe. */
export function subscribeToast(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows `input`, replacing whatever is showing, and reads it out. */
export function toast(input: ToastInput | string): void {
  const value: ToastInput = typeof input === 'string' ? { text: input } : input;
  current = {
    ...value,
    id: nextId++,
    duration: value.action ? TOAST_ACTION_MS : TOAST_MS,
  };
  emit();
  announce(value.action ? `${value.text}. ${value.action.label}, button.` : value.text);
}

/** Takes the toast down: when its time is up, it is tapped, or its button is. */
export function dismissToast(id?: number): void {
  if (!current || (id !== undefined && current.id !== id)) return;
  current = null;
  emit();
}

/**
 * A one-tap action that failed — a cover, a pin, a switch — said in a toast,
 * with the same tap again as its button when there is one (board 260). The
 * screen stays as it was; there is nothing to fill in, so nothing to keep.
 */
export function toastError(title: string, err: unknown, retry?: () => void, bottom?: number): void {
  const said = sayError(err, title);
  toast({
    text: sayErrorLine(err, title),
    icon: said.kind === 'offline' || said.kind === 'timeout' ? 'offline' : 'failed',
    action: retry && said.kind !== 'gone' && said.kind !== 'forbidden' ? { label: 'Try again', onPress: retry } : undefined,
    bottom,
  });
}

/**
 * The same words in an alert, for a failure that has to stop you — one that
 * leaves a screen, or that cannot be retried from where you are.
 */
export function alertError(title: string, err: unknown): Said {
  const said = sayError(err, title);
  Alert.alert(said.title, said.message);
  return said;
}
