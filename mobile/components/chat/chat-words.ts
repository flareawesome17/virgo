import { ApiError, chatRefusal } from '@/src/api';
import { clockTime, shortDate } from '@/src/lib/dates';
import { errorLine, serverWords } from '@/src/lib/say-error';

/**
 * What a failed chat action says.
 *
 * Never the raw message, except a 400's, which is the API's own sentence for
 * something the person did — "You can pin up to 5 chats", "Messages can be
 * edited for 15 minutes after sending" — and says more than a generic line.
 * A block's refusal is worded by the server so it never says "blocked".
 */
export function chatError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return "You're offline. Try again when you're connected.";
    if (err.status === 429) return "You've done this a lot in a short time. Try again in a bit.";
    if (err.status === 400) return serverWords(err) ?? errorLine(err);
    if (chatRefusal(err)) return serverWords(err) ?? "You can't do that in this conversation.";
    if (err.status === 404) return "That isn't here any more. It may have been deleted.";
  }
  return 'Something went wrong. Please try again.';
}

/**
 * What a refused group change says: an admin's control, a name a team chat
 * takes from its workspace, an owner who can't be removed. The server words
 * a 403 from a group as a whole sentence, so that is shown too.
 */
export function groupError(err: unknown): string {
  if (err instanceof ApiError && err.status === 403) return serverWords(err) ?? chatError(err);
  return chatError(err);
}

/** Mute durations, in minutes. A year stands in for "until I turn it back on". */
export const MUTE_OPTIONS: { label: string; minutes: number }[] = [
  { label: '1 hour', minutes: 60 },
  { label: '8 hours', minutes: 480 },
  { label: '1 week', minutes: 60 * 24 * 7 },
  { label: 'Until I turn it back on', minutes: 525_600 },
];

/** "Muted until 3:00 PM", "Muted until Tue, Nov 24", or just "Muted". */
export function mutedUntilLabel(iso: string | null): string {
  if (!iso) return '';
  const until = new Date(iso);
  const days = (until.getTime() - Date.now()) / 86_400_000;
  if (days > 300) return 'Muted';
  if (until.toDateString() === new Date().toDateString()) {
    return `Muted until ${clockTime(until)}`;
  }
  return `Muted until ${shortDate(until)}`;
}

/** A first name, as a person would say it. */
export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "3:04 PM" today, "Mon, 3:04 PM" this week, "Tue, Nov 3" before that. */
export function momentLabel(iso: string): string {
  const then = new Date(iso);
  const now = new Date();
  if (then.toDateString() === now.toDateString()) return clockTime(then);
  if (now.getTime() - then.getTime() < 6 * 86_400_000) {
    return `${then.toLocaleDateString('en-US', { weekday: 'short' })}, ${clockTime(then)}`;
  }
  return shortDate(then);
}

/** Minutes left to edit a message, rounded up, never below one. */
export function editMinutesLeft(createdAt: string, windowMinutes: number, now = Date.now()): number {
  const left = new Date(createdAt).getTime() + windowMinutes * 60_000 - now;
  return Math.max(1, Math.ceil(left / 60_000));
}
