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

/**
 * A named snapshot of a photo's edit ("Warm, soft"). Choosing one copies its
 * recipe into the photo's edit; the version itself changes only when asked.
 */
export interface PhotoEditVersion {
  id: string;
  key: string;
  name: string;
  recipe: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface PasteResult {
  saved: PhotoEdit[];
  /** Photos left as they were, and why. */
  refused: { key: string; message: string }[];
}

/**
 * The subject or sky a computer's model found on a photo: a greyscale PNG
 * (white where it is), at most 1024 px on its long edge. The computer saves
 * it when it finds one, so the phone, which has no model, can draw Subject,
 * Sky and Background masks.
 */
export interface PhotoMatte {
  key: string;
  model: string;
  width: number;
  height: number;
  /** Base64 of the PNG. */
  png: string;
  madeAt: string;
}

/**
 * The lens a person chose for a camera whose photos do not say which lens
 * took them, for lens corrections. Names as the editor's lens table writes
 * them: camera "maker|model" in lower case, lens "Maker|Model".
 */
export interface LensChoice {
  camera: string;
  lens: string;
  /** For a zoom, the focal length it was set to. */
  focal: number | null;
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

  /** A photo's saved versions, oldest first. */
  versions(key: string): Promise<PhotoEditVersion[]> {
    return api.get<PhotoEditVersion[]>('/photo-edits/versions', { query: { key } });
  },

  /** Keeps a recipe under a name; up to 50 a photo. Owners and album managers only. */
  addVersion(key: string, name: string, recipe: Record<string, unknown>): Promise<PhotoEditVersion> {
    return api.post<PhotoEditVersion>('/photo-edits/versions', { body: { key, name, recipe } });
  },

  /** Renames a version, or replaces its recipe. */
  updateVersion(id: string, changes: { name?: string; recipe?: Record<string, unknown> }): Promise<PhotoEditVersion> {
    return api.patch<PhotoEditVersion>(`/photo-edits/versions/${encodeURIComponent(id)}`, { body: changes });
  },

  deleteVersion(id: string): Promise<void> {
    return api.delete<void>(`/photo-edits/versions/${encodeURIComponent(id)}`);
  },

  /** What a computer found on the photo; null until one has. */
  async matte(key: string, model: string): Promise<PhotoMatte | null> {
    const answer = await api.get<{ matte: PhotoMatte | null }>('/photo-edits/matte', { query: { key, model } });
    return answer.matte;
  },

  /** Keeps what this computer's model found (base64 of a greyscale PNG). Owners and album managers only. */
  saveMatte(key: string, model: string, png: string): Promise<{ key: string; model: string; madeAt: string }> {
    return api.post<{ key: string; model: string; madeAt: string }>('/photo-edits/matte', { body: { key, model, png } });
  },

  /** Whether Virgo's server finds Subject, Sky, People and Object masks, and which. */
  finder(): Promise<{ available: boolean; models: string[] }> {
    return api.get<{ available: boolean; models: string[] }>('/photo-edits/finder');
  },

  /**
   * Finds the subject, sky, people (and each area of them) or the object in
   * `box` (left, top, right, bottom, 0–1) on Virgo's server, and keeps what
   * it finds as a computer's find is kept. A few seconds; owners and album
   * managers only. What was found before comes straight back.
   */
  async find(key: string, model: 'subject' | 'sky' | 'people' | 'object', box?: readonly number[], signal?: AbortSignal): Promise<PhotoMatte[]> {
    const answer = await api.post<{ mattes: PhotoMatte[] }>('/photo-edits/find', {
      body: { key, model, ...(box ? { box } : {}) },
      signal,
      timeoutMs: 120_000,
    });
    return answer.mattes;
  },

  /** Every camera this person chose a lens for. */
  async lensChoices(): Promise<LensChoice[]> {
    const answer = await api.get<{ choices: LensChoice[] }>('/photo-edits/lens-choices');
    return answer.choices;
  },

  /** Keeps the lens for a camera, or with `lens: null` forgets it. */
  async saveLensChoice(camera: string, lens: string | null, focal: number | null = null): Promise<LensChoice | null> {
    const answer = await api.post<{ choice: LensChoice | null }>('/photo-edits/lens-choices', { body: { camera, lens, focal } });
    return answer.choice;
  },

  /** Back to the original. */
  reset(key: string): Promise<void> {
    return api.delete<void>('/photo-edits', { query: { key } });
  },
};
