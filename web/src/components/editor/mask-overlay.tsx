'use client';

import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { outputPoint, outputSize, sourceMapping, sourcePoint, warpFrom, type Geometry } from '@/lib/photo-edit/geometry';
import type { LensWarp } from '@/lib/photo-edit/lens';
import {
  LASSO_DEFAULTS,
  boxFrom,
  movedLasso,
  newId,
  packPoints,
  unpackPoints,
  type BrushPart,
  type LassoPart,
  type LinearPart,
  type MaskPart,
  type MadeKind,
  type ObjectPart,
  type PartMode,
  type RadialPart,
  type Stroke,
} from '@/lib/photo-edit/masks';
import type { CrsSettings } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';

/** A part being made: what it is, and whether it adds, takes away or narrows. */
export interface Creating {
  kind: MadeKind;
  mode: PartMode;
}

export interface BrushSettings {
  /** Radius, a fraction of the photograph's longer side. */
  size: number;
  feather: number;
  flow: number;
  /** The most one stroke lays down, 1–100. */
  density: number;
  /** Auto Mask: each dab keeps to colours like the one under its middle. */
  auto: boolean;
  erase: boolean;
}

/** Points a stroke may hold before it carries on as a new one (normaliseMasks allows about 3,000). */
const STROKE_POINTS = 2800;
const TWO_PI = Math.PI * 2;

type Drag =
  | { what: 'linear'; from: [number, number]; part: LinearPart }
  | { what: 'radial'; from: [number, number]; part: RadialPart; shift: boolean }
  | { what: 'brush'; part: BrushPart; stroke: Stroke; points: number[]; last: [number, number] }
  | { what: 'lasso'; mode: PartMode; points: number[]; last: [number, number] }
  | { what: 'object'; mode: PartMode; from: [number, number]; to: [number, number] }
  | { what: 'shift'; part: LassoPart; from: [number, number] }
  | { what: 'start' | 'end' | 'line'; part: LinearPart; from: [number, number] }
  | { what: 'centre' | 'rx' | 'ry'; part: RadialPart; from: [number, number] };

/**
 * What the Masks tool draws over the picture: the chosen part's handles,
 * the brush, and the clicks that make or change a part.
 *
 * Parts live in the original photograph's coordinates; the picture on screen
 * is that photograph cropped, turned and warped. Every point goes through the
 * same mapping the engine draws with, so a handle sits on what it moves.
 */
export function MaskOverlay({
  geometry,
  crs,
  lens = null,
  original,
  display,
  part,
  creating,
  brush,
  onShape,
  onPick,
  pinsHidden = false,
}: {
  geometry: Geometry;
  crs: CrsSettings;
  /** The lens profile's correction as drawn, or null. */
  lens?: LensWarp | null;
  original: { width: number; height: number };
  display: { width: number; height: number };
  /** The chosen part, whose handles are shown. */
  part: MaskPart | null;
  creating: Creating | null;
  brush: BrushSettings;
  /** A part made or moved: drafts while the pointer is down, a commit when it lifts. */
  onShape: (part: MaskPart, phase: 'draft' | 'commit') => void;
  /** A click on the picture for a colour or brightness range, at 0–1 of the picture. */
  onPick: (u: number, v: number, add: boolean) => void;
  /** H: the handles out of the way, to see the photo under them. */
  pinsHidden?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  // The part as last drafted, for a handle drag's commit.
  const currentPart = useRef<MaskPart | null>(part);
  useLayoutEffect(() => {
    currentPart.current = part;
  });
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [erasing, setErasing] = useState(false);
  // A lasso being drawn, on screen.
  const [trail, setTrail] = useState<[number, number][] | null>(null);
  // An object's box being dragged: two corners, fractions of the photograph.
  const [boxDraft, setBoxDraft] = useState<[[number, number], [number, number]] | null>(null);

  const W = original.width;
  const H = original.height;
  const long = Math.max(W, H);
  const mapping = useMemo(() => sourceMapping(geometry, warpFrom(crs), W, H, lens), [geometry, crs, W, H, lens]);
  // Screen pixels to one of the photograph's: the crop's scale, near enough under a warp.
  const scale = display.width / outputSize(geometry, W, H).width;

  const toSource = (u: number, v: number) => sourcePoint(mapping, u, v);
  const toScreen = (x: number, y: number): [number, number] | null => {
    const p = outputPoint(mapping, x, y);
    return p ? [p[0] * display.width, p[1] * display.height] : null;
  };
  const at = (event: ReactPointerEvent): [number, number] => {
    const box = boxRef.current!.getBoundingClientRect();
    return [(event.clientX - box.left) / Math.max(1, box.width), (event.clientY - box.top) / Math.max(1, box.height)];
  };
  /** The pointer, in the photograph's pixels. */
  const sourcePx = (event: ReactPointerEvent): [number, number] => {
    const [u, v] = at(event);
    const [x, y] = toSource(u, v);
    return [x * W, y * H];
  };
  const round = (v: number) => Number(v.toFixed(4));

  const painting = creating?.kind === 'brush' || (!creating && part?.kind === 'brush');
  const picking = creating ? creating.kind === 'colour' || creating.kind === 'brightness' : part?.kind === 'colour' || part?.kind === 'brightness';
  const making = creating?.kind === 'linear' || creating?.kind === 'radial' || creating?.kind === 'lasso' || creating?.kind === 'object';

  // ---------------------------------------------------------------- pointer

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (picking) {
      const [u, v] = at(event);
      onPick(u, v, event.shiftKey);
      return;
    }
    const [px, py] = sourcePx(event);
    const point = [px / W, py / H] as [number, number];
    if (creating?.kind === 'linear') {
      const made: LinearPart = { id: newId(), kind: 'linear', mode: creating.mode, x0: round(point[0]), y0: round(point[1]), x1: round(point[0]), y1: round(point[1] + 0.2) };
      drag.current = { what: 'linear', from: [px, py], part: made };
    } else if (creating?.kind === 'radial') {
      const made: RadialPart = { id: newId(), kind: 'radial', mode: creating.mode, cx: round(point[0]), cy: round(point[1]), rx: 0.15, ry: 0.15, angle: 0, feather: 50 };
      drag.current = { what: 'radial', from: [px, py], part: made, shift: event.shiftKey };
    } else if (creating?.kind === 'object') {
      drag.current = { what: 'object', mode: creating.mode, from: point, to: point };
      setBoxDraft([point, point]);
    } else if (creating?.kind === 'lasso') {
      drag.current = { what: 'lasso', mode: creating.mode, points: [point[0], point[1]], last: [event.clientX, event.clientY] };
      const [u, v] = at(event);
      setTrail([[u * display.width, v * display.height]]);
    } else if (painting) {
      const base: BrushPart = !creating && part?.kind === 'brush' ? part : { id: newId(), kind: 'brush', mode: creating?.mode ?? 'add', strokes: [] };
      const stroke: Stroke = {
        size: brush.size,
        feather: brush.feather,
        flow: brush.flow,
        erase: brush.erase || event.altKey,
        ...(brush.density < 100 ? { density: brush.density } : {}),
        ...(brush.auto ? { auto: true as const } : {}),
        points: '',
      };
      const points = [point[0], point[1]];
      drag.current = { what: 'brush', part: base, stroke, points, last: [event.clientX, event.clientY] };
      onShape(withStroke(base, stroke, points), 'draft');
    } else {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const grab = (what: 'start' | 'end' | 'line' | 'centre' | 'rx' | 'ry' | 'shift') => (event: ReactPointerEvent<SVGElement>) => {
    if (event.button !== 0 || !part || (part.kind !== 'linear' && part.kind !== 'radial' && part.kind !== 'lasso')) return;
    event.stopPropagation();
    const from = sourcePx(event as unknown as ReactPointerEvent);
    drag.current =
      part.kind === 'lasso' ? { what: 'shift', part, from } : part.kind === 'linear' ? { what: what as 'start', part, from } : { what: what as 'centre', part, from };
    boxRef.current?.setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const [u, v] = at(event);
    setCursor([u * display.width, v * display.height]);
    setErasing(event.altKey);
    const d = drag.current;
    if (!d || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const [px, py] = sourcePx(event);
    const x = round(px / W);
    const y = round(py / H);
    switch (d.what) {
      case 'linear':
        onShape({ ...d.part, x1: x, y1: y }, 'draft');
        d.part = { ...d.part, x1: x, y1: y };
        return;
      case 'radial': {
        let rx = Math.max(0.005, Math.abs(px - d.from[0]) / long);
        let ry = Math.max(0.005, Math.abs(py - d.from[1]) / long);
        if (event.shiftKey) rx = ry = Math.max(rx, ry);
        d.part = { ...d.part, rx: round(rx), ry: round(ry) };
        onShape(d.part, 'draft');
        return;
      }
      case 'lasso': {
        if (Math.hypot(event.clientX - d.last[0], event.clientY - d.last[1]) < 3) return;
        d.last = [event.clientX, event.clientY];
        d.points.push(px / W, py / H);
        setTrail((points) => [...(points ?? []), [u * display.width, v * display.height]]);
        return;
      }
      case 'object':
        d.to = [px / W, py / H];
        setBoxDraft([d.from, d.to]);
        return;
      case 'shift':
        onShape(movedLasso(d.part, (px - d.from[0]) / W, (py - d.from[1]) / H), 'draft');
        return;
      case 'brush': {
        const r = Math.max(1, d.stroke.size * long * scale);
        if (Math.hypot(event.clientX - d.last[0], event.clientY - d.last[1]) < Math.max(2, r * 0.15)) return;
        d.last = [event.clientX, event.clientY];
        d.points.push(px / W, py / H);
        if (d.points.length / 2 >= STROKE_POINTS) {
          // A long stroke carries on as a new one from where it got to.
          d.part = withStroke(d.part, d.stroke, d.points);
          d.points = d.points.slice(-2);
        }
        onShape(withStroke(d.part, d.stroke, d.points), 'draft');
        return;
      }
      case 'start':
      case 'end':
      case 'line': {
        const dx = x - round(d.from[0] / W);
        const dy = y - round(d.from[1] / H);
        const p = d.part;
        const next =
          d.what === 'start'
            ? { ...p, x0: x, y0: y }
            : d.what === 'end'
              ? { ...p, x1: x, y1: y }
              : { ...p, x0: round(p.x0 + dx), y0: round(p.y0 + dy), x1: round(p.x1 + dx), y1: round(p.y1 + dy) };
        onShape(next, 'draft');
        return;
      }
      case 'centre':
      case 'rx':
      case 'ry': {
        const p = d.part;
        if (d.what === 'centre') {
          onShape({ ...p, cx: round(p.cx + (px - d.from[0]) / W), cy: round(p.cy + (py - d.from[1]) / H) }, 'draft');
          return;
        }
        const ox = px - p.cx * W;
        const oy = py - p.cy * H;
        if (d.what === 'rx') {
          const angle = Math.atan2(oy, ox);
          onShape({ ...p, rx: round(Math.max(0.005, Math.hypot(ox, oy) / long)), angle: round(event.shiftKey ? p.angle : angle) }, 'draft');
        } else {
          const across = Math.abs(-Math.sin(p.angle) * ox + Math.cos(p.angle) * oy);
          onShape({ ...p, ry: round(Math.max(0.005, across / long)) }, 'draft');
        }
        return;
      }
    }
  };

  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (d.what === 'linear') {
      const { part: p } = d;
      // A click rather than a drag: a fade down a fifth of the photo from there.
      const short = Math.hypot((p.x1 - p.x0) * W, (p.y1 - p.y0) * H) < 4 / Math.max(1e-6, scale);
      onShape(short ? { ...p, x1: p.x0, y1: round(p.y0 + 0.2) } : p, 'commit');
    } else if (d.what === 'radial') {
      const { part: p } = d;
      const short = Math.max(p.rx, p.ry) * long * scale < 4;
      onShape(short ? { ...p, rx: 0.15, ry: 0.15 } : p, 'commit');
    } else if (d.what === 'brush') {
      onShape(withStroke(d.part, d.stroke, d.points), 'commit');
    } else if (d.what === 'object') {
      setBoxDraft(null);
      // Too small a box (a click) holds nothing to find.
      const box = boxFrom([...d.from, ...d.to]);
      const big = box && (box[2] - box[0]) * W * scale >= 8 && (box[3] - box[1]) * H * scale >= 8;
      if (box && big) onShape({ id: newId(), kind: 'object', mode: d.mode, box } satisfies ObjectPart, 'commit');
    } else if (d.what === 'lasso') {
      setTrail(null);
      const made = lassoFrom(d.points, d.mode, W * scale, H * scale);
      if (made) onShape(made, 'commit');
    } else {
      onShape(currentPart.current ?? d.part, 'commit');
    }
  };


  // ---------------------------------------------------------------- drawing

  const handles: ReactNode[] = [];
  if (part?.kind === 'linear' && !creating) {
    const a = toScreen(part.x0, part.y0);
    const b = toScreen(part.x1, part.y1);
    if (a && b) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.max(1e-6, Math.hypot(dx, dy));
      const nx = (-dy / length) * (display.width + display.height) * 2;
      const ny = (dx / length) * (display.width + display.height) * 2;
      const line = (c: [number, number], key: string, dashed: boolean, grabWhat?: 'line') => (
        <g key={key}>
          <line x1={c[0] - nx} y1={c[1] - ny} x2={c[0] + nx} y2={c[1] + ny} stroke="black" strokeOpacity={0.5} strokeWidth={3} />
          <line x1={c[0] - nx} y1={c[1] - ny} x2={c[0] + nx} y2={c[1] + ny} stroke="white" strokeWidth={1.25} strokeDasharray={dashed ? '5 5' : undefined} />
          {grabWhat && (
            <line x1={c[0] - nx} y1={c[1] - ny} x2={c[0] + nx} y2={c[1] + ny} stroke="transparent" strokeWidth={14} className="cursor-move" onPointerDown={grab(grabWhat)} />
          )}
        </g>
      );
      handles.push(line(a, 'a', false), line([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'mid', true, 'line'), line(b, 'b', false));
      handles.push(<line key="axis" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="white" strokeOpacity={0.6} strokeWidth={1} />);
      handles.push(<Knob key="start" at={a} onPointerDown={grab('start')} label="Where it is full" />);
      handles.push(<Knob key="end" at={b} onPointerDown={grab('end')} label="Where it fades out" hollow />);
    }
  }
  if (part?.kind === 'radial' && !creating) {
    const ring = (factor: number) => {
      const points: string[] = [];
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * TWO_PI;
        const lx = Math.cos(t) * part.rx * long * factor;
        const ly = Math.sin(t) * part.ry * long * factor;
        const sx = part.cx * W + lx * Math.cos(part.angle) - ly * Math.sin(part.angle);
        const sy = part.cy * H + lx * Math.sin(part.angle) + ly * Math.cos(part.angle);
        const p = toScreen(sx / W, sy / H);
        if (p) points.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
      }
      return points.join(' ');
    };
    const onRing = (t: number): [number, number] | null => {
      const lx = Math.cos(t) * part.rx * long;
      const ly = Math.sin(t) * part.ry * long;
      return toScreen((part.cx * W + lx * Math.cos(part.angle) - ly * Math.sin(part.angle)) / W, (part.cy * H + lx * Math.sin(part.angle) + ly * Math.cos(part.angle)) / H);
    };
    const inner = Math.max(0.001, 1 - part.feather / 100);
    handles.push(
      <g key="rings">
        <polyline points={ring(1)} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />
        <polyline points={ring(1)} fill="none" stroke="white" strokeWidth={1.25} />
        <polyline points={ring(inner)} fill="none" stroke="white" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="4 4" />
      </g>,
    );
    const centre = toScreen(part.cx, part.cy);
    const rx = onRing(0);
    const ry = onRing(Math.PI / 2);
    if (centre) handles.push(<Knob key="centre" at={centre} onPointerDown={grab('centre')} label="Move" />);
    if (rx) handles.push(<Knob key="rx" at={rx} onPointerDown={grab('rx')} label="Width and turn (Shift keeps the turn)" hollow />);
    if (ry) handles.push(<Knob key="ry" at={ry} onPointerDown={grab('ry')} label="Height" hollow />);
  }

  if (part?.kind === 'lasso' && !creating) {
    const points = unpackPoints(part.points);
    const step = Math.max(2, Math.floor(points.length / 2 / 600) * 2);
    const outline: string[] = [];
    for (let i = 0; i + 1 < points.length; i += step) {
      const p = toScreen(points[i], points[i + 1]);
      if (p) outline.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
    }
    const shape = outline.join(' ');
    handles.push(
      <g key="lasso">
        <polygon points={shape} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />
        <polygon points={shape} fill="transparent" stroke="white" strokeWidth={1.25} className="cursor-move" onPointerDown={grab('shift')}>
          <title>Drag to move</title>
        </polygon>
      </g>,
    );
  }

  // An object's box: being drawn, or the chosen object's, which stays where it was drawn.
  const outlined = boxDraft ?? (part?.kind === 'object' && !creating ? ([[part.box[0], part.box[1]], [part.box[2], part.box[3]]] as [[number, number], [number, number]]) : null);
  let boxOutline: string | null = null;
  if (outlined) {
    const [[ax, ay], [bx, by]] = outlined;
    const corners = [toScreen(ax, ay), toScreen(bx, ay), toScreen(bx, by), toScreen(ax, by)];
    if (corners.every(Boolean)) boxOutline = corners.map((p) => `${p![0].toFixed(1)},${p![1].toFixed(1)}`).join(' ');
  }

  const brushRadius = Math.max(2, brush.size * long * scale);
  const active = painting || picking || making || handles.length > 0;

  return (
    <div
      ref={boxRef}
      className={cn(
        'absolute inset-0 touch-none select-none overflow-hidden',
        !active && 'pointer-events-none',
        painting ? 'cursor-none' : picking || making ? 'cursor-crosshair' : undefined,
      )}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => setCursor(null)}
    >
      <svg className="absolute inset-0 size-full" aria-hidden>
        {!pinsHidden && handles}
        {boxOutline && (
          <g pointerEvents="none">
            <polygon points={boxOutline} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />
            <polygon points={boxOutline} fill={boxDraft ? 'white' : 'none'} fillOpacity={0.1} stroke="white" strokeWidth={1.25} strokeDasharray="6 4" />
          </g>
        )}
        {trail && trail.length > 1 && (
          <g pointerEvents="none">
            <polyline points={trail.map((p) => p.join(',')).join(' ')} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />
            <polyline points={trail.map((p) => p.join(',')).join(' ')} fill="white" fillOpacity={0.12} stroke="white" strokeWidth={1.25} strokeDasharray="5 4" />
          </g>
        )}
        {painting && cursor && (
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
            {brush.auto && <circle cx={cursor[0]} cy={cursor[1]} r={2.5} fill="white" stroke="black" strokeOpacity={0.6} />}
            {(brush.erase || erasing) && <line x1={cursor[0] - 5} y1={cursor[1]} x2={cursor[0] + 5} y2={cursor[1]} stroke="white" strokeWidth={1.5} />}
            {!(brush.erase || erasing) && (
              <path d={`M${cursor[0] - 5} ${cursor[1]}h10M${cursor[0]} ${cursor[1] - 5}v10`} stroke="white" strokeWidth={1.5} />
            )}
          </g>
        )}
      </svg>
    </div>
  );
}

/**
 * A lasso from the points a drag went through, closed back to its start;
 * null for a drag too small to hold anything (`width` × `height` is the
 * photo on screen, in pixels).
 */
function lassoFrom(points: number[], mode: PartMode, width: number, height: number): LassoPart | null {
  let kept = points;
  // Long outlines keep every other point until they fit what a part may hold.
  while (kept.length / 2 > STROKE_POINTS) kept = kept.filter((_, i) => i % 4 < 2);
  if (kept.length < 6) return null;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < kept.length; i += 2) {
    left = Math.min(left, kept[i]);
    right = Math.max(right, kept[i]);
    top = Math.min(top, kept[i + 1]);
    bottom = Math.max(bottom, kept[i + 1]);
  }
  if ((right - left) * width < 6 || (bottom - top) * height < 6) return null;
  return { id: newId(), kind: 'lasso', mode, points: packPoints(kept), feather: LASSO_DEFAULTS.feather };
}

/** `part` with one more stroke, whose points so far are `points`. */
function withStroke(part: BrushPart, stroke: Stroke, points: readonly number[]): BrushPart {
  return { ...part, strokes: [...part.strokes, { ...stroke, points: packPoints(points) }] };
}

function Knob({ at, onPointerDown, label, hollow }: { at: [number, number]; onPointerDown: (event: ReactPointerEvent<SVGElement>) => void; label: string; hollow?: boolean }) {
  return (
    <g className="cursor-grab" onPointerDown={onPointerDown}>
      <title>{label}</title>
      <circle cx={at[0]} cy={at[1]} r={12} fill="transparent" />
      <circle cx={at[0]} cy={at[1]} r={6} fill={hollow ? '#161616' : '#FFFFFF'} stroke={hollow ? '#FFFFFF' : '#161616'} strokeWidth={2} />
    </g>
  );
}

