/**
 * One colour grading wheel (boards 236–237): drag anywhere in it to set hue
 * and saturation, and double-tap it to clear. Hold the finger still for a
 * moment and it moves in small steps, for a light touch of colour.
 *
 * Hue 0° (red) sits on the right and turns anticlockwise, as on the
 * computer (develop.ts wheelPoint). The photo's Grading section and a mask's
 * colour both use it.
 *
 * It is a gesture-handler Pan that starts on touch, so the panel's scroll
 * view can't take a drag that begins in the wheel.
 */
import { useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import { Canvas, Circle, RadialGradient, SweepGradient, vec } from '@shopify/react-native-skia';
import { wheelPoint, wheelValue } from '@/src/lib/photo-edit/develop';

const HUES = ['#E0503A', '#D84AC0', '#4A62E0', '#3AB8C8', '#5ABF4A', '#E0C23A', '#E0503A'];
/** How long the finger rests before moves get finer, and how much finer. */
const STILL_MS = 350;
const FINE = 0.25;
/** Movement smaller than this, in points, counts as resting. */
const RESTING = 3;
const DOUBLE_TAP_MS = 300;
/** How far round one of a screen reader's hue steps goes, in degrees. */
const HUE_STEP = 15;

export interface GradingWheelProps {
  hue: number;
  saturation: number;
  size: number;
  /** Read out by screen readers, e.g. "Shadows wheel". */
  label: string;
  /** A new hue and saturation as the finger moves; both undefined clears the wheel. */
  onDraft: (hue: number | undefined, saturation: number | undefined) => void;
  onCommit: () => void;
  /** Fine steps began, or the drag ended (false). */
  onFine?: (fine: boolean) => void;
}

export function GradingWheel({ hue, saturation, size, label, onDraft, onCommit, onFine }: GradingWheelProps) {
  const radius = size / 2;
  const [px, py] = wheelPoint(hue, saturation);
  const latest = useRef({ radius, onDraft, onCommit, onFine });
  latest.current = { radius, onDraft, onCommit, onFine };
  const state = useRef({
    lastTap: 0,
    cleared: false,
    changed: false,
    fine: false,
    // Where the finger last rested, where it is now, and the dot.
    rest: { x: 0, y: 0 },
    finger: { x: 0, y: 0 },
    dot: { x: 0, y: 0 },
    timer: null as ReturnType<typeof setTimeout> | null,
  });

  useEffect(() => () => {
    if (state.current.timer) clearTimeout(state.current.timer);
  }, []);

  const gesture = useMemo(() => {
    const s = state.current;
    const stopTimer = () => {
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
    };
    // Rest the finger here; if it stays, moves from now on are finer.
    const restAt = (x: number, y: number) => {
      stopTimer();
      s.rest = { x, y };
      if (s.fine) return;
      s.timer = setTimeout(() => {
        s.fine = true;
        Haptics.selectionAsync().catch(() => {});
        latest.current.onFine?.(true);
      }, STILL_MS);
    };
    // Put the dot at a point in the wheel, in points from its top left, kept inside it.
    const place = (x: number, y: number) => {
      const r = latest.current.radius;
      const out = Math.hypot(x - r, y - r) / r;
      if (out > 1) {
        x = r + (x - r) / out;
        y = r + (y - r) / out;
      }
      s.dot = { x, y };
      const value = wheelValue((x - r) / r, -(y - r) / r);
      s.changed = true;
      latest.current.onDraft(value.hue, value.saturation);
    };
    return Gesture.Pan()
      .runOnJS(true)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin((event) => {
        const now = Date.now();
        s.fine = false;
        s.changed = false;
        if (now - s.lastTap < DOUBLE_TAP_MS) {
          s.lastTap = 0;
          s.cleared = true;
          latest.current.onDraft(undefined, undefined);
          return;
        }
        s.lastTap = now;
        s.cleared = false;
        s.finger = { x: event.x, y: event.y };
        place(event.x, event.y);
        restAt(event.x, event.y);
      })
      .onUpdate((event) => {
        if (s.cleared) return;
        if (Math.hypot(event.x - s.rest.x, event.y - s.rest.y) >= RESTING) restAt(event.x, event.y);
        const { finger } = s;
        s.finger = { x: event.x, y: event.y };
        if (!s.fine) {
          place(event.x, event.y);
          return;
        }
        // Fine: the dot moves a quarter as far as the finger.
        place(s.dot.x + (event.x - finger.x) * FINE, s.dot.y + (event.y - finger.y) * FINE);
      })
      .onFinalize(() => {
        stopTimer();
        if (s.fine) latest.current.onFine?.(false);
        s.fine = false;
        if (s.cleared || s.changed) latest.current.onCommit();
        s.cleared = false;
        s.changed = false;
      });
  }, []);

  // The same steps a drag makes, for a screen reader: up and down for how much colour, and an action each way round for which.
  const nudge = (action: string) => {
    let nextHue = hue;
    let nextSaturation = saturation;
    if (action === 'increment') nextSaturation = Math.min(100, saturation + 5);
    else if (action === 'decrement') nextSaturation = Math.max(0, saturation - 5);
    else if (action === 'hue-on') nextHue = (hue + HUE_STEP) % 360;
    else if (action === 'hue-back') nextHue = (hue + 360 - HUE_STEP) % 360;
    else nextSaturation = 0;
    if (nextHue === hue && nextSaturation === saturation) return;
    if (nextSaturation === 0) onDraft(undefined, undefined);
    else onDraft(nextHue, nextSaturation);
    onCommit();
  };

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: saturation ? `Hue ${hue} degrees, saturation ${saturation}` : 'No colour' }}
        accessibilityHint="Drag to tint. Double-tap to clear."
        accessibilityActions={[
          { name: 'increment' },
          { name: 'decrement' },
          // With no colour there is no hue to turn.
          ...(saturation
            ? [
                { name: 'hue-on', label: `Turn the hue forward ${HUE_STEP} degrees` },
                { name: 'hue-back', label: `Turn the hue back ${HUE_STEP} degrees` },
                { name: 'clear', label: 'Clear the colour' },
              ]
            : []),
        ]}
        onAccessibilityAction={(event) => nudge(event.nativeEvent.actionName)}
        style={{ width: size, height: size }}
      >
        <Canvas style={{ width: size, height: size }} pointerEvents="none">
          <Circle cx={radius} cy={radius} r={radius}>
            <SweepGradient c={vec(radius, radius)} colors={HUES} />
          </Circle>
          <Circle cx={radius} cy={radius} r={radius}>
            <RadialGradient c={vec(radius, radius)} r={radius} colors={['#8C8C8C', 'rgba(140,140,140,0)']} />
          </Circle>
          <Circle cx={radius + px * radius} cy={radius - py * radius} r={7} color="rgba(0,0,0,0.5)" />
          <Circle cx={radius + px * radius} cy={radius - py * radius} r={6} color="#FFFFFF" style="stroke" strokeWidth={2} />
        </Canvas>
      </View>
    </GestureDetector>
  );
}
