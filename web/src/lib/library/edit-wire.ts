/**
 * Reading the editor's requests to the app's local server (L2a): recipes are
 * kept as the editor sent them, as Virgo's server keeps them, and only their
 * shape and size are checked here.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { edit, photoFile, type StoredEdit, type StoredVersion } from './catalog';
import { MAX_RECIPE_BYTES } from '../photo-edit/recipe';
import { recipeFromSidecar } from './xmp-develop';
import { sidecarNames } from './xmp';
import type { LocalEdit, LocalVersion } from './types';

export const MAX_VERSIONS = 50;
export const MAX_VERSION_NAME = 80;

/** A recipe as text to store; null for "no edit"; undefined when it is not one. */
export function recipeText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const text = JSON.stringify(value);
  return text.length <= MAX_RECIPE_BYTES ? text : undefined;
}

export function toLocalEdit(stored: StoredEdit): LocalEdit {
  return {
    id: stored.id,
    recipe: stored.recipe == null ? null : (JSON.parse(stored.recipe) as Record<string, unknown>),
    updatedAt: stored.updatedAt,
    from: 'catalog',
  };
}

export function toLocalVersion(v: StoredVersion): LocalVersion {
  return {
    id: v.id,
    photo: v.photoId,
    name: v.name,
    recipe: JSON.parse(v.recipe) as Record<string, unknown>,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

/**
 * The photo's edit: the catalog's; or, never edited here, what its sidecar
 * says Lightroom (or another app) did, so it opens looking as it did there.
 * Null when it has neither, or the photo is not in the catalog.
 */
export async function openEdit(id: number): Promise<LocalEdit | null> {
  const file = photoFile(id);
  if (!file) return null;
  const sidecar = file.writeXmp ? (file.sidecar ?? sidecarNames(file.name)[0]) : null;
  const stored = edit(id);
  if (stored.recipe != null) return { ...toLocalEdit(stored), sidecar };
  if (file.sidecar) {
    const path = join(dirname(file.path), file.sidecar);
    const text = existsSync(path) ? await readFile(path, 'utf8').catch(() => null) : null;
    const recipe = text ? recipeFromSidecar(text, file.upright) : null;
    if (recipe) return { id, recipe: recipe as unknown as Record<string, unknown>, updatedAt: null, from: 'sidecar', sidecar };
  }
  return { id, recipe: null, updatedAt: null, from: 'catalog', sidecar };
}

/** Whole positive numbers from a JSON list, at most `max`, or null. */
export function idsFrom(value: unknown, max: number): number[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const ids = value.filter((id): id is number => Number.isSafeInteger(id) && id > 0);
  return ids.length === value.length ? ids : null;
}
