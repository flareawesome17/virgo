/**
 * Copy edits, Paste edits: one photo's look carried to another, as the
 * computer's editor does it. What is copied is every part of the edit that
 * was changed except the crop and Remove's spots, which belong to the photo
 * they were made on.
 *
 * Kept for as long as the app is open, in memory only.
 */
import { useSyncExternalStore } from 'react';
import { changedGroups, pasteGroups, type GroupKey } from './presets';
import type { Recipe } from './recipe';

export interface EditClip {
  /** The file name it came from, for "Paste edits from …". */
  from: string;
  key: string;
  recipe: Recipe;
  groups: GroupKey[];
}

let clip: EditClip | null = null;
const listeners = new Set<() => void>();

/** The parts of a recipe Copy takes. */
export function copiedGroups(recipe: Recipe): GroupKey[] {
  return changedGroups(recipe).filter((key) => key !== 'crop' && key !== 'spots');
}

/** Copies `recipe`: the parts Copy takes, or only `groups` when chosen (board 257). */
export function copyEdits(from: string, key: string, recipe: Recipe, groups?: GroupKey[]): void {
  clip = { from, key, recipe, groups: groups ?? copiedGroups(recipe) };
  for (const listener of listeners) listener();
}

/** `target` with the copied edit pasted over it. */
export function pasted(target: Recipe, from: EditClip): Recipe {
  return pasteGroups(target, from.recipe, from.groups);
}

export function useEditClip(): EditClip | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => clip,
  );
}
