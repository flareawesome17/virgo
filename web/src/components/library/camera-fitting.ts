/**
 * Camera Matching on the Library page: each camera in the Library with no fit
 * yet is fitted, one at a time in a worker (lib/library/camera-fit.worker.ts),
 * once the Library has nothing more pressing to do.
 */
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FIT_VERSION, MAX_PHOTOS, MIN_PHOTOS, type CameraFit } from '@/lib/photo-edit/camera-match';
import type { FitJob, FitReply } from '@/lib/library/camera-fit.worker';
import { IS_DESKTOP } from '@/lib/desktop';
import { cameraFitsKey, loadCameraFits, type CameraFits, type FitCamera } from '@/components/editor/use-camera-fits';

/** Tried and failed, by camera: how many RAWs it had then. Tried again once it has half as many again. */
const TRIED = 'virgo.cameraFit.tried';

function tried(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(TRIED) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/** Whether a camera wants a fit: none yet, an old kind, or one from far fewer photos than there are now. */
export function wantsFit(camera: FitCamera, fits: readonly CameraFit[], failed: Record<string, number>): boolean {
  if (camera.sample.length < MIN_PHOTOS) return false;
  const fit = fits.find((f) => f.name === camera.name);
  if (!fit) {
    const before = failed[camera.name];
    return before === undefined || camera.raws >= before * 1.5;
  }
  if (fit.v !== FIT_VERSION) return true;
  return fit.photos + fit.dropped.length < MAX_PHOTOS * 0.75 && camera.sample.length >= (fit.photos + fit.dropped.length) * 1.5;
}

export interface Fitting {
  name: string;
  done: number;
}

/**
 * Fits the Library's cameras that want one, one at a time, while `idle` (no
 * folder being read and every preview made). Says which camera and how far.
 */
export function useCameraFitting(idle: boolean): Fitting | null {
  const queryClient = useQueryClient();
  const [fitting, setFitting] = useState<Fitting | null>(null);
  // Counts finished fits, so the next camera is looked for after each.
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!IS_DESKTOP || !idle) return;
    let live = true;
    let worker: Worker | null = null;
    const stop = () => {
      worker?.terminate();
      worker = null;
      if (live) setFitting(null);
    };
    // A moment's quiet first: a shoot just added is still being looked at.
    const timer = window.setTimeout(async () => {
      let state: CameraFits;
      try {
        state = await queryClient.fetchQuery({ queryKey: cameraFitsKey, queryFn: loadCameraFits, staleTime: 0 });
      } catch {
        return;
      }
      const failed = tried();
      const camera = state.cameras.find((c) => wantsFit(c, state.fits, failed));
      if (!live || !camera) return;
      setFitting({ name: camera.name, done: 0 });
      worker = new Worker(new URL('../../lib/library/camera-fit.worker.ts', import.meta.url), { type: 'module', name: 'virgo-camera-fit' });
      const giveUp = () => localStorage.setItem(TRIED, JSON.stringify({ ...tried(), [camera.name]: camera.raws }));
      worker.onmessage = (event: MessageEvent<FitReply>) => {
        const reply = event.data;
        if (reply.kind === 'progress') {
          if (live) setFitting({ name: camera.name, done: reply.done });
          return;
        }
        if (reply.kind === 'failed') giveUp();
        stop();
        // Kept (or not): read the fits again, and look for the next camera.
        void queryClient.invalidateQueries({ queryKey: cameraFitsKey });
        if (live) setRound((n) => n + 1);
      };
      worker.onerror = () => {
        giveUp();
        stop();
      };
      worker.postMessage({ name: camera.name, ids: camera.sample } satisfies FitJob);
    }, 8000);
    return () => {
      // Busy again (a folder being read), or gone: stop, and start over when idle.
      window.clearTimeout(timer);
      stop();
      live = false;
    };
  }, [idle, round, queryClient]);

  return fitting;
}
