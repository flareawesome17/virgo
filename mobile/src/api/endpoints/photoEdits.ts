import { api } from '../client';

/**
 * A photo's edit: the recipe the editor draws it through, kept beside the
 * original rather than baked into it. Null recipe means never edited (or
 * reset).
 *
 * The recipe is stored as the editor wrote it. Read it through the editor's
 * own normaliser, which knows its versions; nothing here looks inside it.
 */
export interface PhotoEdit {
  key: string;
  recipe: Record<string, unknown> | null;
  updatedAt: string | null;
}

export const photoEditsApi = {
  get(key: string): Promise<PhotoEdit> {
    return api.get<PhotoEdit>('/photo-edits', { query: { key } });
  },

  /** Replaces the whole recipe. Owners and album managers only. */
  save(key: string, recipe: Record<string, unknown>): Promise<PhotoEdit> {
    return api.post<PhotoEdit>('/photo-edits', { body: { key, recipe } });
  },

  /** Back to the original. */
  reset(key: string): Promise<void> {
    return api.delete<void>('/photo-edits', { query: { key } });
  },
};
