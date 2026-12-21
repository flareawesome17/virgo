// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/keymap/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCombo, inField, pressedKey } from './combo';
import { isKey, pressedDigit, rowMatches, SHEET_COLUMNS, SHORTCUTS, shortcut, shortcutsIn, shownKeys, whichKey } from './shortcuts';

const press = (key, { code = '', ctrl = false, meta = false, shift = false, alt = false, repeat = false, altGraph = false } = {}) => ({
  key, code, ctrlKey: ctrl, metaKey: meta, shiftKey: shift, altKey: alt, repeat,
  getModifierState: (m) => m === 'AltGraph' && altGraph,
});
const win = { mac: false };
const mac = { mac: true };

test('letters match by the letter, whatever Shift or the layout does', () => {
  assert.equal(isKey(press('p', { code: 'KeyP' }), 'lib.pick', win), true);
  assert.equal(isKey(press('P', { code: 'KeyP', shift: true }), 'lib.pick', win), false);
  assert.equal(isKey(press('P', { code: 'KeyP', shift: true }), 'lib.pick', { ...win, anyShift: true }), true);
  // A layout where the P key is somewhere else still types p.
  assert.equal(isKey(press('p', { code: 'KeyR' }), 'lib.pick', win), true);
});

test('digits match by the key, so Shift 1 is still 1', () => {
  assert.equal(pressedDigit(press('!', { code: 'Digit1', shift: true })), 1);
  assert.equal(isKey(press('!', { code: 'Digit1', shift: true }), 'lib.stars', { ...win, anyShift: true }), true);
  assert.equal(isKey(press('3', { code: 'Numpad3' }), 'lib.stars', win), true);
  assert.equal(isKey(press('7', { code: 'Digit7' }), 'lib.stars', win), false);
  assert.equal(whichKey(press('8', { code: 'Digit8' }), 'lib.label', win), 2);
});

test('Shift-changed symbols match by their key', () => {
  assert.equal(pressedKey(press('{', { code: 'BracketLeft', shift: true })), '[');
  assert.equal(isKey(press('{', { code: 'BracketLeft', shift: true }), 'ed.feather', win), true);
  assert.equal(isKey(press('{', { code: 'BracketLeft', shift: true }), 'ed.brushSize', win), false);
  assert.equal(isKey(press('+', { code: 'Equal', shift: true, ctrl: true }), 'ed.zoomInOut', win), false);
  assert.equal(isKey(press('=', { code: 'Equal', ctrl: true }), 'ed.zoomInOut', win), true);
  assert.equal(isKey(press('-', { code: 'NumpadSubtract', ctrl: true }), 'ed.zoomInOut', win), true);
});

test('? needs no Shift of its own', () => {
  assert.equal(isKey(press('?', { code: 'Slash', shift: true }), 'app.keys', win), true);
  assert.equal(isKey(press('/', { code: 'Slash', ctrl: true }), 'app.keys', win), true);
  assert.equal(isKey(press('/', { code: 'Slash' }), 'app.keys', win), false);
});

test('Mod is Ctrl on Windows and ⌘ on a Mac, and nothing else counts', () => {
  const z = (o) => press('z', { code: 'KeyZ', ...o });
  assert.equal(isKey(z({ ctrl: true }), 'ed.undo', win), true);
  assert.equal(isKey(z({ meta: true }), 'ed.undo', win), false);
  assert.equal(isKey(z({ meta: true }), 'ed.undo', mac), true);
  assert.equal(isKey(z({ ctrl: true }), 'ed.undo', mac), false);
  assert.equal(isKey(z({ ctrl: true, shift: true }), 'ed.undo', win), false);
  assert.equal(isKey(z({ ctrl: true, shift: true }), 'ed.redo', win), true);
  assert.equal(isKey(z({}), 'ed.zoom', win), true);
  assert.equal(isKey(z({ ctrl: true }), 'ed.zoom', win), false);
});

test('Option and a letter on a Mac still reads as the letter', () => {
  assert.equal(isKey(press('®', { code: 'KeyR', meta: true, alt: true }), 'ed.resetCrop', mac), true);
  assert.equal(isKey(press('√', { code: 'KeyV', meta: true, alt: true }), 'ed.pastePrevious', mac), true);
});

test('AltGr typing a character is not Ctrl Alt', () => {
  assert.equal(isKey(press('v', { code: 'KeyV', ctrl: true, alt: true }), 'ed.pastePrevious', win), true);
  assert.equal(isKey(press('v', { code: 'KeyV', ctrl: true, alt: true, altGraph: true }), 'ed.pastePrevious', win), false);
});

test('a held key repeats only where that is useful', () => {
  assert.equal(isKey(press('p', { code: 'KeyP', repeat: true }), 'lib.pick', win), false);
  assert.equal(isKey(press('ArrowRight', { code: 'ArrowRight', repeat: true }), 'lib.prevNext', win), true);
  assert.equal(isKey(press('z', { code: 'KeyZ', ctrl: true, repeat: true }), 'ed.undo', win), true);
});

test('keys are written as each keyboard labels them', () => {
  assert.equal(formatCombo('Mod+Shift+e', false), 'Ctrl Shift E');
  assert.equal(formatCombo('Mod+Shift+e', true), '⇧⌘E');
  assert.equal(formatCombo('Mod+Alt+r', true), '⌥⌘R');
  assert.equal(formatCombo('Enter', true), 'return');
  assert.equal(formatCombo('Mod+Enter', true), '⌘ return');
  assert.equal(formatCombo('Mod+-', false), 'Ctrl −');
  assert.equal(formatCombo('Shift+← →', true), '⇧← →');
  assert.equal(formatCombo('CapsLock', false), 'Caps Lock');
  assert.deepEqual(shownKeys(shortcut('ed.erase'), true), ['hold ⌥']);
  assert.deepEqual(shownKeys(shortcut('ed.erase'), false), ['hold Alt']);
  assert.deepEqual(shownKeys(shortcut('lib.loupe'), false), ['E', 'Enter']);
});

test('fields keep their keys; a slider keeps only the ones that move it', () => {
  const el = (selector) => ({ matches: (s) => s.split(',').some((x) => x.trim() === selector), isContentEditable: false });
  assert.equal(inField(el('input'), 'p'), true);
  assert.equal(inField(el('textarea'), 'p'), true);
  assert.equal(inField(el('input[type=range]'), 'p'), false);
  assert.equal(inField(el('input[type=range]'), 'ArrowLeft'), true);
  assert.equal(inField(el('input[type=checkbox]'), 'p'), false);
  assert.equal(inField(el('input[type=checkbox]'), ' '), true);
  assert.equal(inField(null, 'p'), false);
});

test('every key a sheet lists is in one of its columns, and no screen gives one key two jobs by accident', () => {
  for (const scope of ['library', 'editor', 'everywhere']) {
    const groups = new Set(SHEET_COLUMNS[scope].flat());
    for (const row of shortcutsIn(scope)) assert.ok(groups.has(row.group), `${row.id} is in "${row.group}", which no column shows`);
  }
  // Keys that share a combination must be told apart by where they work.
  const allowed = new Set([
    'lib.keeper|lib.rows', 'lib.rows|lib.swap', // compare vs the grid
    'ed.pick|ed.presets', // Library photos vs album photos
    'ed.cropSwap|ed.reject', 'ed.autoMask|ed.ratioLock', // in Crop vs elsewhere, in Masks vs in Crop
  ]);
  for (const scope of ['library', 'editor']) {
    const seen = new Map();
    for (const row of shortcutsIn(scope)) {
      for (const k of row.keys) {
        const other = seen.get(k);
        if (other) assert.ok(allowed.has([other, row.id].sort().join('|')), `${other} and ${row.id} both use ${k}`);
        seen.set(k, row.id);
      }
    }
  }
});

test('search finds a row by its words or its keys', () => {
  assert.equal(rowMatches(shortcut('lib.export'), 'export', false), true);
  assert.equal(rowMatches(shortcut('lib.export'), 'ctrl shift e', false), true);
  assert.equal(rowMatches(shortcut('lib.export'), '⇧⌘e', true), true);
  assert.equal(rowMatches(shortcut('lib.export'), 'crop', false), false);
  assert.ok(Object.keys(SHORTCUTS).length > 80);
});
