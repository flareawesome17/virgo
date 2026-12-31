// Run: node --experimental-strip-types --test src/lib/tabs-in-front.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tabsInFront } from './tabs-in-front.ts';

const tabs = { type: 'tab', index: 0, routes: [{ name: 'index' }, { name: 'feed' }] };
const app = (index, ...routes) => ({ type: 'stack', index: 0, routes: [{ name: '(app)', state: { type: 'stack', index, routes } }] });

describe('tabsInFront', () => {
  it('says yes on a tab', () => {
    assert.equal(tabsInFront(app(0, { name: '(tabs)', state: tabs })), true);
  });

  it('says no on a page opened over the tabs, which are still underneath', () => {
    assert.equal(tabsInFront(app(1, { name: '(tabs)', state: tabs }, { name: 'jobs/[slug]' })), false);
  });

  it('says no on a page with a stack of its own', () => {
    const album = { name: 'albums/[albumId]', state: { type: 'stack', index: 0, routes: [{ name: 'index' }] } };
    assert.equal(tabsInFront(app(1, { name: '(tabs)', state: tabs }, album)), false);
  });

  it('says yes when the tabs are on top of something else', () => {
    assert.equal(tabsInFront(app(1, { name: 'jobs/[slug]' }, { name: '(tabs)', state: tabs })), true);
  });

  it('says no before the tabs have drawn, or before there is anything', () => {
    assert.equal(tabsInFront(app(0, { name: '(tabs)' })), false);
    assert.equal(tabsInFront(undefined), false);
  });

  it('takes the last screen as the one in front when the state does not say', () => {
    assert.equal(tabsInFront({ routes: [{ state: tabs }, {}] }), false);
    assert.equal(tabsInFront({ routes: [{}, { state: tabs }] }), true);
  });
});
