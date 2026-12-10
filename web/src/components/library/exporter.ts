'use client';

/**
 * Export to a folder's runner: JPEGs of Library photos, with their edits,
 * written into a folder on this computer. For a same-day edit's slideshow,
 * a client's USB stick, or anything else that wants files rather than an
 * album, and it works offline.
 *
 * Each photo is drawn exactly as Send to Virgo draws it (send-render.ts):
 * the RAW developed again at full size, the edit as the catalog has it, its
 * lens profile, subject and sky. While one photo draws the next develops on
 * the decoder, and finished JPEGs are written two at a time.
 *
 * It runs in the page, outside any screen, so moving around the app doesn't
 * stop it; quitting does, and what was written stays written. Progress shows
 * as a toast with a Stop button.
 */
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { revealInFolder } from '@/lib/desktop';
import { PhotoEngine } from '@/lib/photo-edit/engine';
import { exportName, exportOrder, type Naming } from '@/lib/library/export-plan';
import type { LibraryPhoto } from '@/lib/library/types';
import { countText } from '@/lib/library/view';
import { libraryApi } from './library-api';
import { draw, lensContext, prepare, type Prepared, type RenderItem } from './send-render';

/** Finished JPEGs being written at once. */
const WRITES = 2;
const TOAST_ID = 'library-export';

export interface ExportJob {
  dir: string;
  photos: LibraryPhoto[];
  /** Long edge in pixels, or null for full size. */
  longEdge: number | null;
  quality: number;
  naming: Naming;
}

export interface ExportState {
  running: boolean;
  total: number;
  done: number;
  failed: number;
}

let state: ExportState = { running: false, total: 0, done: 0, failed: 0 };
const listeners = new Set<() => void>();
let controller: AbortController | null = null;

function publish(change: Partial<ExportState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The export as it stands, for the Library's button. */
export function useExport(): ExportState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function stopExport(): void {
  controller?.abort();
}

function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'It couldn’t be exported.';
}

function renderItem(p: LibraryPhoto): RenderItem {
  return { photoId: p.id, name: p.name, taken: p.taken, camera: p.camera, lens: p.lens, iso: p.iso, shutter: p.shutter, aperture: p.aperture, focal: p.focal };
}

function minutes(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`;
}

function showProgress(current: string): void {
  toast.loading(`Exporting ${Math.min(state.done + state.failed + 1, state.total)} of ${countText(state.total)}`, {
    id: TOAST_ID,
    description: current,
    duration: Infinity,
    action: { label: 'Stop', onClick: stopExport },
  });
}

/** Starts an export; false when one is already going. */
export function startExport(job: ExportJob): boolean {
  if (state.running || !job.photos.length) return false;
  controller = new AbortController();
  const signal = controller.signal;
  const photos = exportOrder(job.photos);
  publish({ running: true, total: photos.length, done: 0, failed: 0 });
  const started = performance.now();
  const problems: string[] = [];
  void run(photos, job, signal, problems)
    .catch((err) => problems.push(messageOf(err)))
    .finally(() => {
      const took = minutes(performance.now() - started);
      const { done, total } = state;
      const failedText = problems.length ? ` ${countText(problems.length)} couldn’t be: ${problems.slice(0, 2).join(' · ')}${problems.length > 2 ? ' …' : ''}` : '';
      const reveal = { label: 'Show', onClick: () => void revealInFolder(job.dir).catch(() => toast.error('That folder couldn’t be shown.')) };
      if (signal.aborted) {
        toast(`Export stopped at ${countText(done)} of ${countText(total)}`, { id: TOAST_ID, description: `What was written stays in ${job.dir}.`, duration: 8000, action: reveal });
      } else if (problems.length) {
        toast.warning(`Exported ${countText(done)} of ${countText(total)} photos`, { id: TOAST_ID, description: `${job.dir}.${failedText}`, duration: 15000, action: reveal });
      } else {
        toast.success(`Exported ${countText(done)} photo${done === 1 ? '' : 's'} in ${took}`, { id: TOAST_ID, description: job.dir, duration: 10000, action: reveal });
      }
      controller = null;
      publish({ running: false });
    });
  return true;
}

async function run(photos: LibraryPhoto[], job: ExportJob, signal: AbortSignal, problems: string[]): Promise<void> {
  let engine = new PhotoEngine(document.createElement('canvas'));
  const lens = await lensContext();
  const writes = new Set<Promise<void>>();
  let ahead: { index: number; promise: Promise<Prepared> } | null = null;
  const startPrepare = (index: number) => {
    const promise = prepare(renderItem(photos[index]), engine, signal, job.longEdge);
    promise.catch(() => undefined);
    return { index, promise };
  };
  const failed = (photo: LibraryPhoto, err: unknown) => {
    problems.push(`${photo.name}: ${messageOf(err)}`);
    publish({ failed: state.failed + 1 });
  };
  const drawn = async (prepared: Prepared) => {
    try {
      return await draw(prepared, engine, { longEdge: job.longEdge, quality: job.quality }, lens);
    } catch (err) {
      // Graphics that went away are made again once.
      if (!engine.lost) throw err;
      engine.dispose();
      engine = new PhotoEngine(document.createElement('canvas'));
      return draw(prepared, engine, { longEdge: job.longEdge, quality: job.quality }, lens);
    }
  };

  try {
    for (let i = 0; i < photos.length && !signal.aborted; i++) {
      const photo = photos[i];
      const name = exportName(photo, job.naming, i, photos.length);
      showProgress(name);
      if (photo.missing) {
        failed(photo, new Error('it isn’t on its drive right now'));
        continue;
      }
      const current = ahead?.index === i ? ahead : startPrepare(i);
      ahead = null;
      let prepared: Prepared;
      try {
        prepared = await current.promise;
      } catch (err) {
        if (signal.aborted) break;
        failed(photo, err);
        continue;
      }
      // The next photo develops while this one draws.
      const next = photos.findIndex((p, at) => at > i && !p.missing);
      if (next > i) ahead = startPrepare(next);

      let jpeg: Blob;
      try {
        jpeg = (await drawn(prepared)).blob;
      } catch (err) {
        failed(photo, err);
        continue;
      } finally {
        prepared.release();
      }
      if (signal.aborted) break;

      while (writes.size >= WRITES) await Promise.race(writes);
      const writing: Promise<void> = libraryApi.exportPhoto(job.dir, name, jpeg, signal).then(
        () => publish({ done: state.done + 1 }),
        (err) => {
          if (!signal.aborted) failed(photo, err);
        },
      ).finally(() => writes.delete(writing));
      writes.add(writing);
    }
    await Promise.allSettled([...writes]);
  } finally {
    const left = ahead as { promise: Promise<Prepared> } | null;
    if (left) void left.promise.then((p) => p.release(), () => undefined);
    engine.dispose();
  }
}
