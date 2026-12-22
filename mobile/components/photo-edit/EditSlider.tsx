/**
 * The editor's slider: a label, its value, and a track dragged from wherever
 * the finger lands (the value moves with the finger, it does not jump to
 * it), as Lightroom does on phones. Double-tap puts it back to where it
 * starts. A drag reports drafts as it goes and one commit at the end, so it
 * is one step to undo.
 *
 * Tapping its name shows one plain line on what it does (board 212); the ?
 * in the panel's head shows every slider's line at once.
 *
 * It sits in a scrolling panel: it only takes a sideways drag, and a drag
 * that starts up or down is left to the scroll.
 *
 * Speed (board 305): the knob and the filled stretch follow the finger on the
 * UI thread, so they keep up however long the photo takes to redraw. Drafts
 * go to the editor at most once a frame (the latest value wins), and the
 * last one is always sent before the commit when the finger lifts. The
 * drawn part only renders again when what it shows changes, so moving one
 * slider leaves the others in its panel alone.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronDownIcon } from 'lucide-react-native';
import { tipFor } from '@/src/lib/photo-edit/tips';
import { useTips } from './tips-context';
import { EDITOR } from './theme';

export interface EditSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Where double-tap puts it; also where a centred track has its mark. */
  start?: number;
  /**
   * Where a drag stops, when that is short of `min` or `max` (the track keeps
   * its scale): a range's darkest end can't pass its lightest.
   */
  floor?: number;
  ceiling?: number;
  format?: (value: number) => string;
  /** Colours along the track, left to right. */
  track?: readonly string[];
  /** What it does, in a line; looked up by its label when left out, none when null. */
  tip?: string | null;
  onDraft: (value: number) => void;
  onCommit: () => void;
}

const THUMB = 22;

/** What the drawn part reads at the moment it is touched: always the latest props. */
interface Handlers {
  value: number;
  min: number;
  max: number;
  step: number;
  start: number;
  onDraft: (value: number) => void;
  onCommit: () => void;
}

export function EditSlider({ label, value, min, max, step, start = 0, floor, ceiling, format, track, tip, onDraft, onCommit }: EditSliderProps) {
  // Cheap on purpose: it runs on every render of the panel. The callbacks go
  // in a ref, so the drawn part below needn't render again when only they
  // are new (they are made afresh on every render of the panel).
  const handlers = useRef<Handlers>({ value, min, max, step, start, onDraft, onCommit });
  handlers.current = { value, min, max, step, start, onDraft, onCommit };
  return (
    <SliderBody
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      start={start}
      floor={floor ?? min}
      ceiling={ceiling ?? max}
      shown={format ? format(value) : String(value)}
      line={tip === undefined ? tipFor(label) : tip}
      track={track}
      handlers={handlers}
    />
  );
}

interface BodyProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  start: number;
  floor: number;
  ceiling: number;
  /** The value as written. */
  shown: string;
  line: string | null;
  track?: readonly string[];
  handlers: RefObject<Handlers>;
}

function sameTrack(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((colour, i) => colour === b[i]);
}

/** Only what is drawn counts: the handlers ref is the same object for the slider's life. */
function sameBody(a: BodyProps, b: BodyProps): boolean {
  return (
    a.label === b.label &&
    a.value === b.value &&
    a.min === b.min &&
    a.max === b.max &&
    a.step === b.step &&
    a.start === b.start &&
    a.floor === b.floor &&
    a.ceiling === b.ceiling &&
    a.shown === b.shown &&
    a.line === b.line &&
    a.handlers === b.handlers &&
    sameTrack(a.track, b.track)
  );
}

const SliderBody = memo(function SliderBody({ label, value, min, max, step, start, floor, ceiling, shown, line, track, handlers }: BodyProps) {
  const [width, setWidth] = useState(1);
  const tips = useTips();
  const [tipOpen, setTipOpen] = useState(false);
  const showTip = !!line && (tipOpen || tips.all);

  // ---- the UI thread's copy: where the knob is, and the slider's numbers ----
  const knob = useSharedValue(value);
  const across = useSharedValue(1);
  const spec = useSharedValue({ min, max, step, start, floor, ceiling });
  const from = useSharedValue(value);
  const sent = useSharedValue(value);
  const moved = useSharedValue(false);
  useEffect(() => {
    spec.value = { min, max, step, start, floor, ceiling };
  }, [spec, min, max, step, start, floor, ceiling]);

  // ---- the JS thread's side of a drag ----
  const dragging = useRef(false);
  const pending = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  // Bumped when a drag ends, so the knob takes the value the editor kept
  // even when that is the one it already had (a range end held at the other).
  const [settled, setSettled] = useState(0);

  // The knob follows the value it is given, except under a finger: there the
  // value given lags the finger, and the finger wins until it lifts.
  useEffect(() => {
    if (!dragging.current) knob.value = value;
  }, [knob, value, settled]);

  const flush = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    const next = pending.current;
    pending.current = null;
    if (next !== null) handlers.current.onDraft(next);
  }, [handlers]);
  const begin = useCallback(() => {
    dragging.current = true;
  }, []);
  /** One draft a frame: the latest value is the one sent. */
  const draft = useCallback(
    (next: number) => {
      pending.current = next;
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        const latest = pending.current;
        pending.current = null;
        if (latest !== null) handlers.current.onDraft(latest);
      });
    },
    [handlers],
  );
  const finish = useCallback(
    (changed: boolean) => {
      flush();
      if (changed) handlers.current.onCommit();
      dragging.current = false;
      setSettled((n) => n + 1);
    },
    [flush, handlers],
  );
  /** A drag that stopped without ending (cancelled): its last draft still goes. */
  const release = useCallback(() => {
    if (!dragging.current) return;
    flush();
    dragging.current = false;
    setSettled((n) => n + 1);
  }, [flush]);
  // Gone mid-drag: nothing is sent after it has gone.
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      pending.current = null;
    },
    [],
  );

  const gesture = useMemo(() => {
    const drag = Gesture.Pan()
      .activeOffsetX([-6, 6])
      .failOffsetY([-12, 12])
      .onStart(() => {
        from.value = knob.value;
        sent.value = knob.value;
        moved.value = false;
        runOnJS(begin)();
      })
      .onUpdate((event) => {
        const s = spec.value;
        const raw = from.value + (event.translationX / Math.max(1, across.value - THUMB)) * (s.max - s.min);
        const stepped = Math.round(raw / s.step) * s.step;
        const next = Math.max(s.floor, Math.min(s.ceiling, Number(stepped.toFixed(4))));
        if (next !== sent.value) {
          sent.value = next;
          moved.value = true;
          knob.value = next;
          runOnJS(draft)(next);
        }
      })
      .onEnd(() => {
        runOnJS(finish)(moved.value);
      })
      .onFinalize(() => {
        runOnJS(release)();
      });
    const reset = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .onEnd((_event, success) => {
        const now = handlers.current;
        if (!success || now.value === now.start) return;
        now.onDraft(now.start);
        now.onCommit();
      });
    return Gesture.Race(drag, reset);
  }, [across, begin, draft, finish, from, handlers, knob, moved, release, sent, spec]);

  const knobStyle = useAnimatedStyle(() => {
    const s = spec.value;
    const room = Math.max(1, across.value - THUMB);
    return { transform: [{ translateX: ((knob.value - s.min) / (s.max - s.min || 1)) * room }] };
  });
  const fillStyle = useAnimatedStyle(() => {
    const s = spec.value;
    const room = Math.max(1, across.value - THUMB);
    const share = (knob.value - s.min) / (s.max - s.min || 1);
    const startShare = (s.start - s.min) / (s.max - s.min || 1);
    return { left: Math.min(share, startShare) * room, width: Math.abs(share - startShare) * room };
  });

  const startShare = (start - min) / (max - min || 1);
  const centred = startShare > 0.001 && startShare < 0.999;
  const room = Math.max(1, width - THUMB);
  const resting = value === start;

  const nudge = (direction: 1 | -1) => {
    const now = handlers.current;
    const by = Math.max(now.step, (now.max - now.min) / 50);
    const next = Math.max(now.min, Math.min(now.max, Number((now.value + direction * by).toFixed(4))));
    if (next === now.value) return;
    now.onDraft(next);
    now.onCommit();
  };

  return (
    <View style={{ paddingTop: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {line ? (
          <Pressable className="active:opacity-60"
            onPress={() => setTipOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={`${label}: what it does`}
            accessibilityState={{ expanded: showTip }}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 12 }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}
          >
            <Text style={{ color: showTip ? EDITOR.text : EDITOR.soft, fontSize: 14, lineHeight: 18, fontWeight: showTip ? '600' : '400' }}>{label}</Text>
            {showTip && <ChevronDownIcon size={14} color={EDITOR.accent} />}
          </Pressable>
        ) : (
          <Text style={{ color: EDITOR.soft, fontSize: 14, lineHeight: 18 }}>{label}</Text>
        )}
        <Text style={{ color: resting ? EDITOR.muted : EDITOR.text, fontSize: 14, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
          {shown}
        </Text>
      </View>
      {showTip && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ marginTop: 4, marginBottom: 2, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: EDITOR.raised, color: EDITOR.soft, fontSize: 13, lineHeight: 18, overflow: 'hidden' }}
        >
          {line}
        </Text>
      )}
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text: shown }}
          accessibilityHint="Double-tap and hold to drag; double-tap the track to put it back"
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => nudge(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
          onLayout={(event) => {
            const measured = event.nativeEvent.layout.width;
            across.value = measured;
            setWidth(measured);
          }}
          style={{ height: 32, justifyContent: 'center' }}
        >
          {track ? (
            <LinearGradient
              colors={track as [string, string, ...string[]]}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={{ height: 6, borderRadius: 3, marginHorizontal: THUMB / 2 }}
            />
          ) : (
            <View style={{ height: 3, borderRadius: 3, marginHorizontal: THUMB / 2, backgroundColor: EDITOR.track }}>
              {/* The stretch from where it starts to where it is now. */}
              <Animated.View
                style={[
                  {
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    backgroundColor: EDITOR.text,
                    borderRadius: 3,
                  },
                  fillStyle,
                ]}
              />
            </View>
          )}
          {centred && (
            <View
              pointerEvents="none"
              style={{ position: 'absolute', left: THUMB / 2 + startShare * room - 1, top: 10, width: 2, height: 12, borderRadius: 1, backgroundColor: EDITOR.faint }}
            />
          )}
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: 0,
                top: 5,
                width: THUMB,
                height: THUMB,
                borderRadius: THUMB / 2,
                backgroundColor: '#FFFFFF',
                shadowColor: '#000',
                shadowOpacity: 0.5,
                shadowRadius: 3,
                shadowOffset: { width: 0, height: 1 },
                elevation: 3,
              },
              knobStyle,
            ]}
          />
        </View>
      </GestureDetector>
    </View>
  );
}, sameBody);
