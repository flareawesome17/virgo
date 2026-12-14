/**
 * What the Library shows, worked out from its photos: which ones a source and
 * filter leave, in what order, the counts on the filter chips, the burst a
 * photo belongs to, and the details as people read them. Pure, so the page
 * stays quick at 12,000 photos and the tests need no browser.
 */
import type { LibraryPhoto } from './types';

export type Source =
  | { kind: 'all' }
  | { kind: 'picks' }
  | { kind: 'root'; root: number; dir: string | null }
  // The round trip (L4): what the client picked, what changed since it was
  // sent, and what is in one album on Virgo.
  | { kind: 'client' }
  | { kind: 'changed' }
  | { kind: 'album'; album: string }
  // From the computer: a shoot's photos whose edit now is the one made on the phone.
  | { kind: 'phone'; root: number };

/** A source kept from an earlier visit, if it is one this version knows. */
export function knownSource(s: unknown): Source | null {
  if (!s || typeof s !== 'object') return null;
  const v = s as Record<string, unknown>;
  switch (v.kind) {
    case 'all':
    case 'picks':
    case 'client':
    case 'changed':
      return { kind: v.kind };
    case 'root':
      return Number.isInteger(v.root) ? { kind: 'root', root: Number(v.root), dir: typeof v.dir === 'string' ? v.dir : null } : null;
    case 'album':
      return typeof v.album === 'string' ? { kind: 'album', album: v.album } : null;
    case 'phone':
      return Number.isInteger(v.root) ? { kind: 'phone', root: Number(v.root) } : null;
    default:
      return null;
  }
}

export type FlagFilter = 'all' | 'picks' | 'unflagged' | 'rejected';
export type SortBy = 'taken' | 'name';

export interface Filters {
  flag: FlagFilter;
  /** 0 for any. */
  minStars: number;
  search: string;
  sort: SortBy;
}

export const NO_FILTERS: Filters = { flag: 'all', minStars: 0, search: '', sort: 'taken' };

export function inSource(p: LibraryPhoto, source: Source): boolean {
  if (source.kind === 'all') return true;
  if (source.kind === 'picks') return p.flag === 1;
  if (source.kind === 'client') return p.client;
  if (source.kind === 'changed') return p.changed;
  if (source.kind === 'album') return p.albums.includes(source.album);
  if (p.root !== source.root) return false;
  if (source.kind === 'phone') return p.phone === 2;
  return source.dir == null || p.dir === source.dir || p.dir.startsWith(`${source.dir}/`);
}

function matches(p: LibraryPhoto, words: string[]): boolean {
  if (!words.length) return true;
  const hay = `${p.name} ${p.dir} ${p.camera ?? ''} ${p.lens ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

const FLAG_TEST: Record<FlagFilter, (p: LibraryPhoto) => boolean> = {
  all: () => true,
  picks: (p) => p.flag === 1,
  unflagged: (p) => p.flag === 0,
  rejected: (p) => p.flag === -1,
};

/** The photos a source and filters leave, in order. Missing files are left out. */
export function visiblePhotos(all: LibraryPhoto[], source: Source, filters: Filters): LibraryPhoto[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  const out = all.filter(
    (p) => !p.missing && inSource(p, source) && FLAG_TEST[filters.flag](p) && p.rating >= filters.minStars && matches(p, words),
  );
  if (filters.sort === 'name') out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // The server sends them in the order they were taken already.
  return out;
}

/** The numbers on the flag chips, for the source and search as they are. */
export function flagCounts(all: LibraryPhoto[], source: Source, filters: Filters): Record<FlagFilter, number> {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  const counts: Record<FlagFilter, number> = { all: 0, picks: 0, unflagged: 0, rejected: 0 };
  for (const p of all) {
    if (p.missing || !inSource(p, source) || p.rating < filters.minStars || !matches(p, words)) continue;
    counts.all += 1;
    if (p.flag === 1) counts.picks += 1;
    else if (p.flag === -1) counts.rejected += 1;
    else counts.unflagged += 1;
  }
  return counts;
}

/** Milliseconds for sorting and gaps; the camera's local time, read as UTC. */
export function takenMs(p: Pick<LibraryPhoto, 'taken'>): number | null {
  if (!p.taken) return null;
  const ms = Date.parse(`${p.taken}Z`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The burst `index` is part of: the run of frames around it from the same
 * camera, each within `gap` of the one before.
 */
export function burstAround(list: LibraryPhoto[], index: number, gap = 2000): LibraryPhoto[] {
  const at = list[index];
  if (!at) return [];
  const close = (a: LibraryPhoto, b: LibraryPhoto) => {
    const ta = takenMs(a);
    const tb = takenMs(b);
    return a.camera === b.camera && ta != null && tb != null && Math.abs(tb - ta) <= gap;
  };
  let from = index;
  while (from > 0 && close(list[from - 1], list[from])) from -= 1;
  let to = index;
  while (to < list.length - 1 && close(list[to], list[to + 1])) to += 1;
  return list.slice(from, to + 1);
}

// ---------------------------------------------------------------- reading out

function trim(n: number, digits = 1): string {
  return String(Number(n.toFixed(digits)));
}

export function shutterText(s: number | null): string | null {
  if (!s) return null;
  if (s >= 0.3) return `${trim(s)} s`;
  return `1/${Math.round(1 / s)} s`;
}

/** "ISO 400 · 85 mm · f/1.8 · 1/500 s", with whatever the camera recorded. */
export function exposureText(p: LibraryPhoto): string {
  return [
    p.iso ? `ISO ${Math.round(p.iso)}` : null,
    p.focal ? `${Math.round(p.focal)} mm` : null,
    p.aperture ? `f/${trim(p.aperture)}` : null,
    shutterText(p.shutter),
  ].filter(Boolean).join(' · ');
}

/** "Sat 6 Dec 2026, 3:42 PM", as the camera's clock said it. */
export function takenText(taken: string | null): string | null {
  const m = taken?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  const day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day.replace(',', '')}, ${time}`;
}

/** "3:41 PM", for the grid's footer. */
export function timeText(taken: string | null): string | null {
  return takenText(taken)?.split(', ')[1] ?? null;
}

export function sizeText(p: Pick<LibraryPhoto, 'width' | 'height'>): string | null {
  if (!p.width || !p.height) return null;
  const mp = Math.round((p.width * p.height) / 1e6);
  return `${p.width} × ${p.height}${mp ? ` · ${mp} MP` : ''}`;
}

export function bytesText(bytes: number): string {
  if (bytes >= 1e12) return `${trim(bytes / 1e12)} TB`;
  if (bytes >= 1e9) return `${trim(bytes / 1e9, bytes >= 1e11 ? 0 : 1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

export function extText(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
}

export function countText(n: number): string {
  return n.toLocaleString('en-US');
}

/** "about 2 minutes left", from progress so far. */
export function timeLeftText(done: number, total: number, startedAt: number, now = Date.now()): string | null {
  if (done < 20 || done >= total) return null;
  const perItem = (now - startedAt) / done;
  const left = Math.round((perItem * (total - done)) / 1000);
  if (left < 60) return 'less than a minute left';
  const minutes = Math.round(left / 60);
  if (minutes < 90) return `about ${minutes} minute${minutes === 1 ? '' : 's'} left`;
  return `about ${trim(minutes / 60)} hours left`;
}
