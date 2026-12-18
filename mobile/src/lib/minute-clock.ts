import { useSyncExternalStore } from 'react';
import { AppState, type NativeEventSubscription } from 'react-native';

/**
 * A clock that ticks once a minute, for words that depend on the time.
 *
 * The inbox's "10:41" and "now", the Schedule tab's overdue reminders and
 * Home's "Good morning" were worked out once, when the screen drew, and then
 * stayed there: a phone left on the inbox over lunch still said "now" at two
 * (board 305). A screen that calls useMinuteClock draws again when the minute
 * turns over, and when the app comes back to the front.
 *
 * One timer for every screen that listens, lined up with the minute on the
 * wall clock rather than started at a random second, and stopped when nothing
 * listens. Backgrounded, JS timers stall anyway; coming back to the front
 * ticks at once instead of waiting out the rest of the minute.
 */

const MINUTE = 60_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let foreground: NativeEventSubscription | null = null;

/** How long until the minute after `now` begins, plus a little so it lands inside it. */
function untilNextMinute(now: number): number {
  return MINUTE - (now % MINUTE) + 50;
}

function tell(): void {
  for (const listener of listeners) listener();
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    tell();
    schedule();
  }, untilNextMinute(Date.now()));
}

function start(): void {
  schedule();
  foreground = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    tell();
    schedule();
  });
}

function stop(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  foreground?.remove();
  foreground = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

/*
 * The minute, worked out when asked rather than kept: it is the same number
 * for sixty seconds, so React sees no change between ticks, and a screen that
 * starts listening after a long quiet spell never gets a stale one.
 */
function currentMinute(): number {
  return Math.floor(Date.now() / MINUTE);
}

/**
 * The start of the current minute, in milliseconds; the caller draws again
 * when it changes. Read `Date.now()` or `new Date()` in the render for the
 * exact moment: this is what makes the render happen.
 */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, currentMinute) * MINUTE;
}
