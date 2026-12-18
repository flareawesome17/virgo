// Run: node --experimental-strip-types --test src/lib/signup-credentials.test.mjs
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  forgetSignupCredentials,
  heldSignupCredentials,
  holdSignupCredentials,
  moveHeldSignupEmail,
} from './signup-credentials.ts';

describe('the password typed at sign-up, held for "I have confirmed" (board 275)', () => {
  afterEach(() => {
    forgetSignupCredentials();
    mock.timers.reset();
  });

  it('holds the address and password for the screen after sign-up', () => {
    holdSignupCredentials(' mia@studio.ph ', 'correct horse');
    assert.deepEqual(heldSignupCredentials('mia@studio.ph'), { email: 'mia@studio.ph', password: 'correct horse' });
  });

  it('matches the address whatever its case, and not another address', () => {
    holdSignupCredentials('Mia@Studio.ph', 'pw12345678');
    assert.ok(heldSignupCredentials('mia@studio.ph'));
    assert.equal(heldSignupCredentials('someone@else.ph'), null);
  });

  it('nothing is held before sign-up, or after it is forgotten', () => {
    assert.equal(heldSignupCredentials('mia@studio.ph'), null);
    holdSignupCredentials('mia@studio.ph', 'pw12345678');
    forgetSignupCredentials();
    assert.equal(heldSignupCredentials(), null);
  });

  it('forgets after half an hour', () => {
    mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    holdSignupCredentials('mia@studio.ph', 'pw12345678');
    mock.timers.tick(29 * 60_000);
    assert.ok(heldSignupCredentials('mia@studio.ph'));
    mock.timers.tick(2 * 60_000);
    assert.equal(heldSignupCredentials('mia@studio.ph'), null);
  });

  it('follows the account to its new address (board 277)', () => {
    holdSignupCredentials('mia@studo.ph', 'pw12345678');
    moveHeldSignupEmail('mia@studio.ph');
    assert.equal(heldSignupCredentials('mia@studo.ph'), null);
    assert.deepEqual(heldSignupCredentials('mia@studio.ph'), { email: 'mia@studio.ph', password: 'pw12345678' });
  });
});
