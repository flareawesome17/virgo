/**
 * Key combinations: reading one off a key press, and writing one out for
 * Windows or a Mac.
 *
 * A combination is written once, as in `Mod+Shift+e`, and means Ctrl on
 * Windows and ⌘ on a Mac. Modifiers must match exactly, so Ctrl Z and
 * Ctrl Shift Z stay two different keys.
 *
 * Keys are matched by what they are, not where: a letter by the letter it
 * types (so P is P on any layout), a digit by its key (so Shift 1 is still 1,
 * not !), and the few symbols Shift changes ([ → {, = → +) by their key too.
 */

export type Modifier = 'Mod' | 'Shift' | 'Alt';

export interface Combo {
  key: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

/** Keys whose character already needs Shift: Shift is not asked of them. */
const SHIFTED = new Set(['?']);

/** Symbols read off the key's place, for when Shift has changed the character. */
const BY_CODE: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Equal: '=',
  Minus: '-',
  NumpadAdd: '=',
  NumpadSubtract: '-',
  Period: '.',
  Comma: ',',
  Backslash: '\\',
  Slash: '/',
  NumpadDivide: '/',
};

const SYMBOLS = '[]`=-.,\\/';

export function parseCombo(text: string): Combo {
  // `+` is never a key here: = stands for it, as on the key itself.
  const parts = text.split('+');
  const key = parts.pop() ?? '';
  const has = (m: Modifier) => parts.includes(m);
  return { key, mod: has('Mod'), shift: has('Shift'), alt: has('Alt') };
}

export interface PressLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  getModifierState?: (key: string) => boolean;
}

/** The key a press is, in the names combinations use: `p`, `1`, `[`, `ArrowLeft`, `Space`. */
export function pressedKey(e: PressLike): string {
  const code = e.code ?? '';
  if (e.key === '?') return '?';
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (e.key === ' ' || code === 'Space') return 'Space';
  if (e.key === 'Esc') return 'Escape';
  if (e.key.length === 1) {
    const k = e.key.toLowerCase();
    if (/^[a-z]$/.test(k)) return k;
    if (SYMBOLS.includes(k)) return k;
    if (BY_CODE[code]) return BY_CODE[code];
    // Option and a letter on a Mac types a symbol (⌥R is ®): the key's letter.
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    return k;
  }
  return e.key;
}

/** Whether a press is this combination, on this platform. */
export function pressMatches(e: PressLike, combo: Combo, mac: boolean): boolean {
  if (pressedKey(e) !== combo.key) return false;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const none = !e.ctrlKey && !e.metaKey;
  if (combo.mod ? !mod : !none) return false;
  if (combo.alt !== e.altKey) return false;
  // AltGr types characters on many layouts and arrives as Ctrl Alt.
  if (combo.mod && combo.alt && e.getModifierState?.('AltGraph')) return false;
  if (!SHIFTED.has(combo.key) && combo.shift !== e.shiftKey) return false;
  return true;
}

const WINDOWS_NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Enter: 'Enter',
  Space: 'Space',
  Delete: 'Delete',
  Backspace: 'Backspace',
  CapsLock: 'Caps Lock',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  '-': '−',
};

const MAC_NAMES: Record<string, string> = {
  ...WINDOWS_NAMES,
  Escape: 'esc',
  Enter: 'return',
  Delete: 'delete',
  Backspace: 'delete',
  Tab: 'tab',
  CapsLock: 'caps lock',
  Home: 'home',
  End: 'end',
};

/**
 * A combination as the keys are labelled: `Ctrl Shift E` on Windows, `⇧⌘E`
 * on a Mac. A key this file has no name for is shown as written, so a sheet
 * can say `1–5` or `← →`.
 */
export function formatCombo(text: string, mac: boolean): string {
  const combo = parseCombo(text);
  const names = mac ? MAC_NAMES : WINDOWS_NAMES;
  const key = names[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : combo.key);
  if (mac) {
    const mods = `${combo.alt ? '⌥' : ''}${combo.shift ? '⇧' : ''}${combo.mod ? '⌘' : ''}`;
    // A word keeps a space after the symbols (⌘ return); a letter or arrow runs on (⇧⌘S).
    return mods && /^[a-z]{2,}/i.test(key) ? `${mods} ${key}` : `${mods}${key}`;
  }
  return [combo.mod && 'Ctrl', combo.alt && 'Alt', combo.shift && 'Shift', key].filter(Boolean).join(' ');
}

/** Whether this browser runs on a Mac (or an iPad with a keyboard). */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '';
  return /mac|iphone|ipad/i.test(platform) || /Macintosh/.test(navigator.userAgent);
}

/**
 * Whether a key press belongs to a field rather than to the screen's keys.
 *
 * Text fields, selects and anything editable keep every key. A slider keeps
 * only the keys that move it, so P still picks with the thumbnail slider in
 * focus; checkboxes and buttons keep only Space and Enter.
 */
export function inField(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.matches !== 'function') return false;
  if (el.isContentEditable || el.matches('textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"]')) return true;
  if (el.matches('input[type=range]')) return /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(key);
  if (el.matches('input[type=checkbox], input[type=radio], input[type=button], input[type=submit]')) return key === ' ' || key === 'Enter';
  return el.matches('input');
}
