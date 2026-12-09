/**
 * The Library page's calls to the app's local server (app/desktop-library).
 * Every JSON call carries X-Virgo-Library, which the server requires (see
 * lib/library/guard.ts). None of them go to Virgo: they work offline.
 */
import type {
  FolderInspection, LibraryPhoto, LibraryRoot, LibraryStatus, PhotoChange,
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
};

export const previewUrl = (p: Pick<LibraryPhoto, 'id' | 'v'>) => `/desktop-library/preview/${p.id}?v=${p.v}`;
export const thumbUrl = (p: Pick<LibraryPhoto, 'id' | 'v'>) => `/desktop-library/thumb/${p.id}?v=${p.v}`;
