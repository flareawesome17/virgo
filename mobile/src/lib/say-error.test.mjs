// Run: node --experimental-strip-types --test src/lib/say-error.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { humanizeValidator, isDeveloperText, sayError, sayErrorLine } from './say-error.ts';

/** An ApiError by shape, as src/api/client.ts throws them. */
const api = (status, message, body) => ({ name: 'ApiError', status, message, body });

describe('sayError: the table on board 264', () => {
  it('no connection', () => {
    assert.deepEqual(sayError(api(0, 'Could not reach the server.'), 'Couldn’t save'), {
      kind: 'offline',
      title: 'No connection',
      message: 'Check your connection and try again. Nothing was changed.',
    });
  });
  it('took too long: it may have gone through', () => {
    const said = sayError(api(0, 'The request timed out.'), 'Couldn’t save');
    assert.equal(said.kind, 'timeout');
    assert.match(said.message, /may have gone through/);
  });
  it('signed out', () => {
    assert.equal(sayError(api(401, 'Your session has expired. Please sign in again.'), 'x').title, 'You’ve been signed out');
  });
  it('a 403 worded for developers', () => {
    assert.equal(sayError(api(403, 'Forbidden resource', { message: 'Forbidden resource' }), 'x').kind, 'forbidden');
  });
  it('404 and 409 with no words of their own', () => {
    assert.equal(sayError(api(404, 'Request failed (404)'), 'x').title, 'This isn’t here any more');
    const c = sayError(api(409, 'Request failed (409)'), 'x');
    assert.equal(c.title, 'Someone changed this first');
    assert.match(c.message, /wasn’t saved/);
  });
  it('413 and 429', () => {
    assert.equal(sayError(api(413, 'Request failed (413)'), 'x').kind, 'too-large');
    assert.equal(
      sayError(api(429, 'ThrottlerException: Too Many Requests', { message: 'ThrottlerException: Too Many Requests' }), 'x').title,
      'Too many tries',
    );
  });
  it('a 500 never shows its text', () => {
    const said = sayError(api(500, 'The server had a problem. Please try again in a moment.'), 'x');
    assert.equal(said.title, 'Virgo had a problem');
    assert.equal(said.message, 'Nothing was changed. Try again in a moment.');
  });
});

describe('sayError: the server’s own words', () => {
  it('keeps a message written for people, under the caller’s title', () => {
    assert.deepEqual(
      sayError(api(409, 'That email is already in use', { message: 'That email is already in use' }), 'Couldn’t save'),
      { kind: 'refused', title: 'Couldn’t save', message: 'That email is already in use' },
    );
    assert.equal(
      sayError(api(403, 'You’ve reached 3 workspaces on Free', { message: 'You’ve reached 3 workspaces on Free' }), 'x').kind,
      'refused',
    );
  });
  it('rewrites validator sentences from a 400', () => {
    const said = sayError(
      api(400, 'name must be longer than or equal to 3 characters', {
        message: ['name must be longer than or equal to 3 characters'],
      }),
      'Couldn’t save',
    );
    assert.equal(said.kind, 'invalid');
    assert.equal(said.title, 'Couldn’t save');
    assert.equal(said.message, 'Name needs at least 3 characters. Nothing was changed.');
  });
  it('a 400 it cannot read gets the general line', () => {
    assert.equal(
      sayError(api(400, 'property foo should not exist', { message: ['property foo should not exist'] }), 'x').message,
      'Check what you entered and try again. Nothing was changed.',
    );
  });
  it('one developer sentence among human ones is not shown', () => {
    assert.equal(sayError(api(400, 'x', { message: ['Pick a date', 'startsAt must be a Date instance'] }), 'x').kind, 'invalid');
  });
});

describe('sayError: errors thrown in the app', () => {
  it('keeps a plain sentence', () => {
    assert.equal(sayError(new Error('Allow Photos access in Settings first.'), 'Couldn’t save').message, 'Allow Photos access in Settings first.');
  });
  it('replaces a code', () => {
    assert.equal(sayError(new Error('E_PERMISSION_MISSING'), 'x').message, 'Something went wrong. Nothing was changed. Try again.');
    assert.equal(sayError(new TypeError('undefined is not an object'), 'x').kind, 'unknown');
  });
  it('a fetch that never left is offline', () => {
    assert.equal(sayError(new TypeError('Network request failed'), 'x').kind, 'offline');
  });
  it('nothing at all', () => {
    assert.equal(sayError(undefined, 'Couldn’t save').title, 'Couldn’t save');
  });
});

describe('isDeveloperText', () => {
  for (const t of ['Request failed (409)', 'Forbidden resource', 'albumId must be a UUID', 'duplicate key value violates unique_constraint', 'Cannot POST /v1/x']) {
    it(`flags “${t}”`, () => assert.equal(isDeveloperText(t), true));
  }
  for (const t of ['That email is already in use', 'Your iPhone needs iOS 17 or later', 'Pay with GCash first', 'This album is full']) {
    it(`passes “${t}”`, () => assert.equal(isDeveloperText(t), false));
  }
});

describe('humanizeValidator', () => {
  it('reads the common sentences', () => {
    assert.equal(humanizeValidator('firstName should not be empty'), 'First name can’t be empty.');
    assert.equal(humanizeValidator('email must be an email'), 'Email needs to be an email address.');
    assert.equal(humanizeValidator('bio must be shorter than or equal to 500 characters'), 'Bio can be at most 500 characters.');
    assert.equal(humanizeValidator('address.city should not be empty'), 'City can’t be empty.');
  });
  it('answers null for one it does not know', () => {
    assert.equal(humanizeValidator('items must contain at least 1 elements'), null);
  });
});

describe('sayErrorLine', () => {
  it('leads with what was being done', () => {
    assert.equal(
      sayErrorLine(api(0, 'Could not reach the server.'), 'Couldn’t set the cover'),
      'Couldn’t set the cover. Check your connection and try again. Nothing was changed.',
    );
  });
});
