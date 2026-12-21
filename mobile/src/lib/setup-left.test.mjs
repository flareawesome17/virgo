// Run: node --experimental-strip-types --test src/lib/setup-left.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setupLeft, setupLeftLine } from './setup-left.ts';

const complete = {
  displayName: 'Mia Santos',
  roles: ['Photographer'],
  customRoles: [],
  addressCity: 'Quezon City',
};

describe('setupLeft', () => {
  it('asks nothing of a complete profile, or of nobody', () => {
    assert.deepEqual(setupLeft(complete), []);
    assert.deepEqual(setupLeft(null), []);
  });

  it('asks a new email account for its role and city', () => {
    assert.deepEqual(setupLeft({ ...complete, roles: [], addressCity: null }), ['roles', 'city']);
  });

  it('takes a role of their own as a role', () => {
    assert.deepEqual(setupLeft({ ...complete, roles: [], customRoles: ['Photo booth'] }), []);
  });

  it('asks for the name only when there is none, as when Apple hid it', () => {
    assert.deepEqual(setupLeft({ ...complete, displayName: '  ' }), ['name']);
    assert.deepEqual(
      setupLeft({ displayName: null, roles: undefined, customRoles: undefined, addressCity: '' }),
      ['name', 'roles', 'city'],
    );
  });
});

describe('setupLeftLine', () => {
  it('says what is left in words', () => {
    assert.equal(setupLeftLine(['city']), '1 thing left: where you work.');
    assert.equal(
      setupLeftLine(['roles', 'city']),
      '2 things left: what you do on a shoot, and where you work.',
    );
    assert.equal(
      setupLeftLine(['name', 'roles', 'city']),
      '3 things left: your name, what you do on a shoot, and where you work.',
    );
  });
});
