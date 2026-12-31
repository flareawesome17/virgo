import assert from 'node:assert/strict';
import test from 'node:test';
import { agoLabel, clockTime, dateAndTime, dayLabel, shortDate } from './dates.ts';

const year = new Date().getFullYear();
// Some builds of ICU put a narrow space before AM and PM.
const plain = (text) => text.replace(/\u202f/g, ' ');

test('a day this year has no year', () => {
  assert.match(shortDate(`${year}-12-19`), /^[A-Z][a-z]{2}, Dec 19$/);
});

test('a day in another year says which', () => {
  assert.equal(shortDate('2020-01-03'), 'Fri, Jan 3, 2020');
});

test('a day from the API is that day, whatever the time zone', () => {
  assert.equal(shortDate('2020-03-01'), 'Sun, Mar 1, 2020');
});

test('a moment is read as one, and so is a Date', () => {
  const at = new Date(2020, 4, 9, 16, 30);
  assert.equal(shortDate(at), 'Sat, May 9, 2020');
  assert.equal(shortDate(at.toISOString()), 'Sat, May 9, 2020');
  assert.equal(plain(clockTime(at)), '4:30 PM');
  assert.equal(plain(dateAndTime(at)), 'Sat, May 9, 2020, 4:30 PM');
});

test('what is not a date comes back as it was, never "Invalid Date"', () => {
  assert.equal(shortDate('soon'), 'soon');
  assert.equal(clockTime('soon'), '');
  assert.equal(dateAndTime('soon'), 'soon');
});

test('yesterday, today and tomorrow are named, other days are dates', () => {
  const now = new Date(2020, 1, 28, 23, 30);
  assert.equal(dayLabel('2020-02-28', now), 'Today');
  assert.equal(dayLabel('2020-02-29', now), 'Tomorrow');
  assert.equal(dayLabel('2020-03-01', now), 'Sun, Mar 1, 2020');
  assert.equal(dayLabel('2020-02-27', now), 'Yesterday');
  assert.equal(dayLabel('2020-02-26', now), 'Wed, Feb 26, 2020');
});

test('how long ago follows the calendar, not 24-hour days', () => {
  const now = new Date(2020, 4, 9, 9, 0);
  assert.equal(agoLabel(new Date(2020, 4, 9, 8, 59, 40), now), 'just now');
  assert.equal(agoLabel(new Date(2020, 4, 9, 8, 48), now), '12m ago');
  assert.equal(agoLabel(new Date(2020, 4, 9, 6, 0), now), '3h ago');
  assert.equal(agoLabel(new Date(2020, 4, 8, 23, 0), now), 'Yesterday');
  assert.equal(agoLabel(new Date(2020, 4, 4, 9, 0), now), 'Mon');
  assert.equal(agoLabel(new Date(2020, 4, 2, 9, 0), now), 'Sat, May 2, 2020');
  assert.equal(agoLabel('soon', now), '');
});
