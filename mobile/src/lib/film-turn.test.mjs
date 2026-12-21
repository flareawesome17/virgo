// Run: node --experimental-strip-types --test src/lib/film-turn.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFilmTurn, nextFilmTurn } from './film-turn.ts';

describe('nextFilmTurn', () => {
  it('keeps the playing card while it is still on screen', () => {
    // The card above nudges into view: it is first, but the film keeps going.
    assert.equal(nextFilmTurn('film', ['above', 'film']), 'film');
  });

  it('passes to the first card on screen once the playing one is gone', () => {
    assert.equal(nextFilmTurn('film', ['next', 'after']), 'next');
  });

  it('starts with the first card on screen', () => {
    assert.equal(nextFilmTurn(null, ['a', 'b']), 'a');
  });

  it('is nobody when nothing is on screen', () => {
    assert.equal(nextFilmTurn('a', []), null);
  });
});

describe('createFilmTurn', () => {
  it('says whose turn it is, focused or not', () => {
    const turn = createFilmTurn();
    turn.set({ id: 'a' });
    turn.set({ focused: false });
    assert.equal(turn.current(), 'a');
    assert.equal(turn.isActive('a'), false);
  });
});
