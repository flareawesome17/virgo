/**
 * The photo the viewer is opening in the editor. The route carries only its
 * key; the file itself (its copies' addresses, its size, what the person may
 * do with it) is handed across here rather than fetched again, since the
 * viewer already has it and the album's file list is paged.
 */
import type { StoredFile } from '@/src/api';

export interface EditorPhoto {
  file: StoredFile;
  albumId: string;
  albumName: string | null;
}

/** The query key of one photo's edit, as the computer's editor names it. */
export const photoEditKey = (key: string) => ['photo-edit', key] as const;

/** Which of an album's photos have an edit: the viewer's Edited label. */
export const editedLookupKey = (keys: readonly string[]) => ['photo-edits-lookup', ...keys] as const;

const open = new Map<string, EditorPhoto>();

export function handToEditor(photo: EditorPhoto): void {
  open.set(photo.file.key, photo);
}

export function photoForEditor(key: string): EditorPhoto | null {
  return open.get(key) ?? null;
}

/** Whether the phone's editor can open a file: images it can decode, not RAW. */
export function phoneCanEdit(file: Pick<StoredFile, 'contentType' | 'originalName' | 'capabilities' | 'displaySources'>): boolean {
  if (!file.capabilities.manage || file.displaySources.length === 0) return false;
  const type = file.contentType ?? '';
  if (!type.startsWith('image/')) return false;
  // RAW files open on the computer, which develops them (Phase 5b).
  if (/^image\/x-/.test(type) || /\.(dng|cr2|cr3|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|x3f|3fr|iiq|erf|kdc|dcr|mos|mef|mrw|rwl)$/i.test(file.originalName)) {
    return false;
  }
  return true;
}
