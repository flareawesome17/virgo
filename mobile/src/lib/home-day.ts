/**
 * What Home's cover is about, worked out from the calendar and the clock.
 *
 * Pure, and tested in home-day.test.mjs: a screen that says "Starts in 1
 * hour" to somebody already late is worse than one that says nothing.
 *
 * Everything is on the phone's own clock and calendar days. An event's date
 * is date-only, and `new Date('2026-12-23')` is midnight in London — 8 AM in
 * Manila — so dates are built from their parts.
 */

/** The part of a calendar event this reads. */
export interface DayEvent {
  id: string;
  title: string;
  event_date: string;
  event_time: string | null;
  event_type: string;
  location?: string | null;
}

/**
 * - `on`: it has started and should still be going.
 * - `soon`: it starts within three hours, which is when you are packing.
 * - `today`: later today, or some time today when it has no hour.
 * - `wrap`: a shoot that ended a short while ago, with its photos to add.
 * - `free`: nothing left today; `next` is what comes after, if anything does,
 *   and `earlier` is whether something was on before now.
 */
export type HomeDay<E extends DayEvent = DayEvent> =
  | { kind: 'on'; event: E }
  | { kind: 'soon'; event: E; minutes: number }
  | { kind: 'today'; event: E; minutes: number | null }
  | { kind: 'wrap'; event: E }
  | { kind: 'free'; next: E | null; earlier: boolean };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A wedding goes on for hours; a call or a review does not. */
const SHOOT_HOURS = 4;
const OTHER_HOURS = 1;
/** Close enough to need the address, the crew and the list. */
export const SOON_MINUTES = 180;
/** Through the evening and the next morning, when the cards are emptied. */
const WRAP_HOURS = 18;
/** How far back Home has to ask for events, for a shoot that ran past midnight. */
export const LOOK_BACK_DAYS = 1;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const isShoot = (event: DayEvent) => event.event_type === 'event';

function partsOf(date: string): [number, number, number] {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return [y, (m ?? 1) - 1, d ?? 1];
}

/** `YYYY-MM-DD` on the phone's calendar. */
export function keyOf(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** When it starts, or null when it has no hour. */
export function startOf(event: DayEvent): Date | null {
  if (!event.event_time) return null;
  const [y, m, d] = partsOf(event.event_date);
  const [h, min] = event.event_time.split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return new Date(y, m, d, h, min || 0);
}

/** Calendar days from today: 0 today, 1 tomorrow, -1 yesterday. */
export function daysFrom(date: string, now: Date): number {
  const [y, m, d] = partsOf(date);
  // In UTC, so a day across a daylight-saving change is still one day.
  return Math.round(
    (Date.UTC(y, m, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / (24 * HOUR),
  );
}

const byStart = (a: DayEvent, b: DayEvent) =>
  a.event_date.localeCompare(b.event_date) ||
  // No hour sorts after the ones with one: the ones with one are what you can
  // be late for.
  (a.event_time ?? '99').localeCompare(b.event_time ?? '99');

export function homeDay<E extends DayEvent>(events: readonly E[], now: Date): HomeDay<E> {
  const sorted = [...events].sort(byStart);
  const today = keyOf(now);
  const allDay = sorted.filter((event) => !startOf(event) && event.event_date.slice(0, 10) === today);
  const allDayShoot = allDay.find(isShoot);
  const timed = sorted.flatMap((event) => {
    const start = startOf(event);
    // A shoot with no hour still holds the day against everything but another
    // shoot: the call at six is not what the day is about.
    if (!start || (allDayShoot && !isShoot(event))) return [];
    return [{ event, ago: now.getTime() - start.getTime() }];
  });

  const lasts = (event: E) => (isShoot(event) ? SHOOT_HOURS : OTHER_HOURS) * HOUR;
  const running = timed.filter(({ event, ago }) => ago >= 0 && ago < lasts(event));
  // The one that started last, and a shoot over a call taken in the middle of it.
  const on = running.filter(({ event }) => isShoot(event)).at(-1) ?? running.at(-1);
  if (on) return { kind: 'on', event: on.event };

  const next = timed.find(({ event, ago }) => ago < 0 && event.event_date.slice(0, 10) === today);
  if (next) {
    const minutes = Math.ceil(-next.ago / MINUTE);
    return minutes <= SOON_MINUTES
      ? { kind: 'soon', event: next.event, minutes }
      : { kind: 'today', event: next.event, minutes };
  }
  // Starting just after midnight, seen from the evening before.
  const small = timed.find(({ ago }) => ago < 0 && -ago <= SOON_MINUTES * MINUTE);
  if (small) return { kind: 'soon', event: small.event, minutes: Math.ceil(-small.ago / MINUTE) };

  if (allDayShoot) return { kind: 'today', event: allDayShoot, minutes: null };

  const wrapped = timed.filter(({ event, ago }) => isShoot(event) && ago >= 0 && ago < WRAP_HOURS * HOUR).at(-1);
  if (wrapped) return { kind: 'wrap', event: wrapped.event };

  if (allDay[0]) return { kind: 'today', event: allDay[0], minutes: null };

  return {
    kind: 'free',
    next: sorted.find((event) => event.event_date.slice(0, 10) > today) ?? null,
    earlier: timed.some(({ event }) => event.event_date.slice(0, 10) === today),
  };
}

/** "3:00 PM". */
export function clock(time: string): string {
  const [h, m] = time.split(':');
  const hour = Number(h);
  return `${hour % 12 || 12}:${m} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/** "in 5 hours", "in 1 hr 20 min", "in 40 minutes". To the minute once it is close. */
export function fromNow(minutes: number): string {
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  if (minutes > SOON_MINUTES) return `in ${Math.round(minutes / 60)} hours`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `in ${hours} ${hours === 1 ? 'hour' : 'hours'}` : `in ${hours} hr ${rest} min`;
}

/** "today", "tomorrow", "on Saturday", "on 14 January", "yesterday". */
export function dayWords(date: string, now: Date): string {
  const days = daysFrom(date, now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  const [y, m, d] = partsOf(date);
  if (days > 1 && days < 7) return `on ${WEEKDAYS[new Date(y, m, d).getDay()]}`;
  return `on ${MONTH_NAMES[m]} ${d}`;
}

/**
 * Past this the day no longer fits behind the name in the title's two lines,
 * and is said in the line above instead: a name can be cut, a date cannot.
 */
const TITLE_WITH_DAY = 28;

/** The small line over the title: when it is. */
export function coverLine(day: HomeDay, now: Date): string {
  switch (day.kind) {
    case 'on':
      return `On now, since ${clock(day.event.event_time ?? '0:00')}`;
    case 'soon':
      return `Starts ${fromNow(day.minutes)}`;
    case 'today':
      return day.event.event_time && day.minutes !== null
        ? `Today, ${clock(day.event.event_time)} · ${fromNow(day.minutes)}`
        : 'Today';
    case 'wrap':
      return `That’s a wrap · ${dayWords(day.event.event_date, now)}, ${clock(day.event.event_time ?? '0:00')}`;
    case 'free': {
      const clear = day.earlier ? 'Nothing else today' : 'Nothing on today';
      if (!day.next) return clear;
      return day.next.title.length > TITLE_WITH_DAY
        ? `${clear}. Next up ${dayWords(day.next.event_date, now)}`
        : `${clear}. Next up`;
    }
  }
}

export function coverTitle(day: HomeDay, now: Date): string {
  if (day.kind !== 'free') return day.event.title;
  if (!day.next) return 'Your schedule is clear';
  return day.next.title.length > TITLE_WITH_DAY
    ? day.next.title
    : `${day.next.title} ${dayWords(day.next.event_date, now)}`;
}

/**
 * What stands in for a photograph, drawn as large as the cover allows: the
 * hour it starts, or the day it is on when there is no hour.
 */
export function coverFigure(day: HomeDay, now: Date): string {
  const event = day.kind === 'free' ? day.next : day.event;
  if (day.kind !== 'free' && event?.event_time) return clock(event.event_time).split(' ')[0];
  return String(event ? partsOf(event.event_date)[2] : now.getDate());
}

export interface WeekDay<E extends DayEvent = DayEvent> {
  key: string;
  /** "Today", then "Thu", "Fri"… */
  label: string;
  /** "Thursday 24 December", for VoiceOver. */
  spoken: string;
  day: number;
  events: E[];
}

/** Today and the six days after it, each with what is on. */
export function weekOf<E extends DayEvent>(events: readonly E[], now: Date): WeekDay<E>[] {
  const sorted = [...events].sort(byStart);
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const key = keyOf(date);
    const weekday = WEEKDAYS[date.getDay()];
    return {
      key,
      label: i === 0 ? 'Today' : weekday.slice(0, 3),
      spoken: `${i === 0 ? 'Today, ' : ''}${weekday}, ${MONTH_NAMES[date.getMonth()]} ${date.getDate()}`,
      day: date.getDate(),
      events: sorted.filter((event) => event.event_date.slice(0, 10) === key),
    };
  });
}

/**
 * The day the week opens on: today when there is more to come than the cover
 * says, and otherwise the next one after it with something on.
 */
export function weekOpensOn(week: readonly WeekDay[], day: HomeDay, now: Date): string {
  const covered = day.kind === 'free' ? null : day.event.id;
  const more = week[0].events.some((event) => {
    const start = startOf(event);
    return event.id !== covered && (!start || start > now);
  });
  if (more) return week[0].key;
  return (week.slice(1).find((day) => day.events.length > 0) ?? week[0]).key;
}
