'use client';

/**
 * The Library's state on the page: its folders, every photo in them, what the
 * local server is doing, and the cull, changed at once on screen and saved
 * behind it.
 *
 * Plain state rather than the app's query cache on purpose: that cache is
 * written to disk for a day (see the persister), and 12,000 photos would be
 * megabytes of it rewritten at every pick.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { libraryApi, LibraryError } from './library-api';
import type { Flag, LibraryPhoto, LibraryRoot, LibraryStatus } from '@/lib/library/types';

export interface CullChange {
  flag?: Flag;
  rating?: number;
  label?: string | null;
}

interface UndoStep {
  label: string;
  before: Map<number, Required<CullChange>>;
}

const BUSY_POLL = 1500;
const IDLE_POLL = 15_000;

export function useLibrary() {
  const [roots, setRoots] = useState<LibraryRoot[] | null>(null);
  const [photos, setPhotos] = useState<LibraryPhoto[] | null>(null);
  const [status, setStatus] = useState<LibraryStatus>({ revision: 0, jobs: [], thumbsLeft: 0 });
  // The catalog revision the photos on screen were read at.
  const seenRevision = useRef(0);
  const [failed, setFailed] = useState<string | null>(null);
  const undoStack = useRef<UndoStep[]>([]);
  const photosRef = useRef<LibraryPhoto[] | null>(null);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  // When the previews being made now started, and how many were left: for the time left.
  const [previewsFrom, setPreviewsFrom] = useState<{ at: number; left: number } | null>(null);

  const loadRoots = useCallback(async () => {
    const next = await libraryApi.roots();
    setRoots((prev) => {
      // A drive plugged back in: look at it again.
      for (const r of next) {
        const was = prev?.find((p) => p.id === r.id);
        if (was && !was.online && r.online) void libraryApi.rescan(r.id).catch(() => undefined);
      }
      return next;
    });
    return next;
  }, []);

  const loadPhotos = useCallback(async () => {
    const { list, revision } = await libraryApi.photos();
    seenRevision.current = revision;
    setPhotos(list);
  }, []);

  const reload = useCallback(async () => {
    try {
      await Promise.all([loadRoots(), loadPhotos()]);
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof LibraryError ? err.message : 'The Library couldn’t open. Close the app and open it again.');
    }
  }, [loadPhotos, loadRoots]);

  // Open: show what the catalog has at once, then look for anything new on disk.
  useEffect(() => {
    let live = true;
    Promise.all([libraryApi.roots(), libraryApi.photos()])
      .then(([r, p]) => {
        if (!live) return;
        seenRevision.current = p.revision;
        setRoots(r);
        setPhotos(p.list);
      })
      .catch((err) => live && setFailed(err instanceof LibraryError ? err.message : 'The Library couldn’t open. Close the app and open it again.'))
      .finally(() => void libraryApi.rescan().catch(() => undefined));
    return () => {
      live = false;
    };
  }, []);

  // Progress, fast while something runs; folders and photos again when it ends.
  // One loop for the page's life: its own state is in locals, not in effect deps.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let lastPhotos = Date.now();
    let lastRoots = Date.now();
    let busy = true;
    const tick = async () => {
      try {
        const next = await libraryApi.status();
        if (stopped) return;
        setStatus(next);
        setPreviewsFrom((from) => (next.thumbsLeft === 0 ? null : from ?? { at: Date.now(), left: next.thumbsLeft }));
        const nowScanning = next.jobs.some((j) => j.kind === 'scan');
        busy = next.jobs.length > 0 || next.thumbsLeft > 0;
        // A scan changed the catalog: read it again, every few seconds while it
        // runs and at once when it is done. Comparing revisions, not watching
        // for the scan, catches one that started and ended between two polls.
        const behind = next.revision !== seenRevision.current;
        if (behind && (!nowScanning || Date.now() - lastPhotos > 5000)) {
          lastPhotos = Date.now();
          await Promise.all([loadRoots(), loadPhotos()]);
        } else if (Date.now() - lastRoots > IDLE_POLL) {
          // A drive plugged in or pulled out.
          lastRoots = Date.now();
          await loadRoots();
        }
      } catch {
        // The local server is restarting with the app: try again shortly.
      }
      if (!stopped) timer = setTimeout(tick, busy ? BUSY_POLL : IDLE_POLL / 3);
    };
    timer = setTimeout(tick, BUSY_POLL);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [loadPhotos, loadRoots]);

  /**
   * Changes the cull on screen now, saves it, and keeps it as one step for
   * undo, however many groups of photos it touches.
   */
  const change = useCallback((groups: { ids: number[]; patch: CullChange }[], label: string) => {
    const current = photosRef.current;
    const used = groups.filter((g) => g.ids.length);
    if (!current || !used.length) return;
    const patchOf = new Map<number, CullChange>();
    for (const g of used) for (const id of g.ids) patchOf.set(id, { ...patchOf.get(id), ...g.patch });
    const before = new Map<number, Required<CullChange>>();
    for (const p of current) if (patchOf.has(p.id)) before.set(p.id, { flag: p.flag, rating: p.rating, label: p.label });
    undoStack.current.push({ label, before });
    if (undoStack.current.length > 100) undoStack.current.shift();
    setPhotos((prev) => prev?.map((p) => (patchOf.has(p.id) ? { ...p, ...patchOf.get(p.id) } : p)) ?? prev);
    for (const g of used) {
      libraryApi.change({ ids: g.ids, ...g.patch }).catch(() => {
        const ids = new Set(g.ids);
        setPhotos((prev) => prev?.map((p) => (ids.has(p.id) && before.has(p.id) ? { ...p, ...before.get(p.id)! } : p)) ?? prev);
        toast.error('That change didn’t save. Try again.');
      });
    }
  }, []);

  /** Puts the last cull back. Returns what it undid, for the toast. */
  const undo = useCallback((): string | null => {
    const step = undoStack.current.pop();
    if (!step) return null;
    setPhotos((prev) => prev?.map((p) => (step.before.has(p.id) ? { ...p, ...step.before.get(p.id)! } : p)) ?? prev);
    // One request per distinct earlier state: usually one.
    const groups = new Map<string, number[]>();
    for (const [id, was] of step.before) {
      const key = JSON.stringify(was);
      groups.set(key, [...(groups.get(key) ?? []), id]);
    }
    for (const [key, ids] of groups) {
      void libraryApi.change({ ids, ...(JSON.parse(key) as Required<CullChange>) }).catch(() => undefined);
    }
    return step.label;
  }, []);

  // Thumbnails arrive one by one; the grid hears about them a few times a second.
  const made = useRef(new Set<number>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbMade = useCallback((id: number) => {
    made.current.add(id);
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      const done = made.current;
      made.current = new Set();
      setPhotos((prev) => prev?.map((p) => (done.has(p.id) ? { ...p, thumb: true } : p)) ?? prev);
      setStatus((s) => ({ ...s, thumbsLeft: Math.max(0, s.thumbsLeft - done.size) }));
    }, 400);
  }, []);

  const removeRoot = useCallback(async (id: number) => {
    await libraryApi.remove(id);
    await reload();
  }, [reload]);

  const afterAdd = useCallback(async () => {
    await reload();
    setStatus(await libraryApi.status());
  }, [reload]);

  return { roots, photos, status, previewsFrom, failed, reload, change, undo, thumbMade, removeRoot, afterAdd };
}
