'use client';

import { useCallback, useMemo, useState } from 'react';
import { describeChange, sameRecipe, type Recipe } from '@/lib/photo-edit/recipe';

export interface HistoryStep {
  id: number;
  label: string;
  recipe: Recipe;
}

interface HistoryState {
  steps: HistoryStep[];
  /** The step on screen; later ones are redo. */
  at: number;
}

let nextId = 1;

/**
 * Every change to one photo, as a list to step back through.
 *
 * A slider drag is one step, not one per pixel of movement: the editor keeps
 * the dragged value as a draft and commits it when the drag ends. Committing
 * after an undo drops the steps that were undone, as everywhere else.
 */
export function useEditHistory(opened: Recipe) {
  const [state, setState] = useState<HistoryState>(() => ({
    steps: [{ id: nextId++, label: 'Opened', recipe: opened }],
    at: 0,
  }));

  const recipe = state.steps[state.at].recipe;

  const commit = useCallback((recipe: Recipe, label?: string) => {
    setState((prev) => {
      const now = prev.steps[prev.at].recipe;
      if (sameRecipe(now, recipe)) return prev;
      const step = { id: nextId++, label: label ?? describeChange(now, recipe), recipe };
      return { steps: [...prev.steps.slice(0, prev.at + 1), step], at: prev.at + 1 };
    });
  }, []);

  const undo = useCallback(() => setState((prev) => ({ ...prev, at: Math.max(0, prev.at - 1) })), []);
  const redo = useCallback(
    () => setState((prev) => ({ ...prev, at: Math.min(prev.steps.length - 1, prev.at + 1) })),
    [],
  );
  const goTo = useCallback(
    (id: number) =>
      setState((prev) => {
        const index = prev.steps.findIndex((step) => step.id === id);
        return index < 0 ? prev : { ...prev, at: index };
      }),
    [],
  );

  return useMemo(
    () => ({
      steps: state.steps,
      at: state.at,
      recipe,
      canUndo: state.at > 0,
      canRedo: state.at < state.steps.length - 1,
      commit,
      undo,
      redo,
      goTo,
    }),
    [state, recipe, commit, undo, redo, goTo],
  );
}

export type EditHistory = ReturnType<typeof useEditHistory>;
