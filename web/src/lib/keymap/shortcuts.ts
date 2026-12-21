/**
 * Every keyboard shortcut in Virgo, in one place.
 *
 * The screens ask this list whether a press is one of their keys (`isKey`),
 * and the ? sheet and Settings › Keyboard read the same list to show them, so
 * what is shown is what the keys do. The keys follow Lightroom Classic's,
 * which most photographers already have in their hands.
 *
 * A key in `keys` is a combination as `combo.ts` reads it. `show` is what a
 * sheet prints instead, when a row stands for several keys (`1–5`) or for a
 * key held rather than pressed (`hold Alt`); a row with no `keys` is shown
 * and does nothing by itself.
 */
import { formatCombo, isMac, parseCombo, pressedKey, pressMatches, type PressLike } from './combo';

export type Scope = 'library' | 'editor' | 'everywhere';

export interface Shortcut {
  scope: Scope;
  /** The section it is listed under. */
  group: string;
  label: string;
  keys: readonly string[];
  show?: readonly string[];
  /** Where it works, for Settings; the scope's name when left out. */
  where?: string;
  /** Held down, it repeats (moving, sizes, undo); everything else acts once. */
  repeat?: boolean;
  /** Only in the Virgo app: a browser keeps the key for itself. */
  appOnly?: boolean;
  /** In the editor: only for Library photos, or only for album photos. */
  only?: 'library' | 'album';
}

const DIGITS_1_5 = ['1', '2', '3', '4', '5'] as const;
const DIGITS_6_9 = ['6', '7', '8', '9'] as const;

export const SHORTCUTS = {
  // ---- the Library ----
  'lib.pick': { scope: 'library', group: 'Cull', label: 'Pick', keys: ['p'] },
  'lib.reject': { scope: 'library', group: 'Cull', label: 'Reject', keys: ['x'] },
  'lib.unflag': { scope: 'library', group: 'Cull', label: 'Clear the flag', keys: ['u'] },
  'lib.cycleFlag': { scope: 'library', group: 'Cull', label: 'Pick, reject, clear in turn', keys: ['`'] },
  'lib.flagStep': { scope: 'library', group: 'Cull', label: 'Flag up, flag down', keys: ['Mod+ArrowUp', 'Mod+ArrowDown'], show: ['Mod+↑ ↓'] },
  'lib.stars': { scope: 'library', group: 'Cull', label: 'Stars', keys: DIGITS_1_5, show: ['1–5'] },
  'lib.noStars': { scope: 'library', group: 'Cull', label: 'No stars', keys: ['0'] },
  'lib.starStep': { scope: 'library', group: 'Cull', label: 'One star less, one more', keys: ['[', ']'], show: ['[ ]'] },
  'lib.label': { scope: 'library', group: 'Cull', label: 'Red, yellow, green, blue label', keys: DIGITS_6_9, show: ['6–9'] },
  'lib.thenNext': { scope: 'library', group: 'Cull', label: 'With any key above: then the next photo', keys: [], show: ['Shift'] },
  'lib.capsLock': { scope: 'library', group: 'Cull', label: 'On: move on after every flag or star', keys: [], show: ['CapsLock'] },

  'lib.keeper': { scope: 'library', group: 'Compare', label: 'This one becomes the keeper', keys: ['ArrowUp'] },
  'lib.swap': { scope: 'library', group: 'Compare', label: 'Swap the two', keys: ['ArrowDown'] },

  'lib.grid': { scope: 'library', group: 'See', label: 'Grid', keys: ['g'] },
  'lib.loupe': { scope: 'library', group: 'See', label: 'Loupe', keys: ['e', 'Enter'] },
  'lib.space': { scope: 'library', group: 'See', label: 'Loupe from the grid, zoom in the loupe', keys: ['Space'] },
  'lib.compare': { scope: 'library', group: 'See', label: 'Compare', keys: ['c'] },
  'lib.edit': { scope: 'library', group: 'See', label: 'Edit the photo', keys: ['d'] },
  'lib.zoom': { scope: 'library', group: 'See', label: 'Zoom to 100% and back', keys: ['z'] },
  'lib.info': { scope: 'library', group: 'See', label: 'Photo details on the photo', keys: ['i'] },
  'lib.fullScreen': { scope: 'library', group: 'See', label: 'Full screen', keys: ['f'] },
  'lib.panels': { scope: 'library', group: 'See', label: 'Hide the panels', keys: ['Tab'] },
  'lib.lights': { scope: 'library', group: 'See', label: 'Dim everything but the photo', keys: ['l'] },

  'lib.prevNext': { scope: 'library', group: 'Move and choose', label: 'Previous, next', keys: ['ArrowLeft', 'ArrowRight'], show: ['← →'], repeat: true },
  'lib.rows': { scope: 'library', group: 'Move and choose', label: 'Row up, row down', keys: ['ArrowUp', 'ArrowDown'], show: ['↑ ↓'], repeat: true },
  'lib.firstLast': { scope: 'library', group: 'Move and choose', label: 'First, last', keys: ['Home', 'End'] },
  'lib.extend': {
    scope: 'library', group: 'Move and choose', label: 'Add to the choice',
    keys: ['Shift+ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Shift+ArrowDown', 'Shift+Home', 'Shift+End'],
    show: ['Shift+← →'], repeat: true,
  },
  'lib.all': { scope: 'library', group: 'Move and choose', label: 'Choose all', keys: ['Mod+a'] },
  'lib.none': { scope: 'library', group: 'Move and choose', label: 'Choose none', keys: ['Mod+d'] },
  'lib.only': { scope: 'library', group: 'Move and choose', label: 'Only this photo', keys: ['Mod+Shift+d'] },
  'lib.leaveOut': { scope: 'library', group: 'Move and choose', label: 'Leave this photo out', keys: ['/'] },
  'lib.escape': { scope: 'library', group: 'Move and choose', label: 'Back to the grid; in the grid, only this photo', keys: ['Escape'] },

  'lib.thumbs': { scope: 'library', group: 'Library', label: 'Bigger, smaller thumbnails', keys: ['=', '-'], show: ['= −'], repeat: true },
  'lib.filters': { scope: 'library', group: 'Library', label: 'Filters', keys: ['\\'] },
  'lib.search': { scope: 'library', group: 'Library', label: 'Search', keys: ['Mod+f'] },
  'lib.clientPicks': { scope: 'library', group: 'Library', label: 'Client picks', keys: ['Mod+Shift+f'] },
  'lib.export': { scope: 'library', group: 'Library', label: 'Export', keys: ['Mod+Shift+e'] },
  'lib.undo': { scope: 'library', group: 'Library', label: 'Undo', keys: ['Mod+z'], repeat: true },

  // ---- the editor ----
  'ed.beforeOnly': { scope: 'editor', group: 'Edit', label: 'Before only', keys: ['\\'] },
  'ed.split': { scope: 'editor', group: 'Edit', label: 'Before and after', keys: ['y'] },
  'ed.undo': { scope: 'editor', group: 'Edit', label: 'Undo', keys: ['Mod+z'], repeat: true },
  'ed.redo': { scope: 'editor', group: 'Edit', label: 'Redo', keys: ['Mod+Shift+z', 'Mod+y'], repeat: true },
  'ed.save': { scope: 'editor', group: 'Edit', label: 'Save', keys: ['Mod+s'] },
  'ed.copy': { scope: 'editor', group: 'Edit', label: 'Copy the edit', keys: ['Mod+c'] },
  'ed.paste': { scope: 'editor', group: 'Edit', label: 'Paste it', keys: ['Mod+v'] },
  'ed.pasteMany': { scope: 'editor', group: 'Edit', label: 'Paste to many', keys: ['Mod+Shift+v'] },
  'ed.pastePrevious': { scope: 'editor', group: 'Edit', label: 'Paste from the previous photo', keys: ['Mod+Alt+v'] },
  'ed.sync': { scope: 'editor', group: 'Edit', label: 'Sync to the chosen photos', keys: ['Mod+Shift+s'], only: 'library' },
  'ed.auto': { scope: 'editor', group: 'Edit', label: 'Auto', keys: ['Mod+u'] },
  'ed.mono': { scope: 'editor', group: 'Edit', label: 'Black and white', keys: ['v'] },
  'ed.resetAll': { scope: 'editor', group: 'Edit', label: 'Reset everything', keys: ['Mod+Shift+r'] },

  'ed.pick': { scope: 'editor', group: 'Opened from the Library', label: 'Pick', keys: ['p'], only: 'library' },
  'ed.reject': { scope: 'editor', group: 'Opened from the Library', label: 'Reject', keys: ['x'], only: 'library' },
  'ed.unflag': { scope: 'editor', group: 'Opened from the Library', label: 'Clear the flag', keys: ['u'], only: 'library' },
  'ed.stars': { scope: 'editor', group: 'Opened from the Library', label: 'Stars', keys: ['0', ...DIGITS_1_5], show: ['0–5'], only: 'library' },
  'ed.label': { scope: 'editor', group: 'Opened from the Library', label: 'Colour label', keys: DIGITS_6_9, show: ['6–9'], only: 'library' },
  'ed.grid': { scope: 'editor', group: 'Opened from the Library', label: 'Back to the grid', keys: ['g'], only: 'library' },

  'ed.crop': { scope: 'editor', group: 'Tools', label: 'Crop', keys: ['r'] },
  'ed.remove': { scope: 'editor', group: 'Tools', label: 'Remove', keys: ['q'] },
  'ed.presets': { scope: 'editor', group: 'Tools', label: 'Presets', keys: ['p'], only: 'album' },
  'ed.whiteBalance': { scope: 'editor', group: 'Tools', label: 'White balance picker', keys: ['w'] },
  'ed.mixer': { scope: 'editor', group: 'Tools', label: 'Colour mixer: drag on the photo', keys: ['t'] },
  'ed.linear': { scope: 'editor', group: 'Tools', label: 'Linear mask', keys: ['m'] },
  'ed.radial': { scope: 'editor', group: 'Tools', label: 'Radial mask', keys: ['Shift+m'] },
  'ed.brush': { scope: 'editor', group: 'Tools', label: 'Brush mask', keys: ['k'] },
  'ed.lasso': { scope: 'editor', group: 'Tools', label: 'Lasso mask', keys: ['l'] },
  'ed.subject': { scope: 'editor', group: 'Tools', label: 'Select the subject', keys: ['Shift+s'] },
  'ed.leave': { scope: 'editor', group: 'Tools', label: 'Leave the tool', keys: ['Escape'] },

  'ed.cropSwap': { scope: 'editor', group: 'In Crop', label: 'Portrait or landscape', keys: ['x'], where: 'Editor, in Crop' },
  'ed.ratioLock': { scope: 'editor', group: 'In Crop', label: 'Lock the ratio', keys: ['a'], where: 'Editor, in Crop' },
  'ed.turn': { scope: 'editor', group: 'In Crop', label: 'Turn left, right', keys: ['Mod+[', 'Mod+]'], where: 'Editor, in Crop' },
  'ed.resetCrop': { scope: 'editor', group: 'In Crop', label: 'Reset the crop', keys: ['Mod+Alt+r'], where: 'Editor, in Crop' },
  'ed.cropDone': { scope: 'editor', group: 'In Crop', label: 'Done', keys: ['Enter'], where: 'Editor, in Crop' },

  'ed.brushSize': { scope: 'editor', group: 'In Masks and Remove', label: 'Brush size', keys: ['[', ']'], show: ['[ ]'], repeat: true, where: 'Editor, brushes' },
  'ed.feather': { scope: 'editor', group: 'In Masks and Remove', label: 'Feather', keys: ['Shift+[', 'Shift+]'], show: ['Shift+[ ]'], repeat: true, where: 'Editor, brushes' },
  'ed.autoMask': { scope: 'editor', group: 'In Masks and Remove', label: 'Auto Mask', keys: ['a'], where: 'Editor, in Masks' },
  'ed.overlay': { scope: 'editor', group: 'In Masks and Remove', label: 'Overlay', keys: ['o'], where: 'Editor, in Masks' },
  'ed.pins': { scope: 'editor', group: 'In Masks and Remove', label: 'Hide the pins', keys: ['h'], where: 'Editor, in Masks and Remove' },
  'ed.erase': { scope: 'editor', group: 'In Masks and Remove', label: 'Erase', keys: [], show: ['hold Alt'], where: 'Editor, brushes' },
  'ed.newSource': { scope: 'editor', group: 'In Masks and Remove', label: 'Find another source for the spot', keys: ['/'], where: 'Editor, in Remove' },
  'ed.deletePart': { scope: 'editor', group: 'In Masks and Remove', label: 'Remove the part or spot', keys: ['Delete', 'Backspace'], show: ['Delete'], where: 'Editor, in Masks and Remove' },

  'ed.zoom': { scope: 'editor', group: 'See', label: 'Fit or 1:1', keys: ['z'] },
  'ed.zoomInOut': { scope: 'editor', group: 'See', label: 'Zoom in, out', keys: ['Mod+=', 'Mod+-'], repeat: true },
  'ed.fit': { scope: 'editor', group: 'See', label: 'Fit', keys: ['Mod+0'] },
  'ed.pan': { scope: 'editor', group: 'See', label: 'Pan', keys: [], show: ['hold Space'] },
  'ed.step': { scope: 'editor', group: 'See', label: 'Previous, next photo', keys: ['ArrowLeft', 'ArrowRight'], show: ['← →'], repeat: true },
  'ed.sliders': { scope: 'editor', group: 'See', label: 'Next, previous slider', keys: ['.', ','], show: ['. ,'], repeat: true },
  'ed.info': { scope: 'editor', group: 'See', label: 'Photo details', keys: ['i'] },

  'ed.newPreset': { scope: 'editor', group: 'In the Virgo app only', label: 'New preset', keys: ['Mod+Shift+n'], appOnly: true },
  'ed.importPresets': { scope: 'editor', group: 'In the Virgo app only', label: 'Import presets', keys: ['Mod+Shift+i'], appOnly: true },
  'ed.newVersion': { scope: 'editor', group: 'In the Virgo app only', label: 'New version', keys: ['Mod+n'], appOnly: true },

  // ---- everywhere ----
  'app.keys': { scope: 'everywhere', group: 'Everywhere', label: 'Keys for this screen', keys: ['?', 'Mod+/'] },
  'app.settings': { scope: 'everywhere', group: 'Everywhere', label: 'Settings', keys: ['Mod+,'] },
  'app.jump': { scope: 'everywhere', group: 'Everywhere', label: 'Jump to', keys: ['Mod+k'], appOnly: true },
  'app.backForward': { scope: 'everywhere', group: 'Everywhere', label: 'Back, forward', keys: ['Alt+ArrowLeft', 'Alt+ArrowRight'], show: ['Alt+← →'] },
  'app.library': { scope: 'everywhere', group: 'Everywhere', label: 'The Library', keys: ['Mod+Alt+1'], appOnly: true },
  'app.editor': { scope: 'everywhere', group: 'Everywhere', label: 'Edit the photo in view', keys: ['Mod+Alt+2'], appOnly: true, where: 'Library' },
} as const satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

const ALL = SHORTCUTS as Record<ShortcutId, Shortcut>;

/** Each shortcut's combinations, read once. */
const PARSED = new Map(Object.entries(ALL).map(([id, s]) => [id, s.keys.map(parseCombo)]));

let mac: boolean | null = null;
function onMac(): boolean {
  if (mac === null) mac = isMac();
  return mac;
}

export interface KeyPress extends PressLike {
  repeat?: boolean;
}

/**
 * Whether a key press is this shortcut. `anyShift` lets Shift come along, for
 * the cull keys that move on to the next photo with Shift held.
 */
export function isKey(e: KeyPress, id: ShortcutId, { anyShift = false, mac: onMacOverride }: { anyShift?: boolean; mac?: boolean } = {}): boolean {
  const s = ALL[id];
  if (e.repeat && !s.repeat) return false;
  const m = onMacOverride ?? onMac();
  return (PARSED.get(id) ?? []).some(
    (combo) => pressMatches(e, combo, m) || (anyShift && !combo.shift && e.shiftKey && pressMatches(e, { ...combo, shift: true }, m)),
  );
}

/** The digit a press is, 0–9, or null. */
export function pressedDigit(e: PressLike): number | null {
  const key = pressedKey(e);
  return /^[0-9]$/.test(key) ? Number(key) : null;
}

/** Which of a shortcut's keys was pressed, by its place in `keys` (0 for the first). */
export function whichKey(e: PressLike, id: ShortcutId, opts: { anyShift?: boolean; mac?: boolean } = {}): number {
  const m = opts.mac ?? onMac();
  return (PARSED.get(id) ?? []).findIndex(
    (combo) => pressMatches(e, combo, m) || (!!opts.anyShift && !combo.shift && e.shiftKey && pressMatches(e, { ...combo, shift: true }, m)),
  );
}

export function shortcut(id: ShortcutId): Shortcut {
  return ALL[id];
}

/** What a sheet prints for a shortcut: one chip per entry. */
export function shownKeys(s: Shortcut, onMacNow: boolean): string[] {
  const texts = s.show ?? s.keys;
  return texts.map((t) => formatKeyText(t, onMacNow));
}

/** One shortcut's first key, for a button's title: `Undo (Ctrl Z)`. */
export function keyHint(id: ShortcutId, onMacNow = onMac()): string {
  return shownKeys(ALL[id], onMacNow)[0] ?? '';
}

function formatKeyText(text: string, onMacNow: boolean): string {
  if (text.startsWith('hold ')) {
    const held = text.slice(5);
    return `hold ${onMacNow ? ({ Alt: '⌥', Shift: '⇧' } as Record<string, string>)[held] ?? held : held}`;
  }
  if (text === 'Shift') return onMacNow ? '⇧' : 'Shift';
  return formatCombo(text, onMacNow);
}

export interface ShortcutRow extends Shortcut {
  id: ShortcutId;
}

export function shortcutsIn(scope: Scope): ShortcutRow[] {
  return (Object.entries(ALL) as [ShortcutId, Shortcut][]).filter(([, s]) => s.scope === scope).map(([id, s]) => ({ ...s, id }));
}

export const SCOPE_NAMES: Record<Scope, string> = { library: 'Library', editor: 'Editor', everywhere: 'Everywhere' };

/** The sheet's columns, as lists of groups, for each screen. */
export const SHEET_COLUMNS: Record<Scope, readonly (readonly string[])[]> = {
  library: [['Cull', 'Compare'], ['See', 'Library'], ['Move and choose']],
  editor: [['Edit', 'Opened from the Library'], ['Tools', 'In Crop'], ['In Masks and Remove', 'See', 'In the Virgo app only']],
  everywhere: [['Everywhere']],
};

/** Whether a row matches what was typed in a sheet's search: its words, or its keys. */
export function rowMatches(row: Shortcut, term: string, onMacNow: boolean): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return true;
  if (row.label.toLowerCase().includes(t) || row.group.toLowerCase().includes(t)) return true;
  return shownKeys(row, onMacNow).some((k) => k.toLowerCase() === t || k.toLowerCase().replace(/\s+/g, '') === t.replace(/\s+/g, ''));
}
