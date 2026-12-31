// Run: node --experimental-strip-types --test src/lib/home-day.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clock, coverFigure, coverLine, coverTitle, dayWords, fromNow, homeDay, weekOf, weekOpensOn,
} from './home-day.ts';

/** Wednesday 23 December 2026, at an hour. */
const at = (h, m = 0, day = 23) => new Date(2026, 11, day, h, m);
const ev = (over = {}) => ({
  id: over.id ?? over.title ?? 'e',
  title: 'Andrea & Paolo, wedding',
  event_date: '2026-12-23',
  event_time: '15:00:00',
  event_type: 'event',
  location: null,
  ...over,
});
const wedding = ev();

describe('homeDay', () => {
  it('counts down through the day of a shoot', () => {
    assert.deepEqual(homeDay([wedding], at(10)), { kind: 'today', event: wedding, minutes: 300 });
    assert.deepEqual(homeDay([wedding], at(12)), { kind: 'soon', event: wedding, minutes: 180 });
    assert.deepEqual(homeDay([wedding], at(14, 59)), { kind: 'soon', event: wedding, minutes: 1 });
    assert.equal(homeDay([wedding], at(15)).kind, 'on');
    assert.equal(homeDay([wedding], at(18, 59)).kind, 'on');
    assert.equal(homeDay([wedding], at(19)).kind, 'wrap');
  });

  it('asks for the photos until the next morning, and then stops', () => {
    assert.equal(homeDay([wedding], at(8, 59, 24)).kind, 'wrap');
    assert.deepEqual(homeDay([wedding], at(9, 0, 24)), { kind: 'free', next: null, earlier: false });
  });

  it('never wraps a meeting: there are no photos to add', () => {
    const call = ev({ event_type: 'meeting' });
    assert.equal(homeDay([call], at(15, 30)).kind, 'on');
    assert.deepEqual(homeDay([call], at(16)), { kind: 'free', next: null, earlier: true });
  });

  it('gives way to what is next today', () => {
    const delivery = ev({ title: 'Delivery', event_type: 'delivery', event_time: '20:00:00' });
    assert.equal(homeDay([wedding, delivery], at(19, 30)).event, delivery);
    assert.equal(homeDay([delivery, wedding], at(10)).event, wedding);
  });

  it('stays on the shoot through a call in the middle of it', () => {
    const call = ev({ title: 'Call', event_type: 'meeting', event_time: '16:00:00' });
    assert.equal(homeDay([wedding, call], at(16, 10)).event, wedding);
  });

  it('puts a shoot with no hour ahead of last night’s photos, and other all-day things behind', () => {
    const allDay = ev({ title: 'Prenup', event_date: '2026-12-24', event_time: null });
    const editing = { ...allDay, title: 'Editing', event_type: 'editing' };
    assert.deepEqual(homeDay([wedding, allDay], at(7, 0, 24)), { kind: 'today', event: allDay, minutes: null });
    assert.equal(homeDay([wedding, editing], at(7, 0, 24)).kind, 'wrap');
    assert.equal(homeDay([wedding, editing], at(10, 0, 24)).event, editing);
  });

  it('keeps a shoot with no hour through a call, but not through another shoot', () => {
    const allDay = ev({ title: 'Prenup', event_time: null });
    const call = ev({ title: 'Call', event_type: 'meeting', event_time: '18:00' });
    for (const hour of [9, 16, 18, 20]) {
      assert.deepEqual(homeDay([allDay, call], at(hour)), { kind: 'today', event: allDay, minutes: null });
    }
    assert.equal(homeDay([allDay, wedding], at(10)).event, wedding);
    assert.equal(homeDay([allDay, wedding], at(16)).event, wedding);
  });

  it('sees a midnight start coming from the evening before', () => {
    const countdown = ev({ title: 'New year', event_date: '2026-12-24', event_time: '00:30' });
    assert.deepEqual(homeDay([countdown], at(23, 30)), { kind: 'soon', event: countdown, minutes: 60 });
  });

  it('names the next one on a free day, soonest first, whatever order they came in', () => {
    const sat = ev({ title: 'Kape Uno', event_date: '2026-12-26' });
    const later = ev({ title: 'Santos', event_date: '2027-01-14' });
    assert.deepEqual(homeDay([later, sat], at(9)), { kind: 'free', next: sat, earlier: false });
    // One that was earlier today is not next.
    const call = ev({ title: 'Call', event_type: 'meeting', event_time: '08:00' });
    assert.deepEqual(homeDay([later, call], at(12)), { kind: 'free', next: later, earlier: true });
    assert.deepEqual(homeDay([], at(9)), { kind: 'free', next: null, earlier: false });
  });
});

describe('the words on the cover', () => {
  const line = (events, now) => coverLine(homeDay(events, now), now);
  it('says when, for each state', () => {
    assert.equal(line([wedding], at(10)), 'Today, 3:00 PM · in 5 hours');
    assert.equal(line([wedding], at(14)), 'Starts in 1 hour');
    assert.equal(line([wedding], at(13, 40)), 'Starts in 1 hr 20 min');
    assert.equal(line([wedding], at(14, 59)), 'Starts in 1 minute');
    assert.equal(line([wedding], at(16)), 'On now, since 3:00 PM');
    assert.equal(line([wedding], at(20)), 'That’s a wrap · today, 3:00 PM');
    assert.equal(line([wedding], at(1, 0, 24)), 'That’s a wrap · yesterday, 3:00 PM');
    assert.equal(line([ev({ event_time: null })], at(10)), 'Today');
    assert.equal(line([], at(10)), 'Nothing on today');
    assert.equal(line([ev({ event_type: 'editing', event_time: '09:00' })], at(12)), 'Nothing else today');
  });

  it('puts the day in a free day’s title', () => {
    const title = (event_date) => {
      const now = at(9);
      return coverTitle(homeDay([ev({ title: 'Kape Uno', event_date })], now), now);
    };
    assert.equal(title('2026-12-24'), 'Kape Uno tomorrow');
    assert.equal(title('2026-12-26'), 'Kape Uno on Saturday');
    assert.equal(title('2026-12-30'), 'Kape Uno on December 30');
    assert.equal(coverTitle({ kind: 'free', next: null }, at(9)), 'Your schedule is clear');
  });

  it('says the day above a name too long to carry it', () => {
    const now = at(9);
    const title = 'Andrea Villanueva & Paolo Mendoza-Reyes';
    const day = homeDay([ev({ title, event_date: '2026-12-26' })], now);
    assert.equal(coverTitle(day, now), title);
    assert.equal(coverLine(day, now), 'Nothing on today. Next up on Saturday');
  });

  it('draws the hour, or the day when there is no hour', () => {
    assert.equal(coverFigure(homeDay([wedding], at(10)), at(10)), '3:00');
    assert.equal(coverFigure(homeDay([ev({ event_time: null })], at(10)), at(10)), '23');
    assert.equal(coverFigure(homeDay([ev({ event_date: '2026-12-26' })], at(10)), at(10)), '26');
    assert.equal(coverFigure({ kind: 'free', next: null }, at(10)), '23');
  });

  it('reads clocks at the edges', () => {
    assert.equal(clock('00:05:00'), '12:05 AM');
    assert.equal(clock('12:30'), '12:30 PM');
    assert.equal(fromNow(181), 'in 3 hours');
    assert.equal(dayWords('2027-01-14', at(9)), 'on January 14');
  });
});

describe('the week', () => {
  it('is today and six more, across a new year, each with its own', () => {
    const now = new Date(2026, 11, 29, 22);
    const week = weekOf([ev({ event_date: '2027-01-02' }), ev({ id: 'b', event_date: '2027-01-02', event_time: '09:00' })], now);
    assert.deepEqual(week.map((d) => d.label), ['Today', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon']);
    assert.deepEqual(week.map((d) => d.day), [29, 30, 31, 1, 2, 3, 4]);
    assert.deepEqual(week[4].events.map((e) => e.id), ['b', ev().id]);
    assert.equal(week[4].spoken, 'Saturday, January 2');
    assert.equal(weekOpensOn(week, homeDay([], now), now), '2027-01-02');
  });

  it('opens on today while something else is still to come', () => {
    const delivery = ev({ id: 'd', title: 'Delivery', event_type: 'delivery', event_time: '20:00' });
    const sat = ev({ id: 's', event_date: '2026-12-26' });
    const events = [wedding, delivery, sat];
    const opens = (now) => weekOpensOn(weekOf(events, now), homeDay(events, now), now);
    assert.equal(opens(at(10)), '2026-12-23');
    // The cover has the delivery by now, and the wedding is behind you.
    assert.equal(opens(at(19, 30)), '2026-12-26');
  });

  it('opens on today when nothing follows it', () => {
    assert.equal(weekOpensOn(weekOf([wedding], at(9)), homeDay([wedding], at(9)), at(9)), '2026-12-23');
  });
});
