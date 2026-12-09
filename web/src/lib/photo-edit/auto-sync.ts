/**
 * Auto sync (L2b): while it is on, a change made to the photo in the editor
 * goes to every photo chosen in the Library as it is made, as in Lightroom.
 * Only what changed travels — move Exposure and only Exposure is set on the
 * others; their own crop, masks and other settings stay as they were.
 *
 * Not synced: the crop, its angle, turns and flips (each photo is framed on
 * its own), masks and Remove (drawn on this photo's picture).
 */
import type { CrsValue, Recipe } from './recipe';

const NOT_SYNCED = new Set<keyof Recipe>(['v', 'crop', 'aspect', 'angle', 'turns', 'flipH', 'flipV', 'masks', 'spots', 'crs']);

/** What changed between two versions of one photo's edit; undefined in `crs` takes a setting out. */
export interface SyncChange {
  fields: Partial<Recipe>;
  crs: Record<string, CrsValue | undefined>;
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** What `now` changed from `was`, or null when nothing that syncs did. */
export function recipeChange(was: Recipe, now: Recipe): SyncChange | null {
  const fields: Partial<Recipe> = {};
  let any = false;
  for (const key of Object.keys(now) as (keyof Recipe)[]) {
    if (NOT_SYNCED.has(key) || same(was[key], now[key])) continue;
    (fields as Record<string, unknown>)[key] = now[key];
    any = true;
  }
  const crs: Record<string, CrsValue | undefined> = {};
  for (const key of new Set([...Object.keys(was.crs), ...Object.keys(now.crs)])) {
    if (same(was.crs[key], now.crs[key])) continue;
    crs[key] = now.crs[key];
    any = true;
  }
  return any ? { fields, crs } : null;
}

/** Two changes made one after the other, as one. */
export function mergeChanges(first: SyncChange | null, then: SyncChange): SyncChange {
  if (!first) return then;
  return { fields: { ...first.fields, ...then.fields }, crs: { ...first.crs, ...then.crs } };
}

/** `recipe` with `change` made to it. */
export function applyChange(recipe: Recipe, change: SyncChange): Recipe {
  const crs = { ...recipe.crs };
  for (const [key, value] of Object.entries(change.crs)) {
    if (value === undefined) delete crs[key];
    else crs[key] = Array.isArray(value) ? [...value] : value;
  }
  return { ...recipe, ...change.fields, crs };
}
