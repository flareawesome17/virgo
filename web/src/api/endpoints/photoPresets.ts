import { api } from '../client';

/**
 * A saved look: one the person made in the editor, or one they imported from
 * Lightroom. Kept on the account, so it shows in every app.
 *
 * `settings` is shaped by the editor (versioned by its own `v`); read it
 * through the editor's preset reader. `source` says where an imported one
 * came from and what of it could not be carried over; null for one made here.
 */
export interface PhotoPreset {
  id: string;
  name: string;
  group: string;
  settings: Record<string, unknown>;
  source: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewPhotoPreset {
  name: string;
  group: string;
  settings: Record<string, unknown>;
  source?: Record<string, unknown>;
}

export const photoPresetsApi = {
  list(): Promise<PhotoPreset[]> {
    return api.get<PhotoPreset[]>('/photo-presets');
  },

  create(preset: NewPhotoPreset): Promise<PhotoPreset> {
    return api.post<PhotoPreset>('/photo-presets', { body: preset });
  },

  /** A pack at once, all or none; up to 500. */
  import(presets: NewPhotoPreset[]): Promise<PhotoPreset[]> {
    return api.post<PhotoPreset[]>('/photo-presets/import', { body: { presets } });
  },

  update(id: string, changes: Partial<Pick<PhotoPreset, 'name' | 'group' | 'settings'>>): Promise<PhotoPreset> {
    return api.patch<PhotoPreset>(`/photo-presets/${encodeURIComponent(id)}`, { body: changes });
  },

  remove(id: string): Promise<void> {
    return api.delete<void>(`/photo-presets/${encodeURIComponent(id)}`);
  },

  /** Several at once, as deleting a group does. */
  removeMany(ids: string[]): Promise<{ deleted: number }> {
    return api.post<{ deleted: number }>('/photo-presets/delete', { body: { ids } });
  },
};
