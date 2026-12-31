/**
 * The tone curve in Light (board 249): RGB, or one colour at a time, with
 * points to drag; or Regions, the curve's four sliders, as on the computer.
 *
 * Tap the line to add a point, drag a point to move it, drag one off the top
 * or bottom to take it away; double-tap puts the curve back to a straight line.
 * The curve is the photo's own ToneCurvePV2012 settings, so a curve made on
 * the computer opens here as it was made.
 */
import { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { CURVE_KEYS, cleanCurve, crsCurve, type CurveKey } from '@/src/lib/photo-edit/crs';
import { parametricCurve, parametricFrom, pointCurve } from '@/src/lib/photo-edit/curve';
import type { CrsSettings } from '@/src/lib/photo-edit/recipe';
import { Chip, ChipRow } from './bits';
import type { EditApi } from './edit-api';
import { CrsSlider } from './panels';
import { EDITOR } from './theme';

type Channel = 'RGB' | 'Red' | 'Green' | 'Blue';
const CHANNELS: { channel: Channel; key: CurveKey; colour: string }[] = [
  { channel: 'RGB', key: CURVE_KEYS[0], colour: '#FFFFFF' },
  { channel: 'Red', key: CURVE_KEYS[1], colour: '#FF8A80' },
  { channel: 'Green', key: CURVE_KEYS[2], colour: '#8BE08B' },
  { channel: 'Blue', key: CURVE_KEYS[3], colour: '#8AB4FF' },
];
const HEIGHT = 200;
/** How near a finger has to land to take a point, in points. */
const REACH = 24;
/** How far past the top or bottom a point is dragged to take it away. */
const AWAY = 28;
const MAX_POINTS = 16;
/** The middle of the curve, across. */
const MIDDLE = 128;

/** `crs` with the curve `key` set to `points`, or left out when it's the straight line. */
function withCurve(crs: CrsSettings, key: CurveKey, points: number[]): CrsSettings {
  const next = { ...crs };
  const clean = cleanCurve(points);
  if (clean) next[key] = clean;
  else delete next[key];
  return next;
}

function linePath(fn: (x: number) => number, width: number): string {
  let d = '';
  const samples = 64;
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    const y = Math.min(1, Math.max(0, fn(x)));
    d += `${i === 0 ? 'M' : 'L'}${(x * width).toFixed(1)} ${((1 - y) * HEIGHT).toFixed(1)}`;
  }
  return d;
}

export function CurveSection({ edit }: { edit: EditApi }) {
  const [channel, setChannel] = useState<Channel | 'regions'>('RGB');
  return (
    <View>
      <ChipRow>
        {CHANNELS.map(({ channel: name }) => (
          <Chip key={name} label={name} on={channel === name} onPress={() => setChannel(name)} accessibilityLabel={name === 'RGB' ? 'The curve for all colours' : `The ${name.toLowerCase()} curve`} />
        ))}
        <Chip label="Regions" on={channel === 'regions'} onPress={() => setChannel('regions')} accessibilityLabel="Regions: the curve as four sliders" />
      </ChipRow>
      {channel === 'regions' ? <Regions edit={edit} /> : <PointCurve key={channel} edit={edit} spec={CHANNELS.find((c) => c.channel === channel)!} />}
    </View>
  );
}

function Regions({ edit }: { edit: EditApi }) {
  const [width, setWidth] = useState(0);
  const fn = useMemo(() => parametricCurve(parametricFrom(edit.recipe.crs)), [edit.recipe.crs]);
  return (
    <View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HEIGHT * 0.6 }}>
        {width > 0 && (
          <Svg width={width} height={HEIGHT * 0.6} viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" accessibilityLabel="The curve the regions make">
            <Grid width={width} />
            <Path d={linePath(fn, width)} stroke="#FFFFFF" strokeWidth={2.2} fill="none" />
          </Svg>
        )}
      </View>
      <CrsSlider name="ParametricHighlights" edit={edit} />
      <CrsSlider name="ParametricLights" edit={edit} />
      <CrsSlider name="ParametricDarks" edit={edit} />
      <CrsSlider name="ParametricShadows" edit={edit} />
      <CrsSlider name="ParametricShadowSplit" edit={edit} />
      <CrsSlider name="ParametricMidtoneSplit" edit={edit} />
      <CrsSlider name="ParametricHighlightSplit" edit={edit} />
    </View>
  );
}

function Grid({ width }: { width: number }) {
  return (
    <>
      <Rect x={0.5} y={0.5} width={width - 1} height={HEIGHT - 1} rx={8} fill="#1C1916" stroke="rgba(255,255,255,0.12)" />
      {[0.25, 0.5, 0.75].map((t) => (
        <Line key={`v${t}`} x1={t * width} y1={0} x2={t * width} y2={HEIGHT} stroke="rgba(255,255,255,0.08)" />
      ))}
      {[0.25, 0.5, 0.75].map((t) => (
        <Line key={`h${t}`} x1={0} y1={t * HEIGHT} x2={width} y2={t * HEIGHT} stroke="rgba(255,255,255,0.08)" />
      ))}
      <Line x1={0} y1={HEIGHT} x2={width} y2={0} stroke="rgba(255,255,255,0.22)" strokeDasharray="4 4" />
    </>
  );
}

function PointCurve({ edit, spec }: { edit: EditApi; spec: (typeof CHANNELS)[number] }) {
  const [width, setWidth] = useState(0);
  const points = crsCurve(edit.recipe.crs, spec.key);
  const fn = useMemo(() => pointCurve(points), [points.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  // The point being dragged, and whether it has gone off the edge to be taken away.
  const drag = useRef<{ index: number; points: number[]; away: boolean; moved: boolean } | null>(null);
  // The last tap that moved nothing, for double-tap.
  const lastTap = useRef(0);
  const [away, setAway] = useState<number | null>(null);
  const latest = useRef({ edit, points, width, fn });
  latest.current = { edit, points, width, fn };

  const gesture = useMemo(() => {
    const toCurve = (x: number, y: number) => {
      const w = Math.max(1, latest.current.width);
      return [Math.round(Math.min(255, Math.max(0, (x / w) * 255))), Math.round(Math.min(255, Math.max(0, (1 - y / HEIGHT) * 255)))] as const;
    };
    const draft = (next: number[]) => {
      const { edit: api } = latest.current;
      api.patch({ crs: withCurve(api.recipe.crs, spec.key, next) });
    };
    const reset = () => {
      const { edit: api } = latest.current;
      const crs = { ...api.recipe.crs };
      delete crs[spec.key];
      api.change({ ...api.recipe, crs }, `${spec.channel} curve reset`);
    };
    return Gesture.Pan()
      .runOnJS(true)
      .minDistance(0)
      .onBegin((event) => {
        const { points: now, width: w, fn: line } = latest.current;
        const pts = now.slice();
        // The nearest point within reach.
        let best = -1;
        let bestDistance = REACH;
        for (let i = 0; i < pts.length; i += 2) {
          const d = Math.hypot((pts[i] / 255) * w - event.x, (1 - pts[i + 1] / 255) * HEIGHT - event.y);
          if (d < bestDistance) {
            bestDistance = d;
            best = i / 2;
          }
        }
        if (Date.now() - lastTap.current < 320) {
          drag.current = null;
          return;
        }
        if (best < 0) {
          // On the line: a new point there.
          const [cx] = toCurve(event.x, event.y);
          const onLine = (1 - line(cx / 255)) * HEIGHT;
          if (Math.abs(onLine - event.y) > REACH * 1.5 || pts.length / 2 >= MAX_POINTS) {
            drag.current = null;
            return;
          }
          let at = 0;
          while (at < pts.length && pts[at] < cx) at += 2;
          if (pts[at] === cx) {
            drag.current = null;
            return;
          }
          pts.splice(at, 0, cx, Math.round(line(cx / 255) * 255));
          best = at / 2;
          draft(pts);
        }
        drag.current = { index: best, points: pts, away: false, moved: false };
      })
      .onUpdate((event) => {
        const now = drag.current;
        if (!now) return;
        if (Math.hypot(event.translationX, event.translationY) > 4) now.moved = true;
        const pts = now.points.slice();
        const i = now.index * 2;
        const last = pts.length - 2;
        const [x, y] = toCurve(event.x, event.y);
        const end = i === 0 || i === last;
        const off = !end && (event.y < -AWAY || event.y > HEIGHT + AWAY);
        if (off !== now.away) {
          now.away = off;
          setAway(off ? now.index : null);
        }
        // Ends keep their place across; a middle point stays between its neighbours.
        if (!end) pts[i] = Math.min(pts[i + 2] - 1, Math.max(pts[i - 2] + 1, x));
        pts[i + 1] = y;
        now.points = pts;
        draft(off ? [...pts.slice(0, i), ...pts.slice(i + 2)] : pts);
      })
      .onFinalize(() => {
        const now = drag.current;
        drag.current = null;
        setAway(null);
        // A second quick tap puts the curve back to a straight line.
        const tapped = !now || !now.moved;
        if (tapped && Date.now() - lastTap.current < 320) {
          lastTap.current = 0;
          reset();
          return;
        }
        lastTap.current = tapped ? Date.now() : 0;
        if (now) latest.current.edit.commit(now.away ? `${spec.channel} curve point removed` : `${spec.channel} curve`);
      });
  }, [spec]);

  /**
   * A screen reader can't drag a point, so its adjust actions lift and lower
   * the middle of the curve; Regions has sliders for the rest.
   */
  const liftMiddle = (by: number) => {
    const pts = points.slice();
    const last = pts.length - 2;
    let at = -1;
    for (let i = 2; i < last; i += 2) if (Math.abs(pts[i] - MIDDLE) <= 16 && (at < 0 || Math.abs(pts[i] - MIDDLE) < Math.abs(pts[at] - MIDDLE))) at = i;
    if (at < 0) {
      if (pts.length / 2 >= MAX_POINTS || pts[0] >= MIDDLE || pts[last] <= MIDDLE) return;
      at = 2;
      while (pts[at] < MIDDLE) at += 2;
      pts.splice(at, 0, MIDDLE, Math.round(fn(MIDDLE / 255) * 255));
    }
    const y = Math.min(255, Math.max(0, pts[at + 1] + by));
    if (y === pts[at + 1]) return;
    pts[at + 1] = y;
    edit.patch({ crs: withCurve(edit.recipe.crs, spec.key, pts) });
    edit.commit(`${spec.channel} curve`);
  };

  return (
    <View>
      <GestureDetector gesture={gesture}>
        <View
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${spec.channel} curve, ${points.length / 2} points`}
          accessibilityValue={{ text: `Middle at ${Math.round(fn(MIDDLE / 255) * 100)}%` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => liftMiddle(event.nativeEvent.actionName === 'increment' ? 5 : -5)}
          accessibilityHint="Tap the line to add a point. Drag a point off the top or bottom to remove it. Double-tap to start over."
          style={{ height: HEIGHT }}
        >
          {width > 0 && (
            <Svg width={width} height={HEIGHT}>
              <Grid width={width} />
              <Path d={linePath(fn, width)} stroke={spec.colour} strokeWidth={2.2} fill="none" />
              {Array.from({ length: points.length / 2 }, (_, n) => {
                const x = (points[n * 2] / 255) * width;
                const y = (1 - points[n * 2 + 1] / 255) * HEIGHT;
                const end = n === 0 || n === points.length / 2 - 1;
                return (
                  <Circle
                    key={n}
                    cx={Math.min(width - 6, Math.max(6, x))}
                    cy={Math.min(HEIGHT - 6, Math.max(6, y))}
                    r={end ? 6 : 7}
                    fill={end ? EDITOR.panel : away === n ? EDITOR.danger : spec.colour}
                    stroke={spec.colour}
                    strokeWidth={2}
                  />
                );
              })}
            </Svg>
          )}
        </View>
      </GestureDetector>
      <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18, paddingTop: 8 }}>
        Tap the line to add a point · drag one off the top or bottom to remove it · double-tap to start over
      </Text>
    </View>
  );
}
