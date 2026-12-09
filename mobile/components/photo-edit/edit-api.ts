import type { Recipe } from '@/src/lib/photo-edit/recipe';

/** Camera Raw settings to change; undefined puts one back where it starts. */
export type CrsPatch = Record<string, number | undefined>;

/**
 * What a panel can do to the photo. A drag drafts and commits once at the
 * end, so it is one step to undo; a tap commits at once.
 */
export interface EditApi {
  /** What is on screen: the draft while something is dragged. */
  recipe: Recipe;
  patch: (change: Partial<Recipe>) => void;
  patchCrs: (change: CrsPatch) => void;
  commit: (label?: string) => void;
  change: (next: Recipe, label?: string) => void;
}
