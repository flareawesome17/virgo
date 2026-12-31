/**
 * What Upright did to a photo, so the editor can show which one is on and
 * take back only that (board 386).
 *
 * Upright leaves nothing behind but slider values: the recipe goes to the
 * computer and to Lightroom, whose own Upright setting would straighten the
 * photo a second time. So the phone keeps a note beside it: where each slider
 * was put, and where it had been. Which one is on is read from the values, so
 * undo and redo need nothing of their own.
 */
import type { Recipe } from './recipe';
import type { UprightMode, UprightResult } from './upright';

const SLIDERS = ['PerspectiveRotate', 'PerspectiveVertical', 'PerspectiveHorizontal', 'PerspectiveScale'] as const;
type Slider = (typeof SLIDERS)[number];
/** A slider at its start is left out. */
type Values = Partial<Record<Slider, Recipe['crs'][string]>>;

export interface UprightDone {
  mode: UprightMode;
  set: Values;
  was: Values;
  /** Upright levels the photo itself: Straighten goes to 0 and the crop is fitted again. */
  crop: Recipe['crop'];
  angleWas: number;
  cropWas: Recipe['crop'];
}

/** Notes kept for one photo: enough for undo to step back through a few tries. */
const KEEP = 6;

const sameCrop = (a: Recipe['crop'], b: Recipe['crop']) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Whether a slider Upright moved is still where it put it. */
const holds = (done: UprightDone, recipe: Recipe, name: Slider) =>
  done.set[name] !== undefined && recipe.crs[name] === done.set[name];

/** The Upright that is on: the newest whose sliders all stand, or else one with any left. */
export function uprightOn(notes: readonly UprightDone[], recipe: Recipe): UprightDone | null {
  const newest = [...notes].reverse();
  return (
    newest.find((done) => SLIDERS.some((name) => holds(done, recipe, name)) && SLIDERS.every((name) => recipe.crs[name] === done.set[name])) ??
    newest.find((done) => SLIDERS.some((name) => holds(done, recipe, name))) ??
    null
  );
}

/** Whether Straighten and the crop are still as Upright left them. */
const framed = (done: UprightDone, recipe: Recipe) =>
  recipe.angle === 0 && sameCrop(recipe.crop, done.crop) && recipe.crs.PerspectiveRotate === done.set.PerspectiveRotate;

/** The photo with what was found on it, and the notes with this one added. */
export function withUpright(
  recipe: Recipe,
  notes: readonly UprightDone[],
  mode: UprightMode,
  found: UprightResult,
  /** The crop, fitted again with Straighten at 0. */
  crop: Recipe['crop'],
): { recipe: Recipe; notes: UprightDone[] } {
  // One Upright after another goes back to before the first, not to the first.
  const before = uprightOn(notes, recipe);
  const values: Record<Slider, number> = {
    PerspectiveRotate: found.rotate,
    PerspectiveVertical: found.vertical,
    PerspectiveHorizontal: found.horizontal,
    PerspectiveScale: found.scale,
  };
  const crs = { ...recipe.crs };
  const set: Values = {};
  const was: Values = {};
  for (const name of SLIDERS) {
    const now = recipe.crs[name];
    const back = before && now === before.set[name] ? before.was[name] : now;
    if (back !== undefined) was[name] = back;
    const value = Math.round(values[name] * 10) / 10;
    if (Math.abs(values[name]) < 0.05 || (name === 'PerspectiveScale' && value === 100)) delete crs[name];
    else {
      crs[name] = value;
      set[name] = value;
    }
  }
  const kept = before && framed(before, recipe) ? before : null;
  const done: UprightDone = {
    mode,
    set,
    was,
    crop,
    angleWas: kept ? kept.angleWas : recipe.angle,
    cropWas: kept ? kept.cropWas : recipe.crop,
  };
  return { recipe: { ...recipe, crs, angle: 0, crop }, notes: [...notes, done].slice(-KEEP) };
}

/** Upright off: every slider it moved goes back, and those moved by hand since stay. */
export function withoutUpright(recipe: Recipe, done: UprightDone): Recipe {
  const crs = { ...recipe.crs };
  for (const name of SLIDERS) {
    if (recipe.crs[name] !== done.set[name]) continue;
    const back = done.was[name];
    if (back === undefined) delete crs[name];
    else crs[name] = back;
  }
  return framed(done, recipe)
    ? { ...recipe, crs, angle: done.angleWas, crop: { ...done.cropWas } }
    : { ...recipe, crs };
}
