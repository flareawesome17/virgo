'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeChange, sameRecipe, type Recipe } from '@/lib/photo-edit/recipe';

export interface HistoryStep {
  id: number;
  label: string;
  recipe: Recipe;
}

export interface HistoryState {
  steps: HistoryStep[];
  /** The step on screen; later ones are redo. */
  at: number;
}

/**
 * Every photo's history while the editor is open, so moving to the next
 * photo and back keeps its steps, and a paste onto photos that are not open
 * is one step on each that Undo takes back.
 */
export type HistoryStore = Map<string, HistoryState>;

let nextId = 1;

export function freshHistory(opened: Recipe): HistoryState {
  return { steps: [{ id: nextId++, label: 'Opened', recipe: opened }], at: 0 };
}

/** `state` with one more step, dropping anything that was undone. */
export function withStep(state: HistoryState, recipe: Recipe, label?: string): HistoryState {
  const now = state.steps[state.at].recipe;
  if (sameRecipe(now, recipe)) return state;
  const step = { id: nextId++, label: label ?? describeChange(now, recipe), recipe };
  return { steps: [...state.steps.slice(0, state.at + 1), step], at: state.at + 1 };
}

/**
 * Records a change made to a photo that is not open: its kept history gets
 * a step, or a new history starts from what the photo was.
 */
export function recordElsewhere(store: HistoryStore, key: string, was: Recipe, now: Recipe, label: string): void {
  const kept = store.get(key);
  const base = kept && sameRecipe(kept.steps[kept.at].recipe, was) ? kept : freshHistory(was);
  store.set(key, withStep(base, now, label));
}

/**
 * Every change to one photo, as a list to step back through.
 *
 * A slider drag is one step, not one per pixel of movement: the editor keeps
 * the dragged value as a draft and commits it when the drag ends. Committing
 * after an undo drops the steps that were undone, as everywhere else.
 *
 * With a store, the photo picks up the history it had earlier in this
 * session, as long as that history still ends where the saved edit is.
 */
export function useEditHistory(opened: Recipe, store?: HistoryStore, key?: string) {
  const [state, setState] = useState<HistoryState>(() => {
    const kept = store && key ? store.get(key) : undefined;
    return kept && sameRecipe(kept.steps[kept.at].recipe, opened) ? kept : freshHistory(opened);
  });

  useEffect(() => {
    if (store && key) store.set(key, state);
  }, [state, store, key]);

  const recipe = state.steps[state.at].recipe;

  const commit = useCallback((recipe: Recipe, label?: string) => {
    setState((prev) => withStep(prev, recipe, label));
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
