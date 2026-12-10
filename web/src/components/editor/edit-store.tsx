'use client';

/**
 * Where the editor keeps what it makes: a photo's edit, its versions, the
 * lens chosen for a camera, the person's presets, and where it reads the
 * original from.
 *
 * Album photos keep all of it on Virgo's server (`albumStore`), as they always
 * have. The desktop Library's photos are files on this computer and keep it
 * in the Library's catalog and the photo's .xmp sidecar instead, with no
 * internet (components/library/local-edit-store.ts). The editor itself is the
 * same either way; it asks whichever store it was opened with.
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { StoredFile } from '@/api';
import {
  photoEditsApi,
  type LensChoice,
  type PasteResult,
  type PhotoEdit,
  type PhotoEditVersion,
} from '@/api/endpoints/photoEdits';
import { photoPresetsApi, type NewPhotoPreset, type PhotoPreset } from '@/api/endpoints/photoPresets';
import { loadOriginal, type RawSource } from '@/lib/photo-edit/source';

type Json = Record<string, unknown>;

export interface PresetsBackend {
  list(): Promise<PhotoPreset[]>;
  create(preset: NewPhotoPreset): Promise<PhotoPreset>;
  import(presets: NewPhotoPreset[]): Promise<PhotoPreset[]>;
  rename(id: string, name: string): Promise<PhotoPreset>;
  remove(ids: string[]): Promise<void>;
  /** Where a new preset is kept, for the dialogs that make them: one sentence. */
  keptText: string;
}

/** A photo's edit as a store gives it, with where it came from when that matters. */
export interface OpenedEdit extends PhotoEdit {
  /** Read from the photo's sidecar (Lightroom's edit), not yet kept by Virgo. */
  fromSidecar?: boolean;
  /** The sidecar the edit is also written into, for the footer to name. */
  sidecar?: string | null;
}

export interface EditStore {
  /** Keeps the two stores' cached answers apart. */
  id: 'album' | 'local';
  get(key: string): Promise<OpenedEdit>;
  save(key: string, recipe: Json): Promise<PhotoEdit>;
  reset(key: string): Promise<void>;
  lookup(keys: string[]): Promise<PhotoEdit[]>;
  saveMany(items: { key: string; recipe: Json | null }[]): Promise<PasteResult>;
  versions(key: string): Promise<PhotoEditVersion[]>;
  addVersion(key: string, name: string, recipe: Json): Promise<PhotoEditVersion>;
  updateVersion(id: string, changes: { name?: string; recipe?: Json }): Promise<PhotoEditVersion>;
  deleteVersion(id: string): Promise<void>;
  lensChoices(): Promise<LensChoice[]>;
  saveLensChoice(camera: string, lens: string | null, focal: number | null): Promise<LensChoice | null>;
  /** The phone draws Subject and Sky masks from what a computer found: only album photos reach a phone. */
  sharesMattes: boolean;
  loadOriginal(file: StoredFile, signal?: AbortSignal): Promise<Blob>;
  /** Where the desktop app's RAW decoder reads this RAW from (`original` is what loadOriginal gave). */
  rawSource(file: StoredFile, original: Blob): RawSource;
  /**
   * Where the decoder reads this RAW from without it being loaded into the
   * page first, for photos the desktop app has on this computer. Without it,
   * a RAW is loaded (loadOriginal) and handed to rawSource.
   */
  directRawSource?(file: StoredFile): RawSource;
  /** Whether the editor may load the photos either side ahead of time: cheap only when they are on this computer. */
  loadsAhead?: boolean;
  presets: PresetsBackend;
  /** What the footer says while the edit is kept. */
  keptText(opened: OpenedEdit | undefined): string;
}

export const albumStore: EditStore = {
  id: 'album',
  get: (key) => photoEditsApi.get(key),
  save: (key, recipe) => photoEditsApi.save(key, recipe),
  reset: (key) => photoEditsApi.reset(key),
  lookup: (keys) => photoEditsApi.lookup(keys),
  saveMany: (items) => photoEditsApi.saveMany(items),
  versions: (key) => photoEditsApi.versions(key),
  addVersion: (key, name, recipe) => photoEditsApi.addVersion(key, name, recipe),
  updateVersion: (id, changes) => photoEditsApi.updateVersion(id, changes),
  deleteVersion: (id) => photoEditsApi.deleteVersion(id),
  lensChoices: () => photoEditsApi.lensChoices(),
  saveLensChoice: (camera, lens, focal) => photoEditsApi.saveLensChoice(camera, lens, focal),
  sharesMattes: true,
  loadOriginal: (file, signal) => loadOriginal(file, signal),
  rawSource: (_file, original) => ({ blob: original }),
  presets: {
    list: () => photoPresetsApi.list(),
    create: (preset) => photoPresetsApi.create(preset),
    import: (presets) => photoPresetsApi.import(presets),
    keptText: 'Saved to your account, so it shows in all your Virgo apps.',
    rename: (id, name) => photoPresetsApi.update(id, { name }),
    remove: async (ids) => {
      if (ids.length === 1) await photoPresetsApi.remove(ids[0]);
      else await photoPresetsApi.removeMany(ids);
    },
  },
  keptText: () => 'Edits saved to Virgo · the photo changes only when you save over it',
};

const EditStoreContext = createContext<EditStore>(albumStore);

export function EditStoreProvider({ store, children }: { store: EditStore; children: ReactNode }) {
  return <EditStoreContext.Provider value={store}>{children}</EditStoreContext.Provider>;
}

export function useEditStore(): EditStore {
  return useContext(EditStoreContext);
}
