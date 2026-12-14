/**
 * What the phone's editor remembers on this phone only: whether "How editing
 * works" was shown, which preset groups are hidden, the group last open, and
 * whether to find masks on the phone's own photos without asking (board 242).
 * Not the account's: hiding Virgo's looks here leaves them on the computer.
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'virgo.photo-edit.prefs.v1';

export interface EditorPrefs {
  introSeen: boolean;
  hiddenGroups: string[];
  lastGroup: string | null;
  findWithoutAsking: boolean;
  /** The tool panel slid down to one line, so the photo gets the screen (board 244). */
  panelDown: boolean;
  /** How the Masks tab shows a mask over the photo (board 247). */
  maskOverlay: 'red' | 'green' | 'blue' | 'bw';
}

const DEFAULTS: EditorPrefs = { introSeen: false, hiddenGroups: [], lastGroup: null, findWithoutAsking: false, panelDown: false, maskOverlay: 'red' };

let prefs: EditorPrefs = DEFAULTS;
let loaded = false;
let loading: Promise<EditorPrefs> | null = null;
const listeners = new Set<() => void>();

function read(raw: string | null): EditorPrefs {
  try {
    const value = raw ? (JSON.parse(raw) as Partial<EditorPrefs>) : {};
    return {
      introSeen: value.introSeen === true,
      hiddenGroups: Array.isArray(value.hiddenGroups) ? value.hiddenGroups.filter((name): name is string => typeof name === 'string') : [],
      lastGroup: typeof value.lastGroup === 'string' ? value.lastGroup : null,
      findWithoutAsking: value.findWithoutAsking === true,
      panelDown: value.panelDown === true,
      maskOverlay: value.maskOverlay === 'green' || value.maskOverlay === 'blue' || value.maskOverlay === 'bw' ? value.maskOverlay : 'red',
    };
  } catch {
    return DEFAULTS;
  }
}

/** Reads them from the phone once; later calls get the same answer. */
export function loadEditorPrefs(): Promise<EditorPrefs> {
  if (loaded) return Promise.resolve(prefs);
  loading ??= AsyncStorage.getItem(KEY)
    .then(read, () => DEFAULTS)
    .then((value) => {
      // A change made before the read finished wins over what was on disk.
      if (!loaded) prefs = { ...value, ...changedEarly };
      loaded = true;
      for (const listener of listeners) listener();
      return prefs;
    });
  return loading;
}

let changedEarly: Partial<EditorPrefs> = {};

export function setEditorPrefs(change: Partial<EditorPrefs>): void {
  prefs = { ...prefs, ...change };
  if (!loaded) changedEarly = { ...changedEarly, ...change };
  for (const listener of listeners) listener();
  void AsyncStorage.setItem(KEY, JSON.stringify(prefs)).catch(() => {});
}

/** The prefs, and whether they have been read from the phone yet. */
export function useEditorPrefs(): EditorPrefs & { loaded: boolean } {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      void loadEditorPrefs();
      return () => listeners.delete(listener);
    },
    () => snapshot(),
  );
  return value;
}

let last: (EditorPrefs & { loaded: boolean }) | null = null;
function snapshot(): EditorPrefs & { loaded: boolean } {
  if (!last || last.introSeen !== prefs.introSeen || last.hiddenGroups !== prefs.hiddenGroups || last.lastGroup !== prefs.lastGroup || last.findWithoutAsking !== prefs.findWithoutAsking || last.panelDown !== prefs.panelDown || last.maskOverlay !== prefs.maskOverlay || last.loaded !== loaded) {
    last = { ...prefs, loaded };
  }
  return last;
}
