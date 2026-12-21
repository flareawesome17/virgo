/**
 * Small, pure pieces of the album screen's selection and section order
 * (Round 5, boards 292 and 294). Kept apart from the screen so they can be
 * tested without React.
 */

/**
 * What the selection bar says while Select all is still fetching the rest of
 * the list: everything already ticked, plus every file not loaded yet. Those
 * are counted as chosen from the moment Select all is tapped, so the number
 * is the whole album (or section) at once, not the slice that had loaded.
 */
export function selectAllCount(input: { selected: number; loaded: number; total: number; complete: boolean }): number {
  if (input.complete) return input.selected;
  return input.selected + Math.max(input.total - input.loaded, 0);
}

/** How many files Select all is still waiting on. */
export function stillToFetch(total: number, loaded: number): number {
  return Math.max(total - loaded, 0);
}

/** The share of the list fetched so far, 0 to 1, for the bar under the status line. */
export function fetchedShare(total: number, loaded: number): number {
  if (total <= 0) return 1;
  return Math.min(Math.max(loaded / total, 0), 1);
}

/**
 * Keys that are new since the last look, in the order given. Select all ticks
 * these as their pages arrive, and leaves alone anything already seen — so a
 * file unticked while the rest load stays unticked.
 */
export function newKeys(keys: readonly string[], seen: ReadonlySet<string>): string[] {
  return keys.filter((key) => !seen.has(key));
}

/** A list cut into runs of at most `size`, for an API that takes so many at a time. */
export function inBatches<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) throw new Error('size must be positive');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * The list with the item at `index` moved one place up (-1) or down (1).
 * Unchanged (the same array) when it is already at that end.
 */
export function moveOne<T>(items: readonly T[], index: number, step: -1 | 1): readonly T[] {
  const to = index + step;
  if (index < 0 || index >= items.length || to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** Whether two id lists are in the same order. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
