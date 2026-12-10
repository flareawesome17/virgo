/**
 * The editor's store for the Library's photos (L2a): files on this computer,
 * edited with no internet. Edits, versions and lens choices go to the
 * Library's catalog through the app's own server, and the edit into the
 * photo's .xmp sidecar for Lightroom; the RAW is read straight from its drive
 * and never written to.
 *
 * Presets are the person's Virgo presets. Online, they come from Virgo and a
 * copy is kept in the catalog; offline, that copy is used. A preset made or
 * imported offline is kept here and goes to Virgo the next time the presets
 * load online. Renaming or deleting one Virgo already has needs Virgo.
 *
 * A photo is known to the editor as `local:<id>`, its catalog id, which can
 * never be mistaken for an album photo's key.
 */
import { ApiError, type StoredFile } from '@/api';
import { getAccessToken, getRefreshToken } from '@/api/tokens';
import { photoEditsApi, type LensChoice, type PasteResult, type PhotoEdit, type PhotoEditVersion } from '@/api/endpoints/photoEdits';
import { photoPresetsApi, type NewPhotoPreset, type PhotoPreset } from '@/api/endpoints/photoPresets';
import type { EditStore, OpenedEdit, PresetsBackend } from '@/components/editor/edit-store';
import type { LibraryPhoto, LocalEdit, LocalVersion } from '@/lib/library/types';
import { libraryRawType } from '@/lib/photo-edit/raw';
import { editsChanged } from './edited-previews';
import { drawEditedThumbs } from './edited-thumbs';
import { libraryApi, previewUrl, thumbUrl } from './library-api';

const PREFIX = 'local:';

export const localKey = (id: number) => `${PREFIX}${id}`;

export function localId(key: string): number {
  const id = Number(key.startsWith(PREFIX) ? key.slice(PREFIX.length) : NaN);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('That isn’t a photo in the Library.');
  return id;
}

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

function toEdit(edit: LocalEdit): PhotoEdit {
  return { key: localKey(edit.id), recipe: edit.recipe, updatedAt: iso(edit.updatedAt) };
}

function toVersion(v: LocalVersion): PhotoEditVersion {
  return {
    id: String(v.id),
    key: localKey(v.photo),
    name: v.name,
    recipe: v.recipe,
    createdAt: new Date(v.createdAt).toISOString(),
    updatedAt: new Date(v.updatedAt).toISOString(),
  };
}

/** A Library photo as the editor takes a photo: its file is the original. */
export function localFile(p: LibraryPhoto): StoredFile {
  const jpeg = /\.jpe?g$/i.test(p.name);
  const file = {
    key: localKey(p.id),
    sizeBytes: p.size,
    contentType: jpeg ? 'image/jpeg' : libraryRawType(p.name),
    albumId: null,
    createdAt: p.taken ?? new Date(p.v).toISOString(),
    url: `/desktop-library/original/${p.id}?v=${p.v}`,
    thumbnailUrl: p.thumb ? thumbUrl(p) : p.pw ? previewUrl(p) : null,
    posterUrl: null,
    proxyUrl: null,
    displaySources: [],
    hlsUrl: null,
    blurDataUrl: null,
    downloadUrl: null,
    originalName: p.name,
    width: p.width,
    height: p.height,
    durationMs: null,
    mediaTitle: null,
    mediaArtist: null,
    processingStatus: 'not_required',
    takenAt: p.taken,
  };
  // The rest of StoredFile (sharing, comments, capabilities) means nothing for a file on this computer.
  return file as unknown as StoredFile;
}

/** Signed in on this computer: Virgo may be asked, if it can be reached. */
function signedIn(): boolean {
  return !!(getAccessToken() || getRefreshToken());
}

/** No answer worth acting on: offline, a timeout, Virgo down. */
function unreachable(err: unknown): boolean {
  return !(err instanceof ApiError) || err.status === 0 || err.status === 429 || err.status >= 500;
}

function needsVirgo(err: unknown, what: string): Error {
  if (unreachable(err)) return new Error(`${what} needs the internet. Presets made while offline can be changed now.`);
  return err instanceof Error ? err : new Error(String(err));
}

async function keptPresets(): Promise<PhotoPreset[]> {
  return (await libraryApi.kept<PhotoPreset[]>('presets'))?.value ?? [];
}

async function madeOffline(): Promise<PhotoPreset[]> {
  return (await libraryApi.kept<PhotoPreset[]>('presets-made-offline'))?.value ?? [];
}

function offlinePreset(preset: NewPhotoPreset): PhotoPreset {
  const now = new Date().toISOString();
  return {
    id: `offline-${crypto.randomUUID()}`,
    name: preset.name,
    group: preset.group,
    settings: preset.settings,
    source: preset.source ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

const isOffline = (id: string) => id.startsWith('offline-');

const presets: PresetsBackend = {
  keptText: 'Kept on this computer, and saved to your account when Virgo can be reached.',

  async list() {
    let waiting = await madeOffline();
    if (signedIn()) {
      try {
        let rows = await photoPresetsApi.list();
        if (waiting.length) {
          const sent = await photoPresetsApi.import(
            waiting.map(({ name, group, settings, source }) => ({ name, group, settings, ...(source ? { source } : {}) })),
          );
          rows = [...rows, ...sent];
          await libraryApi.keep('presets-made-offline', []);
          waiting = [];
        }
        await libraryApi.keep('presets', rows);
        return rows;
      } catch {
        // Offline, or Virgo said no: the copy kept here, as it was last time.
      }
    }
    return [...(await keptPresets()), ...waiting];
  },

  async create(preset) {
    if (signedIn()) {
      try {
        const made = await photoPresetsApi.create(preset);
        await libraryApi.keep('presets', [...(await keptPresets()), made]);
        return made;
      } catch (err) {
        if (!unreachable(err)) throw err;
      }
    }
    const made = offlinePreset(preset);
    await libraryApi.keep('presets-made-offline', [...(await madeOffline()), made]);
    return made;
  },

  async import(list) {
    if (signedIn()) {
      try {
        const made = await photoPresetsApi.import(list);
        await libraryApi.keep('presets', [...(await keptPresets()), ...made]);
        return made;
      } catch (err) {
        if (!unreachable(err)) throw err;
      }
    }
    const made = list.map(offlinePreset);
    await libraryApi.keep('presets-made-offline', [...(await madeOffline()), ...made]);
    return made;
  },

  async rename(id, name) {
    if (isOffline(id)) {
      const waiting = await madeOffline();
      const found = waiting.find((p) => p.id === id);
      if (!found) throw new Error('That preset is gone.');
      const changed = { ...found, name, updatedAt: new Date().toISOString() };
      await libraryApi.keep('presets-made-offline', waiting.map((p) => (p.id === id ? changed : p)));
      return changed;
    }
    let changed: PhotoPreset;
    try {
      changed = await photoPresetsApi.update(id, { name });
    } catch (err) {
      throw needsVirgo(err, 'Renaming a Virgo preset');
    }
    await libraryApi.keep('presets', (await keptPresets()).map((p) => (p.id === id ? changed : p)));
    return changed;
  },

  async remove(ids) {
    const local = ids.filter(isOffline);
    const theirs = ids.filter((id) => !isOffline(id));
    if (theirs.length) {
      try {
        if (theirs.length === 1) await photoPresetsApi.remove(theirs[0]);
        else await photoPresetsApi.removeMany(theirs);
      } catch (err) {
        throw needsVirgo(err, 'Deleting a Virgo preset');
      }
      const gone = new Set(theirs);
      await libraryApi.keep('presets', (await keptPresets()).filter((p) => !gone.has(p.id)));
    }
    if (local.length) {
      const gone = new Set(local);
      await libraryApi.keep('presets-made-offline', (await madeOffline()).filter((p) => !gone.has(p.id)));
    }
  },
};

export const localEditStore: EditStore = {
  id: 'local',

  async get(key): Promise<OpenedEdit> {
    const found = await libraryApi.edit(localId(key));
    return { ...toEdit(found), fromSidecar: found.from === 'sidecar', sidecar: found.sidecar ?? null };
  },

  async save(key, recipe) {
    const { saved } = await libraryApi.saveEdits([{ id: localId(key), recipe }]);
    if (!saved[0]) throw new Error('This photo isn’t in the Library any more.');
    drawEditedThumbs(saved);
    editsChanged(saved.map((edit) => edit.id));
    return toEdit(saved[0]);
  },

  async reset(key) {
    await libraryApi.saveEdits([{ id: localId(key), recipe: null }]);
    editsChanged([localId(key)]);
  },

  async lookup(keys) {
    return (await libraryApi.lookupEdits(keys.map(localId))).map(toEdit);
  },

  async saveMany(items): Promise<PasteResult> {
    const { saved } = await libraryApi.saveEdits(items.map((item) => ({ id: localId(item.key), recipe: item.recipe })));
    drawEditedThumbs(saved);
    editsChanged(saved.map((edit) => edit.id));
    const done = new Set(saved.map((edit) => edit.id));
    return {
      saved: saved.map(toEdit),
      refused: items
        .filter((item) => !done.has(localId(item.key)))
        .map((item) => ({ key: item.key, message: 'This photo isn’t in the Library any more.' })),
    };
  },

  versions: async (key) => (await libraryApi.versions(localId(key))).map(toVersion),
  addVersion: async (key, name, recipe) => toVersion(await libraryApi.addVersion(localId(key), name, recipe)),
  updateVersion: async (id, changes) => toVersion(await libraryApi.updateVersion(Number(id), changes)),
  deleteVersion: (id) => libraryApi.deleteVersion(Number(id)),

  /**
   * This computer's choices first; online, the ones made on Virgo fill in the
   * cameras not chosen here, so a lens chosen in an album is found too.
   */
  async lensChoices(): Promise<LensChoice[]> {
    const mine = (await libraryApi.lensChoices()).choices;
    if (!signedIn()) return mine;
    const theirs = await photoEditsApi.lensChoices().catch(() => [] as LensChoice[]);
    const known = new Set(mine.map((c) => c.camera));
    return [...mine, ...theirs.filter((c) => !known.has(c.camera))];
  },

  async saveLensChoice(camera, lens, focal) {
    const { choice } = await libraryApi.saveLensChoice(camera, lens, focal);
    // Virgo too, when it can be reached, for that camera's album photos.
    if (signedIn()) void photoEditsApi.saveLensChoice(camera, lens, focal).catch(() => {});
    return choice;
  },

  sharesMattes: false,

  loadOriginal: (file: StoredFile, signal?: AbortSignal) => libraryApi.original(localId(file.key), signal),
  // Read from the drive by the server itself, not sent back to it.
  rawSource: (file: StoredFile) => ({ libraryId: localId(file.key) }),
  directRawSource: (file: StoredFile) => ({ libraryId: localId(file.key) }),
  loadsAhead: true,

  presets,

  keptText: (opened) =>
    opened?.sidecar
      ? `Edits saved on this computer and in ${opened.sidecar} · the original is never changed`
      : 'Edits saved on this computer · the original is never changed',
};
