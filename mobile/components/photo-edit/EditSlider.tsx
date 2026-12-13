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
 */
import { useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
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
  format?: (value: number) => string;
  /** Colours along the track, left to right. */
  track?: readonly string[];
  /** What it does, in a line; looked up by its label when left out, none when null. */
  tip?: string | null;
  onDraft: (value: number) => void;
  onCommit: () => void;
}

const THUMB = 22;

export function EditSlider({ label, value, min, max, step, start = 0, format, track, tip, onDraft, onCommit }: EditSliderProps) {
  const [width, setWidth] = useState(1);
  const line = tip === undefined ? tipFor(label) : tip;
  const tips = useTips();
  const [tipOpen, setTipOpen] = useState(false);
  const showTip = !!line && (tipOpen || tips.all);
  const from = useRef(value);
  const moved = useRef(false);
  const latest = useRef({ value, min, max, step, start, width, onDraft, onCommit });
  latest.current = { value, min, max, step, start, width, onDraft, onCommit };

  const gesture = useMemo(() => {
    const snap = (raw: number) => {
      const { min: lo, max: hi, step: by } = latest.current;
      const stepped = Math.round(raw / by) * by;
      return Math.max(lo, Math.min(hi, Number(stepped.toFixed(4))));
    };
    const drag = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-6, 6])
      .failOffsetY([-12, 12])
      .onStart(() => {
        from.current = latest.current.value;
        moved.current = false;
      })
      .onUpdate((event) => {
        const { min: lo, max: hi, width: across } = latest.current;
        const next = snap(from.current + (event.translationX / Math.max(1, across - THUMB)) * (hi - lo));
        if (next !== latest.current.value) {
          moved.current = true;
          latest.current.onDraft(next);
        }
      })
      .onEnd(() => {
        if (moved.current) latest.current.onCommit();
      });
    const reset = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .onEnd((_event, success) => {
        if (!success || latest.current.value === latest.current.start) return;
        latest.current.onDraft(latest.current.start);
        latest.current.onCommit();
      });
    return Gesture.Race(drag, reset);
  }, []);

  const share = (value - min) / (max - min || 1);
  const startShare = (start - min) / (max - min || 1);
  const centred = startShare > 0.001 && startShare < 0.999;
  const room = Math.max(1, width - THUMB);
  const shown = format ? format(value) : String(value);
  const resting = value === start;

  const nudge = (direction: 1 | -1) => {
    const by = Math.max(step, (max - min) / 50);
    const next = Math.max(min, Math.min(max, Number((value + direction * by).toFixed(4))));
    if (next === value) return;
    onDraft(next);
    onCommit();
  };

  return (
    <View style={{ paddingTop: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {line ? (
          <Pressable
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
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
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
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: Math.min(share, startShare) * room,
                  width: Math.abs(share - startShare) * room,
                  backgroundColor: EDITOR.text,
                  borderRadius: 3,
                }}
              />
            </View>
          )}
          {centred && (
            <View
              pointerEvents="none"
              style={{ position: 'absolute', left: THUMB / 2 + startShare * room - 1, top: 10, width: 2, height: 12, borderRadius: 1, backgroundColor: EDITOR.faint }}
            />
          )}
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: share * room,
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
            }}
          />
        </View>
      </GestureDetector>
    </View>
  );
}
