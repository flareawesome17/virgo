/**
 * The Library page's calls to the app's local server (app/desktop-library).
 * Every JSON call carries X-Virgo-Library, which the server requires (see
 * lib/library/guard.ts). None of them go to Virgo: they work offline.
 */
import type {
  FolderInspection, KeptName, LibraryPhoto, LibraryRoot, LibrarySend, LibraryStatus, LocalEdit, LocalLensChoice, LocalVersion,
  AlbumRemoval, NewSend, PhotoChange, SendChange, SendItem, SendItemChange, SendItemState, VirgoAlbum, VirgoAlbumChange,
  Flag, PhoneEditNote, PhoneItem, PhoneItemState, PhoneShoot, PhoneShootChange, PhoneWhich,
} from '@/lib/library/types';

const HEADERS = { 'X-Virgo-Library': '1' };

export class LibraryError extends Error {}

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch(`/desktop-library/${path}`, {
    ...rest,
    headers: { ...HEADERS, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: 'no-store',
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new LibraryError(body?.message ?? 'The Library couldn’t do that. Try again.');
  }
  if (response.status === 204 || response.status === 202) return undefined as T;
  return response.json() as Promise<T>;
}

/** The photos, and the catalog revision they were read at (see `LibraryStatus.revision`). */
async function photos(): Promise<{ list: LibraryPhoto[]; revision: number }> {
  const response = await fetch('/desktop-library/photos', { headers: HEADERS, cache: 'no-store' });
  if (!response.ok) throw new LibraryError('The Library couldn’t read its photos. Try again.');
  return { list: (await response.json()) as LibraryPhoto[], revision: Number(response.headers.get('X-Library-Revision')) || 0 };
}

export const libraryApi = {
  roots: () => call<LibraryRoot[]>('roots'),
  photos,
  status: () => call<LibraryStatus>('status'),
  inspect: (path: string) => call<FolderInspection>('inspect', { method: 'POST', json: { path } }),
  add: (input: { path: string; exclude: string[]; writeXmp: boolean; copyTo: string | null }) =>
    call<{ id: number }>('roots', { method: 'POST', json: input }),
  remove: (id: number) => call<void>(`roots?id=${id}`, { method: 'DELETE' }),
  rescan: (root?: number) => call<void>('rescan', { method: 'POST', json: { root } }),
  change: (change: PhotoChange) => call<{ changed: number }>('photos', { method: 'PATCH', json: change }),
  saveThumb: (id: number, jpeg: Blob) => call<void>(`thumb/${id}`, { method: 'PUT', body: jpeg }),

  // Editing (L2a): the editor's edits, versions and lens choices, in the catalog.
  edit: (id: number) => call<LocalEdit>(`edits?id=${id}`),
  saveEdits: (items: { id: number; recipe: Record<string, unknown> | null }[]) =>
    call<{ saved: LocalEdit[] }>('edits', { method: 'POST', json: { items } }),
  lookupEdits: (ids: number[]) => call<LocalEdit[]>('edits/lookup', { method: 'POST', json: { ids } }),
  versions: (id: number) => call<LocalVersion[]>(`versions?id=${id}`),
  addVersion: (id: number, name: string, recipe: Record<string, unknown>) =>
    call<LocalVersion>('versions', { method: 'POST', json: { id, name, recipe } }),
  updateVersion: (id: number, changes: { name?: string; recipe?: Record<string, unknown> }) =>
    call<LocalVersion>(`versions/${id}`, { method: 'PATCH', json: changes }),
  deleteVersion: (id: number) => call<void>(`versions/${id}`, { method: 'DELETE' }),
  lensChoices: () => call<{ choices: LocalLensChoice[] }>('lens-choices'),
  saveLensChoice: (camera: string, lens: string | null, focal: number | null) =>
    call<{ choice: LocalLensChoice | null }>('lens-choices', { method: 'POST', json: { camera, lens, focal } }),
  kept: <T>(name: KeptName) => call<{ value: T; savedAt: number } | null>(`kept?name=${name}`),
  keep: (name: KeptName, value: unknown) => call<void>(`kept?name=${name}`, { method: 'PUT', json: value }),
  // Send to Virgo (L3): the queue, kept in the catalog.
  sends: () => call<LibrarySend[]>('sends'),
  createSend: (input: NewSend) => call<LibrarySend>('sends', { method: 'POST', json: input }),
  changeSend: (id: number, change: SendChange) => call<LibrarySend>(`sends?id=${id}`, { method: 'PATCH', json: change }),
  retrySend: (id: number) => call<LibrarySend>(`sends?id=${id}`, { method: 'PATCH', json: { retry: true } }),
  cancelSend: (id: number) => call<void>(`sends?id=${id}`, { method: 'DELETE' }),
  sendItems: (send: number, state: SendItemState, limit = 50, after = -1) =>
    call<SendItem[]>(`sends/items?send=${send}&state=${state}&limit=${limit}&after=${after}`),
  changeSendItem: (change: SendItemChange) => call<LibrarySend>('sends/items', { method: 'PATCH', json: change }),
  // The round trip (L4).
  virgoAlbums: (account: string) => call<VirgoAlbum[]>(`albums?account=${encodeURIComponent(account)}`),
  changeVirgoAlbum: (account: string, albumId: string, change: VirgoAlbumChange) =>
    call<VirgoAlbum>('albums', { method: 'PATCH', json: { account, albumId, ...change } }),
  setClientPicks: (account: string, albumId: string, keys: string[]) =>
    call<{ picked: number }>('albums', { method: 'POST', json: { action: 'picks', account, albumId, keys } }),
  queueUpdates: (account: string, albumId: string, photoIds?: number[]) =>
    call<{ queued: number }>('albums', { method: 'POST', json: { action: 'update', account, albumId, photoIds } }),
  stepAlbum: (account: string, albumId: string) =>
    call<{ queued: number; removals: AlbumRemoval[] }>('albums', { method: 'POST', json: { action: 'step', account, albumId } }),
  removedFromAlbum: (account: string, albumId: string, photoIds: number[]) =>
    call<{ removed: number }>('albums', { method: 'POST', json: { action: 'removed', account, albumId, photoIds } }),
  // From the computer (phone editor part 4): shoots also edited on the phone.
  phone: (account: string) =>
    call<{ computer: string; shoots: PhoneShoot[]; leftovers?: string[] }>(`phone?account=${encodeURIComponent(account)}`),
  phoneLeftoverGone: (account: string, shareId: string) =>
    call<{ gone: boolean }>('phone', { method: 'POST', json: { account, shareId, action: 'leftover-gone' } }),
  phoneCounts: (account: string, root: number) =>
    call<Record<PhoneWhich, number>>(`phone?account=${encodeURIComponent(account)}&root=${root}&what=counts`),
  phoneNotes: (account: string, root: number) =>
    call<PhoneEditNote[]>(`phone?account=${encodeURIComponent(account)}&root=${root}&what=notes`),
  phoneItems: (account: string, root: number, state: PhoneItemState, limit = 50, after = 0) =>
    call<PhoneItem[]>(`phone?account=${encodeURIComponent(account)}&root=${root}&what=items&state=${state}&limit=${limit}&after=${after}`),
  /** Copies on the phone whose subject, sky and people this computer hasn't found yet. */
  phoneToFind: (account: string, root: number, limit = 50, after = 0) =>
    call<PhoneItem[]>(`phone?account=${encodeURIComponent(account)}&root=${root}&what=find&limit=${limit}&after=${after}`),
  phoneDo: <T = void>(account: string, root: number, action: string, body: Record<string, unknown> = {}) =>
    call<T>('phone', { method: 'POST', json: { ...body, account, root, action } }),
  startPhone: (account: string, root: number, options: { which: PhoneWhich; follow: boolean; marksBack: boolean; findMattes: boolean }) =>
    call<PhoneShoot>('phone', { method: 'POST', json: { ...options, account, root, action: 'start' } }),
  changePhone: (account: string, root: number, change: PhoneShootChange) =>
    call<PhoneShoot>('phone', { method: 'POST', json: { ...change, account, root, action: 'change' } }),
  phoneMarks: (account: string, root: number, marks: { photoId: number; flag: Flag; rating: number }[]) =>
    call<{ changed: number }>('phone', { method: 'POST', json: { marks, account, root, action: 'marks' } }),
  /** The photo's own file, straight from the drive. */
  async original(id: number, signal?: AbortSignal): Promise<Blob> {
    const response = await fetch(`/desktop-library/original/${id}`, { headers: HEADERS, cache: 'no-store', signal });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new LibraryError(body?.message ?? 'This photo couldn’t be read from its drive.');
    }
    return response.blob();
  },
  /** Whether `dir` is a folder that's there, for Export; resolves to it as the system writes it. */
  exportFolder: (dir: string) => call<{ dir: string }>(`export?dir=${encodeURIComponent(dir)}`),
  /** Writes one exported JPEG into `dir`; resolves to the name it got (a taken name gets a number). */
  async exportPhoto(dir: string, name: string, jpeg: Blob, signal?: AbortSignal): Promise<{ name: string; path: string }> {
    const response = await fetch(`/desktop-library/export?dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: { ...HEADERS, 'Content-Type': 'image/jpeg' }, body: jpeg, signal,
    });
    const body = (await response.json().catch(() => null)) as { name?: string; path?: string; message?: string } | null;
    if (!response.ok || !body?.name) throw new LibraryError(body?.message ?? 'The photo couldn’t be written to the folder.');
    return { name: body.name, path: body.path ?? '' };
  },
};

export const previewUrl = (p: Pick<LibraryPhoto, 'id' | 'v'>) => `/desktop-library/preview/${p.id}?v=${p.v}`;
/** The grid thumbnail; with the edit on it while the catalog says that one is current (`et`). */
export const thumbUrl = (p: Pick<LibraryPhoto, 'id' | 'v'> & { et?: number | null }) =>
  `/desktop-library/thumb/${p.id}?v=${p.v}${p.et ? `&e=${p.et}` : ''}`;
