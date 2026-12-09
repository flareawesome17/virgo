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

export interface PasteResult {
  saved: PhotoEdit[];
  /** Photos left as they were, and why. */
  refused: { key: string; message: string }[];
}

export const photoEditsApi = {
  get(key: string): Promise<PhotoEdit> {
    return api.get<PhotoEdit>('/photo-edits', { query: { key } });
  },

  /** Replaces the whole recipe. Owners and album managers only. */
  save(key: string, recipe: Record<string, unknown>): Promise<PhotoEdit> {
    return api.post<PhotoEdit>('/photo-edits', { body: { key, recipe } });
  },

  /**
   * Many photos' edits at once (up to 500). Photos the caller cannot read,
   * and videos, are left out of the answer.
   */
  lookup(keys: string[]): Promise<PhotoEdit[]> {
    return api.post<PhotoEdit[]>('/photo-edits/lookup', { body: { keys } });
  },

  /** Saves each photo's recipe (null puts it back); up to 200 photos. */
  saveMany(items: { key: string; recipe: Record<string, unknown> | null }[]): Promise<PasteResult> {
    return api.post<PasteResult>('/photo-edits/many', { body: { items } });
  },

  /** Back to the original. */
  reset(key: string): Promise<void> {
    return api.delete<void>('/photo-edits', { query: { key } });
  },
};
