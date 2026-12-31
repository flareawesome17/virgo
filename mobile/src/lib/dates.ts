/**
 * How a date and a time are written, everywhere in the app: "Sat, Dec 19" and
 * "4:30 PM".
 *
 * There were six ways to write the same day: day first here, month first
 * there, "19/12/2026" in five places, which is another day to half of whoever
 * reads it. One form now, month first, with the year only when it is not this
 * year. Never numbers alone.
 */

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day from the API ("2026-12-19") is that day wherever the phone is, not
 * midnight in London; anything longer is a moment, and is read as one.
 */
function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  return new Date(DAY_ONLY.test(value) ? `${value}T00:00:00` : value);
}

/** "Sat, Dec 19", and "Sun, Jan 3, 2027" when it is not this year. */
export function shortDate(value: string | Date): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}

/** "4:30 PM". */
export function clockTime(value: string | Date): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** "Sat, Dec 19, 4:30 PM". */
export function dateAndTime(value: string | Date): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
  return `${shortDate(date)}, ${clockTime(date)}`;
}

/** How many midnights ago a day was: 0 today, 1 yesterday, -1 tomorrow. */
function daysAgo(date: Date, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((day(now) - day(date)) / 86_400_000);
}

/** "Today", "Yesterday", "Tomorrow", or the day as shortDate writes it. */
export function dayLabel(value: string | Date, now = new Date()): string {
  const date = toDate(value);
  const ago = daysAgo(date, now);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago === -1) return 'Tomorrow';
  return shortDate(value);
}

/** How long ago something happened: "just now", "12m ago", "3h ago", "Yesterday", "Mon", "Sat, Dec 19". */
export function agoLabel(value: string | Date, now = new Date()): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, (now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  const ago = daysAgo(date, now);
  if (ago <= 0) return `${Math.floor(seconds / 3600)}h ago`;
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return date.toLocaleDateString('en-US', { weekday: 'short' });
  return shortDate(date);
}
