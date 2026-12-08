'use client';

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { cropFits } from '@/lib/photo-edit/geometry';
import type { CropRect } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const MIN_SIZE = 0.03;

function lerpCrop(a: CropRect, b: CropRect, t: number): CropRect {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    w: a.w + (b.w - a.w) * t,
    h: a.h + (b.h - a.h) * t,
  };
}

/**
 * The crop rectangle over the whole, straightened picture.
 *
 * Coordinates are 0–1 of the turned frame, which the canvas under this draws
 * edge to edge, so a pointer's share of the box is a share of the frame.
 * A drag that would take a corner off the picture stops at the edge.
 */
export function CropOverlay({
  crop,
  angle,
  frame,
  ratio,
  label,
  onDraft,
  onCommit,
}: {
  crop: CropRect;
  angle: number;
  /** The turned original in pixels, for the fit check and the locked shape. */
  frame: { width: number; height: number };
  /** Width over height in pixels when the shape is locked, else null. */
  ratio: number | null;
  label: string;
  onDraft: (crop: CropRect) => void;
  onCommit: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: Handle; x: number; y: number; start: CropRect; last: CropRect } | null>(null);

  const valid = (c: CropRect) =>
    c.w >= MIN_SIZE &&
    c.h >= MIN_SIZE &&
    c.x >= -1e-6 &&
    c.y >= -1e-6 &&
    c.x + c.w <= 1 + 1e-6 &&
    c.y + c.h <= 1 + 1e-6 &&
    cropFits(c, angle, frame.width, frame.height);

  /** The furthest valid crop on the way from `from` to `to`. */
  const towards = (from: CropRect, to: CropRect): CropRect => {
    if (valid(to)) return to;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (valid(lerpCrop(from, to, mid))) lo = mid;
      else hi = mid;
    }
    return lerpCrop(from, to, lo);
  };

  const resize = (handle: Handle, start: CropRect, dx: number, dy: number): CropRect => {
    if (handle === 'move') {
      return {
        ...start,
        x: Math.min(1 - start.w, Math.max(0, start.x + dx)),
        y: Math.min(1 - start.h, Math.max(0, start.y + dy)),
      };
    }
    let left = start.x;
    let top = start.y;
    let right = start.x + start.w;
    let bottom = start.y + start.h;
    if (handle.includes('w')) left = Math.min(right - MIN_SIZE, left + dx);
    if (handle.includes('e')) right = Math.max(left + MIN_SIZE, right + dx);
    if (handle.includes('n')) top = Math.min(bottom - MIN_SIZE, top + dy);
    if (handle.includes('s')) bottom = Math.max(top + MIN_SIZE, bottom + dy);
    let next = { x: left, y: top, w: right - left, h: bottom - top };
    if (ratio !== null) {
      // The shape in 0–1 units of this frame.
      const shape = (ratio * frame.height) / frame.width;
      const horizontal = handle === 'e' || handle === 'w';
      const vertical = handle === 'n' || handle === 's';
      let w = next.w;
      let h = next.h;
      if (horizontal) h = w / shape;
      else if (vertical) w = h * shape;
      else if (Math.abs(dx) * frame.width > Math.abs(dy) * frame.height) h = w / shape;
      else w = h * shape;
      // Anchored at the side or corner opposite the one dragged; an edge
      // grows the other way about the middle.
      const x = handle.includes('w') ? right - w : handle.includes('e') ? left : start.x + (start.w - w) / 2;
      const y = handle.includes('n') ? bottom - h : handle.includes('s') ? top : start.y + (start.h - h) / 2;
      next = { x, y, w, h };
    }
    return next;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const handle = event.currentTarget.dataset.handle as Handle;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { handle, x: event.clientX, y: event.clientY, start: crop, last: crop };
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!drag.current || !box) return;
    const dx = (event.clientX - drag.current.x) / box.width;
    const dy = (event.clientY - drag.current.y) / box.height;
    const wanted = resize(drag.current.handle, drag.current.start, dx, dy);
    const next = towards(drag.current.last, wanted);
    drag.current.last = next;
    onDraft(next);
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    onCommit();
  };

  const pct = (n: number) => `${n * 100}%`;
  const corner = (handle: 'nw' | 'ne' | 'sw' | 'se') => (
    <span
      key={handle}
      data-handle={handle}
      onPointerDown={onPointerDown}
      className={cn(
        'absolute size-[22px] touch-none',
        handle === 'nw' && '-left-[4px] -top-[4px] cursor-nwse-resize border-l-[3px] border-t-[3px]',
        handle === 'ne' && '-right-[4px] -top-[4px] cursor-nesw-resize border-r-[3px] border-t-[3px]',
        handle === 'sw' && '-bottom-[4px] -left-[4px] cursor-nesw-resize border-b-[3px] border-l-[3px]',
        handle === 'se' && '-bottom-[4px] -right-[4px] cursor-nwse-resize border-b-[3px] border-r-[3px]',
        'border-white',
      )}
    />
  );
  const edge = (handle: 'n' | 's' | 'e' | 'w') => (
    <span
      key={handle}
      data-handle={handle}
      onPointerDown={onPointerDown}
      className={cn(
        'absolute touch-none',
        handle === 'n' && 'inset-x-6 -top-2 h-4 cursor-ns-resize',
        handle === 's' && '-bottom-2 inset-x-6 h-4 cursor-ns-resize',
        handle === 'w' && '-left-2 inset-y-6 w-4 cursor-ew-resize',
        handle === 'e' && '-right-2 inset-y-6 w-4 cursor-ew-resize',
      )}
    />
  );

  return (
    <div ref={boxRef} className="absolute inset-0" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      {/* The dimming outside the crop, kept to the picture's box. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div
          className="absolute shadow-[0_0_0_100vmax_rgba(0,0,0,0.55)]"
          style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}
        />
      </div>
      <div
        role="group"
        aria-label="Crop"
        data-handle="move"
        onPointerDown={onPointerDown}
        className="absolute cursor-move touch-none shadow-[0_0_0_1px_#FFFFFF]"
        style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}
      >
        <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
          <g stroke="rgba(255,255,255,.55)" strokeWidth="1">
            <line x1="33.33%" y1="0" x2="33.33%" y2="100%" />
            <line x1="66.66%" y1="0" x2="66.66%" y2="100%" />
            <line x1="0" y1="33.33%" x2="100%" y2="33.33%" />
            <line x1="0" y1="66.66%" x2="100%" y2="66.66%" />
          </g>
        </svg>
        {(['n', 's', 'e', 'w'] as const).map(edge)}
        {(['nw', 'ne', 'sw', 'se'] as const).map(corner)}
        <span className="pointer-events-none absolute left-0 top-[calc(100%+8px)] whitespace-nowrap text-xs tabular-nums text-[#ECEAE7]">{label}</span>
      </div>
    </div>
  );
}
