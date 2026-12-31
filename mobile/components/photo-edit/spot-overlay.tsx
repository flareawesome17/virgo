/**
 * What Remove draws over the photo (board 254): the spots, the chosen one's
 * source as a dashed circle, and the finger painting a new one. The
 * computer's remove-overlay.tsx, for fingers.
 *
 * Spots live on the original photograph (0–1, before crop and turn); every
 * point goes through the mapping the engine draws with, and through the
 * zoom (`tile`), so a circle sits on what it covers.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, G, Line, Path, Polyline } from 'react-native-svg';
import { Skia, StrokeCap, StrokeJoin } from '@shopify/react-native-skia';
import { outputPoint, outputSize, sourceMapping, sourcePoint, warpFrom, type Geometry } from '@/src/lib/photo-edit/geometry';
import type { LensWarp } from '@/src/lib/photo-edit/lens';
import type { CrsSettings } from '@/src/lib/photo-edit/recipe';
import { moveSpot, spotPoints, type Spot } from '@/src/lib/photo-edit/spots';

/** How near a finger has to land to take a spot or its source, in points, past its edge. */
const REACH = 16;
/** A spot is taken this near its middle, however small it is drawn. */
const NEAR = 22;
/** Movement under this, in points, is a tap. */
const TAP = 6;

type Drag =
  | { what: 'paint'; points: number[]; trail: [number, number][] }
  | { what: 'spot'; spot: Spot; from: [number, number]; moved: boolean }
  | { what: 'source'; spot: Spot; from: [number, number] };

export function SpotOverlay({
  geometry,
  crs,
  lens = null,
  original,
  display,
  tile,
  spots,
  selected,
  shown,
  size,
  onMake,
  onSelect,
  onSpot,
}: {
  geometry: Geometry;
  crs: CrsSettings;
  lens?: LensWarp | null;
  original: { width: number; height: number };
  display: { width: number; height: number };
  /** The part of the picture on screen when zoomed in (0–1: left, top, width, height). */
  tile: [number, number, number, number];
  spots: readonly Spot[];
  selected: string | null;
  /** Every spot drawn, or only the chosen one. */
  shown: boolean;
  /** The brush's radius for a new spot, a fraction of the photograph's longer side. */
  size: number;
  /** A dot or a stroke painted: its points, 0–1 of the photograph. */
  onMake: (points: number[]) => void;
  onSelect: (id: string | null) => void;
  /** The chosen spot or its source moved: drafts while the finger is down, a commit when it lifts. */
  onSpot: (spot: Spot, phase: 'draft' | 'commit') => void;
}) {
  const W = original.width;
  const H = original.height;
  const long = Math.max(W, H);
  const mapping = useMemo(() => sourceMapping(geometry, warpFrom(crs), W, H, lens), [geometry, crs, W, H, lens]);
  // Screen points per pixel of the photograph, near enough under a warp.
  const scale = display.width / (outputSize(geometry, W, H).width * tile[2]);
  const [trail, setTrail] = useState<[number, number][] | null>(null);

  const toScreen = (x: number, y: number): [number, number] | null => {
    const p = outputPoint(mapping, x, y);
    return p ? [((p[0] - tile[0]) / tile[2]) * display.width, ((p[1] - tile[1]) / tile[3]) * display.height] : null;
  };
  const toSource = (sx: number, sy: number): [number, number] =>
    sourcePoint(mapping, tile[0] + (sx / display.width) * tile[2], tile[1] + (sy / display.height) * tile[3]);
  const radiusOf = (spot: Pick<Spot, 'size'>) => spot.size * long * scale;

  const latest = useRef({ spots, selected, shown, size, toScreen, toSource, radiusOf, onMake, onSelect, onSpot });
  latest.current = { spots, selected, shown, size, toScreen, toSource, radiusOf, onMake, onSelect, onSpot };
  const drag = useRef<Drag | null>(null);
  // While a finger moves, the trail and a moved spot are drawn at most once a
  // frame (board 305); every point is still kept. Whatever waits is dropped
  // before a commit, so nothing lands after it.
  const frame = useRef<number | null>(null);
  const pendingTrail = useRef<[number, number][] | null>(null);
  const pendingSpot = useRef<Spot | null>(null);
  const cancelFrame = useRef(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pendingTrail.current = null;
    pendingSpot.current = null;
  }).current;
  useEffect(() => cancelFrame, [cancelFrame]);

  const gesture = useMemo(() => {
    const flushFrame = () => {
      frame.current = null;
      const trailNow = pendingTrail.current;
      const spotNow = pendingSpot.current;
      pendingTrail.current = null;
      pendingSpot.current = null;
      if (trailNow) setTrail(trailNow);
      if (spotNow) latest.current.onSpot(spotNow, 'draft');
    };
    const nextFrame = () => {
      if (frame.current === null) frame.current = requestAnimationFrame(flushFrame);
    };
    const draftSpot = (spot: Spot) => {
      pendingSpot.current = spot;
      nextFrame();
    };
    return (
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .maxPointers(1)
        // A second finger is a pinch to zoom: whatever this finger began is dropped.
        .onTouchesDown((event) => {
          if (event.numberOfTouches > 1 && drag.current) {
            cancelFrame();
            const was = drag.current;
            if (was.what !== 'paint') latest.current.onSpot(was.spot, 'draft');
            drag.current = null;
            setTrail(null);
          }
        })
        .onBegin((event) => {
          const now = latest.current;
          const at: [number, number] = [event.x, event.y];
          const chosen = now.spots.find((spot) => spot.id === now.selected);
          // The chosen spot's source first: it sits beside the spot and is the smaller target.
          if (chosen) {
            const first = spotPoints(chosen);
            const source = now.toScreen(first[0] + chosen.dx, first[1] + chosen.dy);
            if (source && Math.hypot(source[0] - at[0], source[1] - at[1]) <= now.radiusOf(chosen) + REACH) {
              drag.current = { what: 'source', spot: chosen, from: now.toSource(at[0], at[1]) };
              return;
            }
          }
          const candidates = now.shown ? now.spots : chosen ? [chosen] : [];
          // The top one under the finger; with none there, the nearest one a finger's width away.
          let taken: Spot | null = null;
          let nearest = NEAR;
          for (let i = candidates.length - 1; i >= 0 && nearest > 0; i--) {
            const spot = candidates[i];
            const points = spotPoints(spot);
            for (let j = 0; j < points.length; j += 2) {
              const p = now.toScreen(points[j], points[j + 1]);
              if (!p) continue;
              const away = Math.hypot(p[0] - at[0], p[1] - at[1]);
              if (away <= now.radiusOf(spot) + REACH / 2) {
                taken = spot;
                nearest = 0;
                break;
              }
              if (away <= nearest) {
                taken = spot;
                nearest = away;
              }
            }
          }
          if (taken) {
            drag.current = { what: 'spot', spot: taken, from: now.toSource(at[0], at[1]), moved: false };
            return;
          }
          const [x, y] = now.toSource(at[0], at[1]);
          drag.current = { what: 'paint', points: [x, y], trail: [at] };
          setTrail([at]);
        })
        .onUpdate((event) => {
          const now = drag.current;
          if (!now) return;
          const { toSource } = latest.current;
          const [x, y] = toSource(event.x, event.y);
          if (now.what === 'paint') {
            const last = now.trail[now.trail.length - 1];
            if (Math.hypot(event.x - last[0], event.y - last[1]) < 2) return;
            now.points.push(x, y);
            now.trail.push([event.x, event.y]);
            pendingTrail.current = now.trail.slice();
            nextFrame();
          } else if (now.what === 'spot') {
            if (Math.hypot(event.translationX, event.translationY) < TAP && !now.moved) return;
            now.moved = true;
            draftSpot(moveSpot(now.spot, x - now.from[0], y - now.from[1], true));
          } else {
            const dx = x - now.from[0];
            const dy = y - now.from[1];
            const clamp = (v: number) => Math.max(-1, Math.min(1, v));
            draftSpot({ ...now.spot, dx: Number(clamp(now.spot.dx + dx).toFixed(5)), dy: Number(clamp(now.spot.dy + dy).toFixed(5)) });
          }
        })
        .onFinalize((event) => {
          const now = drag.current;
          drag.current = null;
          cancelFrame();
          setTrail(null);
          if (!now) return;
          const { onMake, onSelect, onSpot, toSource } = latest.current;
          if (now.what === 'paint') {
            const moved = now.trail.length > 1 && Math.hypot(event.translationX ?? 0, event.translationY ?? 0) >= TAP;
            onMake(moved ? now.points : now.points.slice(0, 2));
          } else if (now.what === 'spot') {
            if (!now.moved) onSelect(now.spot.id);
            else {
              const [x, y] = toSource(event.x, event.y);
              onSpot(moveSpot(now.spot, x - now.from[0], y - now.from[1], true), 'commit');
            }
          } else {
            const [x, y] = toSource(event.x, event.y);
            const clamp = (v: number) => Math.max(-1, Math.min(1, v));
            onSpot({ ...now.spot, dx: Number(clamp(now.spot.dx + x - now.from[0]).toFixed(5)), dy: Number(clamp(now.spot.dy + y - now.from[1]).toFixed(5)) }, 'commit');
          }
        })
    );
  }, [cancelFrame]);

  const drawn = shown ? spots : spots.filter((spot) => spot.id === selected);
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityLabel={`Remove: ${spots.length} ${spots.length === 1 ? 'spot' : 'spots'}`}
        accessibilityHint="Paint over a spot to remove it. Drag a spot to move it, or its dashed circle to copy from somewhere else."
        style={{ position: 'absolute', left: 0, top: 0, width: display.width, height: display.height }}
      >
        <Svg width={display.width} height={display.height} pointerEvents="none">
          {drawn.map((spot) => {
            const points = spotPoints(spot);
            const on = spot.id === selected;
            const r = radiusOf(spot);
            const screen = [] as [number, number][];
            for (let i = 0; i < points.length; i += 2) {
              const p = toScreen(points[i], points[i + 1]);
              if (p) screen.push(p);
            }
            if (!screen.length) return null;
            const source = on ? toScreen(points[0] + spot.dx, points[1] + spot.dy) : null;
            const sourceTrail = on
              ? screen.map((_, i) => toScreen(points[i * 2] + spot.dx, points[i * 2 + 1] + spot.dy)).filter((p): p is [number, number] => !!p)
              : [];
            return (
              <G key={spot.id}>
                <SpotShape at={screen} r={r} on={on} />
                {source && (
                  <>
                    <Line x1={screen[0][0]} y1={screen[0][1]} x2={source[0]} y2={source[1]} stroke="black" strokeOpacity={0.5} strokeWidth={3} />
                    <Line x1={screen[0][0]} y1={screen[0][1]} x2={source[0]} y2={source[1]} stroke="#FFFFFF" strokeWidth={1.5} strokeDasharray="5 5" />
                    {sourceTrail.length > 1 ? (
                      <>
                        <Polyline points={sourceTrail.map((p) => p.join(',')).join(' ')} stroke="black" strokeOpacity={0.5} strokeWidth={3} fill="none" />
                        <Polyline points={sourceTrail.map((p) => p.join(',')).join(' ')} stroke="#FFFFFF" strokeWidth={1.5} strokeDasharray="5 5" fill="none" />
                      </>
                    ) : (
                      <>
                        <Circle cx={source[0]} cy={source[1]} r={r} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={4} />
                        <Circle cx={source[0]} cy={source[1]} r={r} fill="none" stroke="#FFFFFF" strokeWidth={2.5} strokeDasharray="6 5" />
                      </>
                    )}
                  </>
                )}
              </G>
            );
          })}
        </Svg>
        {trail && <Trail at={trail} r={size * long * scale} display={display} />}
      </View>
    </GestureDetector>
  );
}

/** The edge of a painted stroke, `r` either side of its line, as an SVG path; null if there is none to draw. */
function strokeEdge(at: readonly [number, number][], r: number): string | null {
  const path = Skia.Path.Make();
  at.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  if (!path.stroke({ width: r * 2, cap: StrokeCap.Round, join: StrokeJoin.Round })) return null;
  // One outline, without the lines inside it where the stroke crosses itself.
  path.simplify();
  return path.toSVGString();
}

/**
 * A spot's edge, over a black one so it shows on a white dress and a bright
 * sky as it does on a dark suit. A stroke is drawn as a dot is, round its
 * edge: a filled band would hide the repair it stands on.
 */
function SpotShape({ at, r, on }: { at: readonly [number, number][]; r: number; on: boolean }) {
  const key = at.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const edge = useMemo(
    () => (at.length > 1 ? strokeEdge(at, r) : null),
    // `at` is a new list on every draw; `key` changes when the stroke does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, r],
  );
  const width = on ? 2.5 : 1.5;
  if (edge) {
    return (
      <>
        <Path d={edge} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={width + 1.5} />
        <Path d={edge} fill="#FFFFFF" fillOpacity={0.08} fillRule="evenodd" stroke="#FFFFFF" strokeWidth={width} />
      </>
    );
  }
  return (
    <>
      <Circle cx={at[0][0]} cy={at[0][1]} r={r} fill="none" stroke="black" strokeOpacity={0.5} strokeWidth={width + 1.5} />
      <Circle cx={at[0][0]} cy={at[0][1]} r={r} fill={on ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'} stroke="#FFFFFF" strokeWidth={width} />
    </>
  );
}

/**
 * What the finger has painted so far, as wide as the brush: a dot at the
 * first touch, then a band. Seen through as one picture, so the black under
 * it shows only round its edge.
 */
function Trail({ at, r, display }: { at: readonly [number, number][]; r: number; display: { width: number; height: number } }) {
  const line = at.map((p) => p.join(',')).join(' ');
  const band = (color: string, width: number) => (
    <Polyline points={line} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  );
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, opacity: 0.5 }}>
      <Svg width={display.width} height={display.height}>
        {at.length > 1 ? (
          <>
            {band('#000000', r * 2 + 3)}
            {band('#FFFFFF', r * 2)}
          </>
        ) : (
          <>
            <Circle cx={at[0][0]} cy={at[0][1]} r={r + 1.5} fill="#000000" />
            <Circle cx={at[0][0]} cy={at[0][1]} r={r} fill="#FFFFFF" />
          </>
        )}
      </Svg>
    </View>
  );
}
