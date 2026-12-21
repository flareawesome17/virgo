'use client';

import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { outputPoint, outputSize, sourceMapping, sourcePoint, warpFrom, type Geometry } from '@/lib/photo-edit/geometry';
import type { LensWarp } from '@/lib/photo-edit/lens';
import type { CrsSettings } from '@/lib/photo-edit/recipe';
import { moveSpot, spotPoints, type Spot } from '@/lib/photo-edit/spots';
import { cn } from '@/lib/utils';
import type { RemoveBrush } from './remove-panel';

type Drag =
  | { what: 'paint'; points: number[]; last: [number, number] }
  | { what: 'move' | 'source'; spot: Spot; from: [number, number]; moved: boolean };

type Screen = [number, number];

/**
 * What the Remove tool draws over the picture: every spot's outline, the
 * chosen spot's source (dashed) joined to it, and the brush. A click or a
 * stroke on the picture makes a spot; dragging a spot moves it (its source
 * stays put), dragging the dashed source picks a different one.
 *
 * Spots live in the original photograph's coordinates, as masks do; every
 * point goes through the mapping the engine draws with.
 */
export function RemoveOverlay({
  geometry,
  crs,
  lens = null,
  original,
  display,
  spots,
  selected,
  brush,
  onSelect,
  onMake,
  onChange,
  pinsHidden = false,
}: {
  geometry: Geometry;
  crs: CrsSettings;
  /** The lens profile's correction as drawn, or null. */
  lens?: LensWarp | null;
  original: { width: number; height: number };
  display: { width: number; height: number };
  spots: readonly Spot[];
  selected: string | null;
  brush: RemoveBrush;
  onSelect: (id: string | null) => void;
  /** A click or a stroke, as points 0–1 of the photograph. */
  onMake: (points: number[]) => void;
  /** A spot moved or its source changed: drafts while the pointer is down, a commit when it lifts. */
  onChange: (spot: Spot, phase: 'draft' | 'commit') => void;
  /** H: the spots' outlines out of the way, to see the photo under them. */
  pinsHidden?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<Screen | null>(null);
  const [hovering, setHovering] = useState<'spot' | 'source' | null>(null);
  const [painting, setPainting] = useState<number[] | null>(null);
  const [grabbing, setGrabbing] = useState(false);

  const W = original.width;
  const H = original.height;
  const long = Math.max(W, H);
  const mapping = useMemo(() => sourceMapping(geometry, warpFrom(crs), W, H, lens), [geometry, crs, W, H, lens]);
  const scale = display.width / outputSize(geometry, W, H).width;

  const toScreen = (x: number, y: number): Screen | null => {
    const p = outputPoint(mapping, x, y);
    return p ? [p[0] * display.width, p[1] * display.height] : null;
  };
  const at = (event: ReactPointerEvent): Screen => {
    const box = boxRef.current!.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const toSource = (p: Screen): [number, number] => sourcePoint(mapping, p[0] / Math.max(1, display.width), p[1] / Math.max(1, display.height));

  const screenPoints = (points: readonly number[], dx = 0, dy = 0): Screen[] => {
    const out: Screen[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const p = toScreen(points[i] + dx, points[i + 1] + dy);
      if (p) out.push(p);
    }
    return out;
  };
  const radiusOf = (size: number) => Math.max(2, size * long * scale);

  /** How far `p` is from a spot (or its source), in screen pixels, past its edge. */
  const reach = (spot: Spot, p: Screen, source: boolean) => {
    const pts = screenPoints(spotPoints(spot), source ? spot.dx : 0, source ? spot.dy : 0);
    let d = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / Math.max(1e-6, abx * abx + aby * aby)));
      d = Math.min(d, Math.hypot(p[0] - a[0] - abx * t, p[1] - a[1] - aby * t));
    }
    return d - radiusOf(spot.size);
  };

  /** What is under the pointer: the chosen spot's source first, then the topmost spot. */
  const hit = (p: Screen): { spot: Spot; what: 'move' | 'source' } | null => {
    const chosen = spots.find((s) => s.id === selected);
    if (chosen && reach(chosen, p, true) <= 3) return { spot: chosen, what: 'source' };
    for (let i = spots.length - 1; i >= 0; i--) if (reach(spots[i], p, false) <= 3) return { spot: spots[i], what: 'move' };
    return null;
  };

  // ---------------------------------------------------------------- pointer

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const p = at(event);
    const found = hit(p);
    if (found) {
      if (found.spot.id !== selected) onSelect(found.spot.id);
      drag.current = { what: found.what, spot: found.spot, from: toSource(p), moved: false };
      setGrabbing(true);
    } else {
      const [x, y] = toSource(p);
      if (!(x >= 0 && y >= 0 && x <= 1 && y <= 1)) return;
      drag.current = { what: 'paint', points: [x, y], last: p };
      setPainting([x, y]);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = at(event);
    setCursor(p);
    const d = drag.current;
    if (!d || !event.currentTarget.hasPointerCapture(event.pointerId)) {
      const found = hit(p);
      setHovering(found ? (found.what === 'source' ? 'source' : 'spot') : null);
      return;
    }
    if (d.what === 'paint') {
      if (Math.hypot(p[0] - d.last[0], p[1] - d.last[1]) < Math.max(2, radiusOf(brush.size) * 0.25)) return;
      const [x, y] = toSource(p);
      d.last = p;
      d.points.push(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
      setPainting(d.points.slice());
      return;
    }
    const [x, y] = toSource(p);
    const mx = x - d.from[0];
    const my = y - d.from[1];
    d.moved = true;
    onChange(
      d.what === 'move'
        ? moveSpot(d.spot, mx, my, true)
        : { ...d.spot, dx: Number((d.spot.dx + mx).toFixed(5)), dy: Number((d.spot.dy + my).toFixed(5)) },
      'draft',
    );
  };

  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setGrabbing(false);
    if (d.what === 'paint') {
      setPainting(null);
      if (event.type !== 'pointercancel') onMake(d.points);
      return;
    }
    if (!d.moved) return;
    const [x, y] = toSource(at(event));
    const mx = x - d.from[0];
    const my = y - d.from[1];
    onChange(
      d.what === 'move'
        ? moveSpot(d.spot, mx, my, true)
        : { ...d.spot, dx: Number((d.spot.dx + mx).toFixed(5)), dy: Number((d.spot.dy + my).toFixed(5)) },
      'commit',
    );
  };

  // ---------------------------------------------------------------- drawing

  const shapes: ReactNode[] = [];
  spots.forEach((spot) => {
    const on = spot.id === selected;
    const r = radiusOf(spot.size);
    const dest = screenPoints(spotPoints(spot));
    if (!dest.length) return;
    if (on) {
      const source = screenPoints(spotPoints(spot), spot.dx, spot.dy);
      if (source.length) {
        shapes.push(
          <line key={`${spot.id}-join`} x1={dest[0][0]} y1={dest[0][1]} x2={source[0][0]} y2={source[0][1]} stroke="white" strokeOpacity={0.7} strokeWidth={1} />,
          <Outline key={`${spot.id}-src`} id={`${spot.id}-src`} points={source} r={r} dashed />,
        );
      }
    }
    shapes.push(<Outline key={spot.id} id={spot.id} points={dest} r={r} faint={!on} />);
  });
  if (painting) {
    const pts = screenPoints(painting);
    if (pts.length) shapes.push(<Band key="painting" points={pts} r={radiusOf(brush.size)} />);
  }
  const brushRadius = radiusOf(brush.size);
  const showBrush = cursor && !painting && !hovering && !grabbing;

  return (
    <div
      ref={boxRef}
      className={cn(
        'absolute inset-0 touch-none select-none overflow-hidden',
        grabbing ? 'cursor-grabbing' : hovering === 'source' ? 'cursor-grab' : hovering === 'spot' ? 'cursor-move' : 'cursor-none',
      )}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => {
        setCursor(null);
        setHovering(null);
      }}
    >
      <svg className="absolute inset-0 size-full" aria-hidden>
        {pinsHidden ? shapes.filter((shape) => (shape as { key?: string | null }).key === 'painting') : shapes}
        {showBrush && (
          <g pointerEvents="none">
            <circle cx={cursor[0]} cy={cursor[1]} r={brushRadius} fill="none" stroke="black" strokeOpacity={0.55} strokeWidth={3} />
            <circle cx={cursor[0]} cy={cursor[1]} r={brushRadius} fill="none" stroke="white" strokeWidth={1.25} />
            <circle
              cx={cursor[0]}
              cy={cursor[1]}
              r={brushRadius * Math.max(0.05, 1 - brush.feather / 100)}
              fill="none"
              stroke="white"
              strokeOpacity={0.6}
              strokeDasharray="3 3"
            />
          </g>
        )}
      </svg>
    </div>
  );
}

function pathOf(points: readonly Screen[]): string {
  const [first, ...rest] = points;
  // A dot is a stroke of no length: a tiny step so its round cap is drawn.
  if (!rest.length) return `M${first[0]} ${first[1]}l0.01 0`;
  return `M${first[0]} ${first[1]}${rest.map((p) => `L${p[0]} ${p[1]}`).join('')}`;
}

/** The edge of a dot or stroke `r` wide: drawn as a thick line with its middle cut out. */
function Outline({ id, points, r, dashed, faint }: { id: string; points: readonly Screen[]; r: number; dashed?: boolean; faint?: boolean }) {
  const d = pathOf(points);
  const maskId = `remove-outline-${id}`;
  if (dashed && points.length === 1) {
    return (
      <g pointerEvents="none">
        <circle cx={points[0][0]} cy={points[0][1]} r={r} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />
        <circle cx={points[0][0]} cy={points[0][1]} r={r} fill="none" stroke="white" strokeWidth={1.25} strokeDasharray="4 3" />
      </g>
    );
  }
  const ring = (outer: number, inner: number, colour: string, opacity: number, key: string) => (
    <g key={key}>
      <mask id={`${maskId}-${key}`} maskUnits="userSpaceOnUse">
        <rect width="100%" height="100%" fill="black" />
        <path d={d} fill="none" stroke="white" strokeWidth={r * 2 + outer} strokeLinecap="round" strokeLinejoin="round" />
        <path d={d} fill="none" stroke="black" strokeWidth={Math.max(0, r * 2 - inner)} strokeLinecap="round" strokeLinejoin="round" />
      </mask>
      <rect width="100%" height="100%" fill={colour} fillOpacity={opacity} mask={`url(#${maskId}-${key})`} />
    </g>
  );
  return (
    <g pointerEvents="none" opacity={faint ? 0.7 : dashed ? 0.75 : 1}>
      {ring(3, 3, 'black', 0.45, 'halo')}
      {ring(1.25, 1.25, 'white', 1, 'line')}
      {dashed && <path d={d} fill="none" stroke="white" strokeOpacity={0.8} strokeWidth={1} strokeDasharray="4 3" />}
    </g>
  );
}

/** A stroke being painted: a pale band where the brush has been. */
function Band({ points, r }: { points: readonly Screen[]; r: number }) {
  return (
    <path d={pathOf(points)} fill="none" stroke="white" strokeOpacity={0.35} strokeWidth={r * 2} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
  );
}
