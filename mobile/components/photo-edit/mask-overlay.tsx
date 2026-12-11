/**
 * What the Masks tab draws over the photo (board 193): the chosen part's
 * handles, the brush, and the touches that make or change a part. The
 * computer's web/src/components/editor/mask-overlay.tsx, for fingers.
 *
 * Parts live in the original photograph's coordinates; the picture on screen
 * is that photograph cropped, turned and warped. Every point goes through the
 * mapping the engine draws with, so a handle sits on what it moves.
 */
import { Fragment, useMemo, useRef, useState, type ReactElement } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Polygon, Polyline } from 'react-native-svg';
import { outputPoint, outputSize, sourceMapping, sourcePoint, warpFrom, type Geometry } from '@/src/lib/photo-edit/geometry';
import {
  LASSO_DEFAULTS,
  movedLasso,
  newId,
  packPoints,
  unpackPoints,
  type BrushPart,
  type LassoPart,
  type LinearPart,
  type MadeKind,
  type MaskPart,
  type PartMode,
  type RadialPart,
  type Stroke,
} from '@/src/lib/photo-edit/masks';
import type { LensWarp } from '@/src/lib/photo-edit/lens';
import type { CrsSettings } from '@/src/lib/photo-edit/recipe';
import { EDITOR } from './theme';

/** A part being made: what it is, and whether it adds or takes away. Objects are boxed on the computer. */
export interface Creating {
  kind: Exclude<MadeKind, 'object'>;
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
/** How near a finger has to land to take a handle, in points. */
const REACH = 30;
const TWO_PI = Math.PI * 2;

type Drag =
  | { what: 'linear'; from: [number, number]; part: LinearPart }
  | { what: 'radial'; from: [number, number]; part: RadialPart }
  | { what: 'brush'; part: BrushPart; stroke: Stroke; points: number[]; last: [number, number] }
  | { what: 'lasso'; mode: PartMode; points: number[]; last: [number, number] }
  | { what: 'shift'; part: LassoPart; from: [number, number] }
  | { what: 'start' | 'end' | 'line'; part: LinearPart; from: [number, number] }
  | { what: 'centre' | 'rx' | 'ry'; part: RadialPart; from: [number, number] };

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
  /** A part made or moved: drafts while the finger is down, a commit when it lifts. */
  onShape: (part: MaskPart, phase: 'draft' | 'commit') => void;
  /** A tap on the photo for a colour or brightness range, at 0–1 of the picture. */
  onPick: (u: number, v: number) => void;
}) {
  const W = original.width;
  const H = original.height;
  const long = Math.max(W, H);
  const mapping = useMemo(() => sourceMapping(geometry, warpFrom(crs), W, H, lens), [geometry, crs, W, H, lens]);
  // Screen points to one of the photograph's pixels: the crop's scale, near enough under a warp.
  const scale = display.width / outputSize(geometry, W, H).width;
  const [finger, setFinger] = useState<[number, number] | null>(null);
  // A lasso being drawn, on screen.
  const [trail, setTrail] = useState<[number, number][] | null>(null);

  const toScreen = (x: number, y: number): [number, number] | null => {
    const p = outputPoint(mapping, x, y);
    return p ? [p[0] * display.width, p[1] * display.height] : null;
  };
  const round = (v: number) => Number(v.toFixed(4));

  const painting = creating?.kind === 'brush' || (!creating && part?.kind === 'brush');
  const picking = creating ? creating.kind === 'colour' || creating.kind === 'brightness' : part?.kind === 'colour' || part?.kind === 'brightness';
  const making = creating?.kind === 'linear' || creating?.kind === 'radial' || creating?.kind === 'lasso';

  // ---------------------------------------------------------------- handles

  const linearAt = part?.kind === 'linear' && !creating ? { a: toScreen(part.x0, part.y0), b: toScreen(part.x1, part.y1) } : null;
  const onRing = (p: RadialPart, t: number, factor = 1): [number, number] | null => {
    const lx = Math.cos(t) * p.rx * long * factor;
    const ly = Math.sin(t) * p.ry * long * factor;
    return toScreen((p.cx * W + lx * Math.cos(p.angle) - ly * Math.sin(p.angle)) / W, (p.cy * H + lx * Math.sin(p.angle) + ly * Math.cos(p.angle)) / H);
  };
  const radialAt = part?.kind === 'radial' && !creating ? { centre: toScreen(part.cx, part.cy), rx: onRing(part, 0), ry: onRing(part, Math.PI / 2) } : null;

  // ---------------------------------------------------------------- touch

  const latest = useRef({ mapping, W, H, long, scale, display, part, creating, brush, painting, picking, linearAt, radialAt, onShape, onPick, toScreen });
  latest.current = { mapping, W, H, long, scale, display, part, creating, brush, painting, picking, linearAt, radialAt, onShape, onPick, toScreen };
  const drag = useRef<Drag | null>(null);
  // The part as last drafted, for a handle drag's commit.
  const drafted = useRef<MaskPart | null>(null);

  const gesture = useMemo(() => {
    /** A touch, in the photograph's pixels. */
    const sourcePx = (x: number, y: number): [number, number] => {
      const { mapping: m, display: d, W: w, H: h } = latest.current;
      const [sx, sy] = sourcePoint(m, x / Math.max(1, d.width), y / Math.max(1, d.height));
      return [sx * w, sy * h];
    };
    const shape = (next: MaskPart) => {
      drafted.current = next;
      latest.current.onShape(next, 'draft');
    };

    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(12)
      .onEnd((event, success) => {
        const { picking: picks, display: d } = latest.current;
        if (success && picks) latest.current.onPick(event.x / Math.max(1, d.width), event.y / Math.max(1, d.height));
      });

    const pan = Gesture.Pan()
      .runOnJS(true)
      .minDistance(0)
      .onBegin((event) => {
        const { part: chosen, creating: made, brush: b, painting: paints, picking: picks, linearAt: line, radialAt: ring, W: w, H: h } = latest.current;
        drag.current = null;
        drafted.current = null;
        if (picks) return;
        const [px, py] = sourcePx(event.x, event.y);
        const point: [number, number] = [px / w, py / h];
        /** The handle closest to the finger, if any is within reach. */
        const nearest = <K extends string>(handles: Record<K, [number, number] | null | undefined>): K | null => {
          let best: K | null = null;
          let bestDistance = REACH;
          for (const key of Object.keys(handles) as K[]) {
            const at = handles[key];
            if (!at) continue;
            const distance = Math.hypot(event.x - at[0], event.y - at[1]);
            if (distance <= bestDistance) {
              best = key;
              bestDistance = distance;
            }
          }
          return best;
        };
        if (made?.kind === 'linear') {
          const p: LinearPart = { id: newId(), kind: 'linear', mode: made.mode, x0: round(point[0]), y0: round(point[1]), x1: round(point[0]), y1: round(point[1] + 0.2) };
          drag.current = { what: 'linear', from: [px, py], part: p };
        } else if (made?.kind === 'radial') {
          const p: RadialPart = { id: newId(), kind: 'radial', mode: made.mode, cx: round(point[0]), cy: round(point[1]), rx: 0.15, ry: 0.15, angle: 0, feather: 50 };
          drag.current = { what: 'radial', from: [px, py], part: p };
        } else if (made?.kind === 'lasso') {
          drag.current = { what: 'lasso', mode: made.mode, points: [point[0], point[1]], last: [event.x, event.y] };
          setTrail([[event.x, event.y]]);
        } else if (paints) {
          const base: BrushPart = !made && chosen?.kind === 'brush' ? chosen : { id: newId(), kind: 'brush', mode: made?.mode ?? 'add', strokes: [] };
          const stroke: Stroke = {
            size: b.size,
            feather: b.feather,
            flow: b.flow,
            erase: b.erase,
            ...(b.density < 100 ? { density: b.density } : {}),
            ...(b.auto ? { auto: true as const } : {}),
            points: '',
          };
          const points = [round(point[0]), round(point[1])];
          drag.current = { what: 'brush', part: base, stroke, points, last: [event.x, event.y] };
          setFinger([event.x, event.y]);
          shape(withStroke(base, stroke, points));
        } else if (chosen?.kind === 'linear' && line?.a && line.b) {
          const midway: [number, number] = [(line.a[0] + line.b[0]) / 2, (line.a[1] + line.b[1]) / 2];
          // Across the middle line, anywhere along it.
          const dx = line.b[0] - line.a[0];
          const dy = line.b[1] - line.a[1];
          const length = Math.max(1e-6, Math.hypot(dx, dy));
          const offLine = Math.abs(((event.x - midway[0]) * dx + (event.y - midway[1]) * dy) / length);
          const what = nearest({ start: line.a, end: line.b }) ?? (offLine <= REACH ? 'line' : null);
          if (what) drag.current = { what, part: chosen, from: [px, py] };
        } else if (chosen?.kind === 'lasso') {
          // Anywhere inside the outline, or a finger's reach from it, moves it.
          if (insideLasso(chosen, point[0], point[1]) || nearLasso(chosen, event.x, event.y, latest.current.toScreen)) drag.current = { what: 'shift', part: chosen, from: [px, py] };
        } else if (chosen?.kind === 'radial' && ring) {
          // The nearest dot wins: on a small oval the size dots sit within a finger of the middle.
          const what = nearest({ centre: ring.centre, rx: ring.rx, ry: ring.ry }) ?? (insideRing(chosen, px, py, w, h, latest.current.long) ? 'centre' : null);
          if (what) drag.current = { what, part: chosen, from: [px, py] };
        }
      })
      .onUpdate((event) => {
        const d = drag.current;
        if (!d) return;
        const { W: w, H: h, long: l, scale: s } = latest.current;
        const [px, py] = sourcePx(event.x, event.y);
        const x = round(px / w);
        const y = round(py / h);
        switch (d.what) {
          case 'linear':
            d.part = { ...d.part, x1: x, y1: y };
            shape(d.part);
            return;
          case 'radial':
            d.part = { ...d.part, rx: round(Math.max(0.005, Math.abs(px - d.from[0]) / l)), ry: round(Math.max(0.005, Math.abs(py - d.from[1]) / l)) };
            shape(d.part);
            return;
          case 'lasso':
            if (Math.hypot(event.x - d.last[0], event.y - d.last[1]) < 3) return;
            d.last = [event.x, event.y];
            d.points.push(px / w, py / h);
            setTrail((points) => [...(points ?? []), [event.x, event.y]]);
            return;
          case 'shift':
            shape(movedLasso(d.part, (px - d.from[0]) / w, (py - d.from[1]) / h));
            return;
          case 'brush': {
            setFinger([event.x, event.y]);
            const r = Math.max(1, d.stroke.size * l * s);
            if (Math.hypot(event.x - d.last[0], event.y - d.last[1]) < Math.max(2, r * 0.15)) return;
            d.last = [event.x, event.y];
            d.points.push(x, y);
            if (d.points.length / 2 >= STROKE_POINTS) {
              // A long stroke carries on as a new one from where it got to.
              d.part = withStroke(d.part, d.stroke, d.points);
              d.points = d.points.slice(-2);
            }
            shape(withStroke(d.part, d.stroke, d.points));
            return;
          }
          case 'start':
          case 'end':
          case 'line': {
            const dx = (px - d.from[0]) / w;
            const dy = (py - d.from[1]) / h;
            const p = d.part;
            shape(
              d.what === 'start'
                ? { ...p, x0: x, y0: y }
                : d.what === 'end'
                  ? { ...p, x1: x, y1: y }
                  : { ...p, x0: round(p.x0 + dx), y0: round(p.y0 + dy), x1: round(p.x1 + dx), y1: round(p.y1 + dy) },
            );
            return;
          }
          case 'centre':
          case 'rx':
          case 'ry': {
            const p = d.part;
            if (d.what === 'centre') {
              shape({ ...p, cx: round(p.cx + (px - d.from[0]) / w), cy: round(p.cy + (py - d.from[1]) / h) });
              return;
            }
            const ox = px - p.cx * w;
            const oy = py - p.cy * h;
            if (d.what === 'rx') {
              shape({ ...p, rx: round(Math.max(0.005, Math.hypot(ox, oy) / l)), angle: round(Math.atan2(oy, ox)) });
            } else {
              const across = Math.abs(-Math.sin(p.angle) * ox + Math.cos(p.angle) * oy);
              shape({ ...p, ry: round(Math.max(0.005, across / l)) });
            }
            return;
          }
        }
      })
      .onFinalize(() => {
        const d = drag.current;
        drag.current = null;
        setFinger(null);
        if (!d) return;
        const { W: w, H: h, long: l, scale: s, onShape: commit } = latest.current;
        if (d.what === 'linear') {
          const p = d.part;
          // A tap rather than a drag: a fade down a fifth of the photo from there.
          const short = Math.hypot((p.x1 - p.x0) * w, (p.y1 - p.y0) * h) * s < 12;
          commit(short ? { ...p, x1: p.x0, y1: round(p.y0 + 0.2) } : p, 'commit');
        } else if (d.what === 'radial') {
          const p = d.part;
          const short = Math.max(p.rx, p.ry) * l * s < 12;
          commit(short ? { ...p, rx: 0.15, ry: 0.15 } : p, 'commit');
        } else if (d.what === 'brush') {
          commit(withStroke(d.part, d.stroke, d.points), 'commit');
        } else if (d.what === 'lasso') {
          setTrail(null);
          const made = lassoFrom(d.points, d.mode, w * s, h * s);
          if (made) commit(made, 'commit');
        } else if (drafted.current) {
          commit(drafted.current, 'commit');
        }
      });
    return Gesture.Exclusive(pan, tap);
  }, []);

  // ---------------------------------------------------------------- drawing

  const lines: ReactElement[] = [];
  if (linearAt?.a && linearAt.b) {
    const { a, b } = linearAt;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.max(1e-6, Math.hypot(dx, dy));
    const nx = (-dy / length) * (display.width + display.height) * 2;
    const ny = (dx / length) * (display.width + display.height) * 2;
    const across = (c: [number, number], key: string, dashed: boolean) => (
      <Fragment key={key}>
        <Line x1={c[0] - nx} y1={c[1] - ny} x2={c[0] + nx} y2={c[1] + ny} stroke="black" strokeOpacity={0.5} strokeWidth={3} />
        <Line x1={c[0] - nx} y1={c[1] - ny} x2={c[0] + nx} y2={c[1] + ny} stroke="white" strokeWidth={1.25} strokeDasharray={dashed ? '5 5' : undefined} />
      </Fragment>
    );
    lines.push(across(a, 'a', false), across([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 'mid', true), across(b, 'b', false));
    lines.push(<Line key="axis" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="white" strokeOpacity={0.6} strokeWidth={1} />);
    lines.push(<Knob key="start" at={a} />, <Knob key="end" at={b} sizing />);
  }
  if (part?.kind === 'radial' && radialAt) {
    const ring = (factor: number) => {
      const points: string[] = [];
      for (let i = 0; i <= 64; i++) {
        const p = onRing(part, (i / 64) * TWO_PI, factor);
        if (p) points.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
      }
      return points.join(' ');
    };
    const inner = Math.max(0.001, 1 - part.feather / 100);
    lines.push(
      <Polyline key="ring-shadow" points={ring(1)} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />,
      <Polyline key="ring" points={ring(1)} fill="none" stroke="white" strokeWidth={1.5} />,
      <Polyline key="inner" points={ring(inner)} fill="none" stroke="white" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="4 4" />,
    );
    if (radialAt.centre) lines.push(<Knob key="centre" at={radialAt.centre} />);
    if (radialAt.rx) lines.push(<Knob key="rx" at={radialAt.rx} sizing />);
    if (radialAt.ry) lines.push(<Knob key="ry" at={radialAt.ry} sizing />);
  }
  if (part?.kind === 'lasso' && !creating) {
    const points = unpackPoints(part.points);
    const step = Math.max(2, Math.floor(points.length / 2 / 400) * 2);
    const outline: string[] = [];
    for (let i = 0; i + 1 < points.length; i += step) {
      const p = toScreen(points[i], points[i + 1]);
      if (p) outline.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
    }
    const shape = outline.join(' ');
    lines.push(
      <Polygon key="lasso-shadow" points={shape} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />,
      <Polygon key="lasso" points={shape} fill="none" stroke="white" strokeWidth={1.5} />,
    );
  }
  if (trail && trail.length > 1) {
    const shape = trail.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    lines.push(
      <Polyline key="trail-shadow" points={shape} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={3} />,
      <Polyline key="trail" points={shape} fill="white" fillOpacity={0.12} stroke="white" strokeWidth={1.5} strokeDasharray="5 4" />,
    );
  }
  const brushRadius = Math.max(4, brush.size * long * scale);
  const active = painting || picking || making || lines.length > 0;

  return (
    <GestureDetector gesture={gesture}>
      <View
        pointerEvents={active ? 'auto' : 'none'}
        style={{ position: 'absolute', left: 0, top: 0, width: display.width, height: display.height, overflow: 'hidden' }}
      >
        <Svg width={display.width} height={display.height} pointerEvents="none">
          {lines}
          {painting && finger && (
            <>
              <Circle cx={finger[0]} cy={finger[1]} r={brushRadius} fill="none" stroke="black" strokeOpacity={0.55} strokeWidth={3} />
              <Circle cx={finger[0]} cy={finger[1]} r={brushRadius} fill="none" stroke="white" strokeWidth={1.5} />
              <Circle
                cx={finger[0]}
                cy={finger[1]}
                r={brushRadius * Math.max(0.05, 1 - brush.feather / 100)}
                fill="none"
                stroke="white"
                strokeOpacity={0.6}
                strokeDasharray="3 3"
              />
            </>
          )}
        </Svg>
      </View>
    </GestureDetector>
  );
}

/** Whether a point (0–1 of the photograph) is inside a lasso's outline. */
function insideLasso(part: LassoPart, x: number, y: number): boolean {
  const p = unpackPoints(part.points);
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  }
  return inside;
}

/** Whether a touch on screen is within a finger's reach of a lasso's outline. */
function nearLasso(part: LassoPart, x: number, y: number, toScreen: (x: number, y: number) => [number, number] | null): boolean {
  const p = unpackPoints(part.points);
  for (let i = 0; i + 1 < p.length; i += 2) {
    const at = toScreen(p[i], p[i + 1]);
    if (at && Math.hypot(at[0] - x, at[1] - y) <= REACH) return true;
  }
  return false;
}

/**
 * A lasso from the points a drag went through, closed back to its start;
 * null for a drag too small to hold anything (`width` × `height` is the
 * photo on screen, in points).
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
  if ((right - left) * width < 12 || (bottom - top) * height < 12) return null;
  return { id: newId(), kind: 'lasso', mode, points: packPoints(kept), feather: LASSO_DEFAULTS.feather };
}

/** Whether a photograph pixel is inside a radial part's ring. */
function insideRing(p: RadialPart, px: number, py: number, width: number, height: number, long: number): boolean {
  const ox = px - p.cx * width;
  const oy = py - p.cy * height;
  const lx = ox * Math.cos(p.angle) + oy * Math.sin(p.angle);
  const ly = -ox * Math.sin(p.angle) + oy * Math.cos(p.angle);
  const rx = Math.max(1e-6, p.rx * long);
  const ry = Math.max(1e-6, p.ry * long);
  return (lx / rx) ** 2 + (ly / ry) ** 2 <= 1;
}

/** `part` with one more stroke, whose points so far are `points`. */
function withStroke(part: BrushPart, stroke: Stroke, points: readonly number[]): BrushPart {
  return { ...part, strokes: [...part.strokes, { ...stroke, points: packPoints(points) }] };
}

/** A handle: white to move, orange to size (board 193). */
function Knob({ at, sizing = false }: { at: [number, number]; sizing?: boolean }) {
  return sizing ? (
    <Circle cx={at[0]} cy={at[1]} r={6} fill={EDITOR.accent} stroke="#FFFFFF" strokeWidth={2} />
  ) : (
    <Circle cx={at[0]} cy={at[1]} r={7} fill="#FFFFFF" stroke="rgba(0,0,0,0.4)" strokeWidth={2} />
  );
}
