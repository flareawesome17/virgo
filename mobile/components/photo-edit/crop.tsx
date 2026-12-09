/**
 * Crop and straighten (board 191): the panel with its shapes and ruler, and
 * the frame drawn over the photo.
 */
import { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { FlipHorizontal2Icon, RotateCwIcon, WandSparklesIcon } from 'lucide-react-native';
import type { CropAspect, CropRect } from '@/src/lib/photo-edit/recipe';
import { cropFits } from '@/src/lib/photo-edit/geometry';
import { Chip, ChipRow, PanelHead, SmallButton } from './bits';
import { EDITOR } from './theme';

const SHAPES: { aspect: CropAspect; label: string; across: number; down: number }[] = [
  { aspect: 'original', label: 'Original', across: 0, down: 0 },
  { aspect: 'free', label: 'Free', across: 0, down: 0 },
  { aspect: '1:1', label: '1:1', across: 1, down: 1 },
  { aspect: '4:5', label: '4:5', across: 4, down: 5 },
  { aspect: '3:2', label: '3:2', across: 3, down: 2 },
  { aspect: '16:9', label: '16:9', across: 16, down: 9 },
];

export function CropPanel({
  aspect,
  tall,
  angle,
  onAspect,
  onSwap,
  onAngleDraft,
  onAngleCommit,
  onAuto,
  onTurn,
  onFlip,
  onReset,
  untouched,
}: {
  aspect: CropAspect;
  /** The crop is taller than it is wide, as the chip's label says it. */
  tall: boolean;
  angle: number;
  onAspect: (aspect: CropAspect) => void;
  onSwap: () => void;
  onAngleDraft: (angle: number) => void;
  onAngleCommit: () => void;
  onAuto: () => void;
  onTurn: () => void;
  onFlip: () => void;
  onReset: () => void;
  untouched: boolean;
}) {
  return (
    <View>
      <PanelHead title="Crop">
        <SmallButton label="Reset" onPress={onReset} disabled={untouched} accessibilityLabel="Reset the crop" />
      </PanelHead>
      <ChipRow>
        {SHAPES.map((shape) => {
          const on = shape.aspect === aspect;
          // A shape names itself the way round it is: 4:5 standing, 5:4 lying.
          const turned = on && shape.across !== shape.down && shape.across > 0 && tall === shape.across > shape.down;
          const label = turned ? `${shape.down}:${shape.across}` : shape.label;
          return (
            <Chip
              key={shape.aspect}
              label={label}
              on={on}
              accessibilityLabel={on && shape.across !== shape.down && shape.across > 0 ? `${label}, tap to turn it the other way` : label}
              onPress={() => (on ? onSwap() : onAspect(shape.aspect))}
            />
          );
        })}
      </ChipRow>
      <StraightenRuler angle={angle} onDraft={onAngleDraft} onCommit={onAngleCommit} />
      <View style={{ flexDirection: 'row', gap: 8, paddingTop: 14 }}>
        <SmallButton label="Auto" icon={WandSparklesIcon} onPress={onAuto} accessibilityLabel="Auto: level the photo" />
        <SmallButton label="Rotate" icon={RotateCwIcon} onPress={onTurn} accessibilityLabel="Rotate a quarter turn" />
        <SmallButton label="Flip" icon={FlipHorizontal2Icon} onPress={onFlip} accessibilityLabel="Flip left to right" />
      </View>
    </View>
  );
}

const PER_DEGREE = 8;
const LIMIT = 45;

function formatAngle(angle: number): string {
  const shown = angle.toFixed(1);
  if (Number(shown) === 0) return '0°';
  return `${angle < 0 ? '−' : ''}${Math.abs(angle).toFixed(1)}°`;
}

/** A ruler that slides under a fixed mark; double-tap levels it back to 0. */
function StraightenRuler({ angle, onDraft, onCommit }: { angle: number; onDraft: (angle: number) => void; onCommit: () => void }) {
  const [width, setWidth] = useState(0);
  const from = useRef(angle);
  const latest = useRef({ angle, onDraft, onCommit });
  latest.current = { angle, onDraft, onCommit };
  const gesture = useMemo(() => {
    const drag = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-4, 4])
      .failOffsetY([-12, 12])
      .onStart(() => {
        from.current = latest.current.angle;
      })
      .onUpdate((event) => {
        const next = Math.max(-LIMIT, Math.min(LIMIT, Math.round((from.current - event.translationX / PER_DEGREE) * 10) / 10));
        if (next !== latest.current.angle) latest.current.onDraft(next);
      })
      .onEnd(() => latest.current.onCommit());
    const level = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .onEnd((_event, success) => {
        if (!success || latest.current.angle === 0) return;
        latest.current.onDraft(0);
        latest.current.onCommit();
      });
    return Gesture.Race(drag, level);
  }, []);

  const nudge = (by: number) => {
    const next = Math.max(-LIMIT, Math.min(LIMIT, Math.round((angle + by) * 10) / 10));
    onDraft(next);
    onCommit();
  };

  return (
    <View style={{ paddingTop: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: EDITOR.soft, fontSize: 14, lineHeight: 18 }}>Straighten</Text>
        <Text style={{ color: angle === 0 ? EDITOR.muted : EDITOR.text, fontSize: 14, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
          {formatAngle(angle)}
        </Text>
      </View>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Straighten"
          accessibilityValue={{ text: formatAngle(angle) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => nudge(event.nativeEvent.actionName === 'increment' ? 0.5 : -0.5)}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={{ height: 34, marginTop: 6, overflow: 'hidden' }}
        >
          {width > 0 &&
            Array.from({ length: LIMIT * 2 + 1 }, (_, i) => {
              const degree = i - LIMIT;
              const x = width / 2 + (degree - angle) * PER_DEGREE;
              if (x < -2 || x > width + 2) return null;
              const major = degree % 5 === 0;
              return (
                <View
                  key={degree}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: x,
                    top: major ? 10 : 13,
                    width: 1,
                    height: major ? 14 : 8,
                    backgroundColor: degree === 0 ? EDITOR.text : 'rgba(255,255,255,0.4)',
                  }}
                />
              );
            })}
          <View pointerEvents="none" style={{ position: 'absolute', left: width / 2 - 1, top: 4, width: 2, height: 26, borderRadius: 1, backgroundColor: EDITOR.accent }} />
        </View>
      </GestureDetector>
    </View>
  );
}

// ---------------------------------------------------------------- the frame

const MIN_SIZE = 0.03;
const CORNER_REACH = 36;

type Grip = 'move' | 'tl' | 'tr' | 'bl' | 'br';

const inFrame = (crop: CropRect) => crop.x >= -1e-6 && crop.y >= -1e-6 && crop.x + crop.w <= 1 + 1e-6 && crop.y + crop.h <= 1 + 1e-6;

/**
 * As far from `from` toward `to` as the straightened picture allows: a drag
 * that would show the empty corners a rotation leaves stops at the edge.
 */
function towards(from: CropRect, to: CropRect, angle: number, frame: { width: number; height: number }): CropRect {
  const fits = (crop: CropRect) => inFrame(crop) && cropFits(crop, angle, frame.width, frame.height);
  if (fits(to)) return to;
  let lo = 0;
  let hi = 1;
  const at = (t: number): CropRect => ({
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    w: from.w + (to.w - from.w) * t,
    h: from.h + (to.h - from.h) * t,
  });
  for (let i = 0; i < 18; i++) {
    const t = (lo + hi) / 2;
    if (fits(at(t))) lo = t;
    else hi = t;
  }
  return at(lo);
}

/**
 * The crop frame over the whole, uncropped picture: drag a corner to size
 * it, drag inside to move it. `ratio` (width over height, in pixels) holds
 * its shape; null leaves it free.
 */
export function CropOverlay({
  crop,
  size,
  frame,
  angle,
  ratio,
  onDraft,
  onCommit,
}: {
  crop: CropRect;
  /** The picture on screen, in points. */
  size: { width: number; height: number };
  /** The turned picture in the original's pixels, for fitting. */
  frame: { width: number; height: number };
  angle: number;
  ratio: number | null;
  onDraft: (crop: CropRect) => void;
  onCommit: () => void;
}) {
  const latest = useRef({ crop, size, frame, angle, ratio, onDraft, onCommit });
  latest.current = { crop, size, frame, angle, ratio, onDraft, onCommit };
  const grip = useRef<{ kind: Grip; start: CropRect } | null>(null);
  const [active, setActive] = useState(false);

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(2)
        .onBegin((event) => {
          const { crop: now, size: shown } = latest.current;
          const left = now.x * shown.width;
          const top = now.y * shown.height;
          const right = (now.x + now.w) * shown.width;
          const bottom = (now.y + now.h) * shown.height;
          const near = (x: number, y: number) => Math.hypot(event.x - x, event.y - y) <= CORNER_REACH;
          const kind: Grip | null = near(left, top)
            ? 'tl'
            : near(right, top)
              ? 'tr'
              : near(left, bottom)
                ? 'bl'
                : near(right, bottom)
                  ? 'br'
                  : event.x > left && event.x < right && event.y > top && event.y < bottom
                    ? 'move'
                    : null;
          grip.current = kind ? { kind, start: now } : null;
          setActive(kind !== null);
        })
        .onUpdate((event) => {
          const held = grip.current;
          if (!held) return;
          const { size: shown, frame: whole, angle: turn, ratio: shape } = latest.current;
          const dx = event.translationX / shown.width;
          const dy = event.translationY / shown.height;
          const start = held.start;
          let wanted: CropRect;
          if (held.kind === 'move') {
            wanted = {
              ...start,
              x: Math.max(0, Math.min(1 - start.w, start.x + dx)),
              y: Math.max(0, Math.min(1 - start.h, start.y + dy)),
            };
          } else {
            const east = held.kind === 'tr' || held.kind === 'br';
            const south = held.kind === 'bl' || held.kind === 'br';
            // The corner held moves; the one across from it stays put.
            const anchorX = east ? start.x : start.x + start.w;
            const anchorY = south ? start.y : start.y + start.h;
            const cornerX = (east ? start.x + start.w : start.x) + dx;
            const cornerY = (south ? start.y + start.h : start.y) + dy;
            let w = Math.max(MIN_SIZE, east ? cornerX - anchorX : anchorX - cornerX);
            let h = Math.max(MIN_SIZE, south ? cornerY - anchorY : anchorY - cornerY);
            // Room up to the edge of the frame, on the side being dragged.
            const roomW = east ? 1 - anchorX : anchorX;
            const roomH = south ? 1 - anchorY : anchorY;
            w = Math.min(w, roomW);
            h = Math.min(h, roomH);
            if (shape) {
              // The same shape in the frame's own units (0–1 each way).
              const unit = (shape * whole.height) / whole.width;
              if (w / h > unit) w = h * unit;
              else h = w / unit;
            }
            wanted = { x: east ? anchorX : anchorX - w, y: south ? anchorY : anchorY - h, w, h };
          }
          latest.current.onDraft(towards(latest.current.crop, wanted, turn, whole));
        })
        .onFinalize(() => {
          if (grip.current) latest.current.onCommit();
          grip.current = null;
          setActive(false);
        }),
    [],
  );

  const left = crop.x * size.width;
  const top = crop.y * size.height;
  const width = crop.w * size.width;
  const height = crop.h * size.height;
  const shade = 'rgba(0,0,0,0.62)';
  const line = active ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.3)';
  const corner = (style: object) => <View pointerEvents="none" style={[{ position: 'absolute', width: 18, height: 18, borderColor: '#FFFFFF' }, style]} />;

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={{ position: 'absolute', left: 0, top: 0, width: size.width, height: size.height }}
        accessible
        accessibilityLabel={`Crop frame, ${Math.round(crop.w * frame.width)} by ${Math.round(crop.h * frame.height)} pixels`}
      >
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, height: top, backgroundColor: shade }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: top + height, right: 0, bottom: 0, backgroundColor: shade }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top, width: left, height, backgroundColor: shade }} />
        <View pointerEvents="none" style={{ position: 'absolute', left: left + width, top, right: 0, height, backgroundColor: shade }} />
        <View pointerEvents="none" style={{ position: 'absolute', left, top, width, height, borderWidth: 1, borderColor: 'rgba(255,255,255,0.9)' }}>
          {[1, 2].map((third) => (
            <View key={`v${third}`} style={{ position: 'absolute', top: 0, bottom: 0, left: (width * third) / 3 - 0.5, width: 1, backgroundColor: line }} />
          ))}
          {[1, 2].map((third) => (
            <View key={`h${third}`} style={{ position: 'absolute', left: 0, right: 0, top: (height * third) / 3 - 0.5, height: 1, backgroundColor: line }} />
          ))}
          {corner({ left: -2, top: -2, borderLeftWidth: 3, borderTopWidth: 3 })}
          {corner({ right: -2, top: -2, borderRightWidth: 3, borderTopWidth: 3 })}
          {corner({ left: -2, bottom: -2, borderLeftWidth: 3, borderBottomWidth: 3 })}
          {corner({ right: -2, bottom: -2, borderRightWidth: 3, borderBottomWidth: 3 })}
        </View>
      </View>
    </GestureDetector>
  );
}
