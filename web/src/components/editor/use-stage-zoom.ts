'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { FIT, actualScale, heldZoom, largestScale, wheelFactor, wheelMove, zoomAround, zoomPercent, type Size, type StageZoom } from '@/lib/photo-edit/stage-zoom';

/**
 * Zooming in on the editor's photo.
 *
 * Ctrl + wheel (and a touchpad's pinch, which arrives as one) zooms around the
 * pointer; zoomed, the wheel moves the photo, and so does a drag with Space
 * held. Z goes to the photo's own pixels and back. A new photo opens fitted.
 *
 * Before this the editor had no zoom, and Ctrl + wheel zoomed the whole app
 * like a page in a browser.
 */
export function useStageZoom({
  stageRef,
  photoKey,
  zoomable,
  fitted,
  stage,
  drawn,
  dialogOpen,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  /** The photo zoomed on: another one opens fitted. */
  photoKey: string;
  /** Off while cropping, loading, or broken. */
  zoomable: boolean;
  /** The photo's size fitted to the stage, in CSS pixels. */
  fitted: Size;
  stage: Size;
  /** The photo's own size, in its pixels. */
  drawn: Size;
  dialogOpen: boolean;
}) {
  const [zoomedOn, setZoomedOn] = useState<StageZoom & { key: string }>({ ...FIT, key: '' });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const largest = largestScale(fitted, drawn, dpr);
  const zoom = zoomable && zoomedOn.key === photoKey ? heldZoom(zoomedOn, fitted, stage, largest) : FIT;
  const shown: Size = zoom.scale > 1 ? { width: Math.round(fitted.width * zoom.scale), height: Math.round(fitted.height * zoom.scale) } : fitted;

  // What the wheel, the keys and a drag need, current, outside React's renders.
  const now = useRef({ zoomable, zoom, fitted, stage, largest, drawn, dpr, photoKey });
  useLayoutEffect(() => {
    now.current = { zoomable, zoom, fitted, stage, largest, drawn, dpr, photoKey };
  });

  const setZoom = useCallback((next: StageZoom) => {
    const z = now.current;
    const held = heldZoom(next, z.fitted, z.stage, z.largest);
    // At once, not at the next render: a wheel spun fast or a pinch sends
    // several turns a frame, and each builds on the one before.
    z.zoom = held;
    setZoomedOn({ ...held, key: z.photoKey });
  }, []);

  /** Z: the photo's own pixels in the middle (at least twice fitted), or back to fitted. */
  const toggleZoom = useCallback(() => {
    const z = now.current;
    if (!z.zoomable) return;
    if (z.zoom.scale > 1) {
      setZoom(FIT);
      return;
    }
    setZoom({ scale: Math.min(z.largest, Math.max(2, actualScale(z.fitted, z.drawn, z.dpr))), x: 0, y: 0 });
  }, [setZoom]);

  // Added by hand, not as onWheel: React listens to the wheel passively, so
  // its handlers cannot stop the window zooming.
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      const z = now.current;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (!z.zoomable) return;
        const box = node.getBoundingClientRect();
        const point = { x: event.clientX - (box.left + box.width / 2), y: event.clientY - (box.top + box.height / 2) };
        setZoom(zoomAround(z.zoom, wheelFactor(event), point, z.largest));
        return;
      }
      if (z.zoom.scale <= 1) return;
      event.preventDefault();
      const by = wheelMove(event);
      setZoom({ ...z.zoom, x: z.zoom.x + by.x, y: z.zoom.y + by.y });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [stageRef, setZoom]);

  useEffect(() => {
    // Space on a field or a button is theirs.
    const theirs = (target: EventTarget | null) =>
      !!(target as HTMLElement | null)?.matches?.('input:not([type=range]):not([type=checkbox]),select,textarea,[contenteditable="true"],button');
    const down = (event: KeyboardEvent) => {
      if (event.key !== ' ' || dialogOpen || theirs(event.target) || !now.current.zoomable) return;
      event.preventDefault();
      setSpaceHeld(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === ' ') setSpaceHeld(false);
    };
    const away = () => setSpaceHeld(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', away);
    };
  }, [dialogOpen]);

  // A drag that moves the photo, for a layer over it.
  const drag = useRef<{ x: number; y: number; from: StageZoom } | null>(null);
  const panHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, y: event.clientY, from: now.current.zoom };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const from = drag.current;
      if (from) setZoom({ ...from.from, x: from.from.x + event.clientX - from.x, y: from.from.y + event.clientY - from.y });
    },
    onPointerUp: () => {
      drag.current = null;
    },
    onPointerCancel: () => {
      drag.current = null;
    },
    onDoubleClick: () => setZoom(FIT),
  };

  /** As people read it: 100% is the photo's own pixels. */
  const percent = zoomPercent(zoom.scale, fitted, drawn, dpr);

  return { zoom, shown, percent, spaceHeld, setZoom, toggleZoom, panHandlers };
}
