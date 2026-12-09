/**
 * The lens table (public/lensfun/lenses.json, about 1 MB, 290 KB as sent),
 * loaded once a session when a photo first needs it. See lens.ts.
 */
import { isLensTable, type LensTable } from './lens';

let loading: Promise<LensTable> | null = null;

export function loadLensTable(): Promise<LensTable> {
  loading ??= fetch('/lensfun/lenses.json', { credentials: 'omit' })
    .then((response) => {
      if (!response.ok) throw new Error(`The lens table did not load (${response.status}).`);
      return response.json() as Promise<unknown>;
    })
    .then((table) => {
      if (!isLensTable(table)) throw new Error('The lens table is not one this editor can read.');
      return table;
    })
    .catch((err: unknown) => {
      // Try again next time rather than keep the failure for the session.
      loading = null;
      throw err;
    });
  return loading;
}
