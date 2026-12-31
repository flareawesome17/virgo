import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import { useIsFocused } from '@react-navigation/native';
import { PauseIcon, PlayIcon, ShareIcon, XIcon, type LucideIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { Pressable } from '@/components/pressable';
import { ACTIONS, YearSceneView, makeRoom, sceneWords, stageFor } from '@/components/year/YearScene';
import { useYearInsets } from '@/components/year/YearBar';
import { announce } from '@/src/lib/announce';
import { useScreenAwake } from '@/src/lib/pay-method-actions';
import { SCENE_MS, YEAR_COLOURS, type YearScene } from '@/src/lib/year-wrap';

/** From the status bar to the foot of the bar: a gap, the progress, the buttons. */
const BAR = { gap: 4, line: 3, row: 48 } as const;
const FADE_MS = 280;
/** A scene does not wait longer than this for its photographs. */
const PATIENCE_MS = 4000;

/** Light words on a dark ground, so the clock over it has to be light too. */
const DARK_GROUNDS: readonly YearScene['ground'][] = ['clay', 'bark', 'night'];

function useScreenReader(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((value) => live && setOn(value))
      .catch(() => live && setOn(false));
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}

/** Whether the app is in front: a clip nobody is looking at stands still. */
function useInFront(): boolean {
  const [front, setFront] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setFront(state === 'active'));
    return () => sub.remove();
  }, []);
  return front;
}

/**
 * The clip: it plays by itself, a tap on the right goes on and on the left
 * goes back, and it stops on the last scene with Share right there.
 *
 * With Reduce Motion or a screen reader on, nothing moves on until it is
 * asked to: a page that turns itself cannot be read out.
 */
export function YearClip({
  scenes,
  index,
  onIndex,
  onClose,
  onShare,
  onPhotos,
}: {
  scenes: YearScene[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  onShare: () => void;
  onPhotos: () => void;
}) {
  const window = useWindowDimensions();
  const [size, setSize] = useState({ width: window.width, height: window.height });
  const insets = useYearInsets();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const reader = useScreenReader();
  const inFront = useInFront();

  const scene = scenes[index];
  const last = index === scenes.length - 1;
  const { ink } = YEAR_COLOURS[scene.ground];
  const barBottom = insets.top + BAR.gap + BAR.line + BAR.row;
  const stage = stageFor(size.width, size.height, barBottom, insets.bottom);

  // Null until somebody presses Play or Pause: until then the phone's own
  // settings decide.
  const [asked, setAsked] = useState<'play' | 'pause' | null>(null);
  const byItself = !reduced && reader === false;
  const playing = asked ? asked === 'play' : byItself;

  // The scenes whose photographs are there. On a slow connection the clock
  // waits for them, for a while, rather than showing five seconds of blur.
  const [ready, setReady] = useState<ReadonlySet<number>>(() => new Set());
  const markReady = useCallback((i: number) => setReady((was) => (was.has(i) ? was : new Set(was).add(i))), []);
  const waiting = !ready.has(index);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => markReady(index), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting, index, markReady]);

  const running = playing && inFront && focused && !last && !waiting;
  // The phone would dim halfway: six scenes are as long as its shortest wait.
  useScreenAwake(playing && inFront && !last);

  // The scene the clock has run on. Paused before it starts, a scene's line is
  // drawn full: empty, it would say you are one behind.
  const [ran, setRan] = useState(-1);
  const filled = useSharedValue(0);
  const left = useRef<number>(SCENE_MS);
  useEffect(() => {
    left.current = SCENE_MS;
    filled.value = 0;
  }, [index, filled]);
  // A timer turns the page and the bar only follows it: what is left of a
  // paused scene is counted here, not read back from the animation.
  useEffect(() => {
    if (!running) return;
    setRan(index);
    const from = Date.now();
    filled.value = withTiming(1, { duration: left.current, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    const timer = setTimeout(() => onIndex(index + 1), left.current);
    return () => {
      clearTimeout(timer);
      cancelAnimation(filled);
      left.current = Math.max(0, left.current - (Date.now() - from));
    };
  }, [running, index, onIndex, filled]);

  useEffect(() => {
    if (reader) announce(sceneWords(scene));
  }, [reader, scene]);

  // The scene being left stays under the new one while that fades in, and the
  // next one waits underneath, loading its photographs.
  const [shown, setShown] = useState({ index, before: index });
  if (shown.index !== index) setShown({ index, before: shown.index });
  const mounted = [...new Set([shown.before, index, index + 1])].filter((i) => i < scenes.length).sort((a, b) => a - b);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) setSize({ width, height });
  };

  const resting = !playing && reader !== null && ran !== index;
  const actionsTop = stage.y + ACTIONS.top * stage.k - makeRoom(stage.k);

  return (
    <View style={{ flex: 1, backgroundColor: YEAR_COLOURS[scene.ground].ground }} onLayout={onLayout}>
      {focused ? <StatusBar style={DARK_GROUNDS.includes(scene.ground) ? 'light' : 'dark'} /> : null}

      {mounted.map((i) => (
        <Layer key={i} state={i === index ? 'front' : i === shown.before ? 'leaving' : 'waiting'}>
          <SceneAt scene={scenes[i]} index={i} stage={stage} active={i === index} onReady={markReady} />
        </Layer>
      ))}

      {/* Nothing to see, only somewhere to press. */}
      <View style={[styles.taps, { top: barBottom, bottom: last ? size.height - actionsTop : 0 }]}>
        <Pressable
          onPress={() => onIndex(index - 1)}
          disabled={index === 0}
          accessibilityRole="button"
          accessibilityLabel="Previous"
          accessibilityState={{ disabled: index === 0 }}
          style={{ flex: 1 }}
        />
        {last ? (
          <View style={{ flex: 2 }} />
        ) : (
          <Pressable
            onPress={() => onIndex(index + 1)}
            accessibilityRole="button"
            accessibilityLabel="Next"
            style={{ flex: 2 }}
          />
        )}
      </View>

      <View style={[styles.bar, { top: insets.top + BAR.gap }]}>
        <View
          style={styles.lines}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`Part ${index + 1} of ${scenes.length}`}
        >
          {scenes.map((each, i) => (
            <ProgressLine
              key={each.kind}
              colour={ink}
              filled={i < index || (i === index && (last || resting)) ? 'all' : i === index ? filled : 'none'}
            />
          ))}
        </View>
        <View style={styles.row}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.4} style={[styles.title, { color: ink }]}>
            Your 2026
          </Text>
          {/* The last scene has nothing left to pause. */}
          {last ? null : (
            <IconButton
              icon={playing ? PauseIcon : PlayIcon}
              label={playing ? 'Pause' : 'Play'}
              color={ink}
              onPress={() => setAsked(playing ? 'pause' : 'play')}
            />
          )}
          <IconButton icon={XIcon} label="Close" color={ink} onPress={onClose} />
        </View>
      </View>

      {last ? (
        <Animated.View
          entering={FadeIn.duration(FADE_MS)}
          style={[styles.actions, { top: actionsTop }]}
        >
          <SceneButton label="Share" icon={ShareIcon} filled onPress={onShare} />
          <View style={styles.pair}>
            <SceneButton label="Change photos" onPress={onPhotos} />
            <SceneButton
              label="Watch again"
              onPress={() => {
                // A pause on the way to the end was for that time through.
                setAsked(null);
                onIndex(0);
              }}
            />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Holds onto one `onReady` per scene, so a scene is not drawn again each time another reports. */
function SceneAt({
  scene,
  index,
  stage,
  active,
  onReady,
}: {
  scene: YearScene;
  index: number;
  stage: ReturnType<typeof stageFor>;
  active: boolean;
  onReady: (index: number) => void;
}) {
  const ready = useCallback(() => onReady(index), [onReady, index]);
  return <YearSceneView scene={scene} stage={stage} active={active} onReady={ready} />;
}

/** The one in front fades in over the one it replaces, which goes once it is covered. */
function Layer({ state, children }: { state: 'front' | 'leaving' | 'waiting'; children: ReactNode }) {
  const front = state === 'front';
  const seen = useSharedValue(front ? 1 : 0);
  useEffect(() => {
    if (front) seen.value = withTiming(1, { duration: FADE_MS });
    else if (state === 'leaving') seen.value = withDelay(FADE_MS, withTiming(0, { duration: 0 }));
    else seen.value = 0;
  }, [front, state, seen]);
  const look = useAnimatedStyle(() => ({ opacity: seen.value }));
  return (
    <Animated.View
      pointerEvents="none"
      // Faded as one picture. Android otherwise fades each print on its own,
      // and the ones underneath show through.
      needsOffscreenAlphaCompositing
      accessibilityElementsHidden={!front}
      importantForAccessibility={front ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, { zIndex: front ? 2 : state === 'leaving' ? 1 : 0 }, look]}
    >
      {children}
    </Animated.View>
  );
}

function ProgressLine({ colour, filled }: { colour: string; filled: 'all' | 'none' | SharedValue<number> }) {
  const moving = typeof filled === 'string' ? null : filled;
  const width = useAnimatedStyle(() => ({ width: `${(moving ? moving.value : 0) * 100}%` }));
  return (
    <View style={styles.line}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colour, opacity: 0.3 }]} />
      {filled === 'all' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colour }]} />
      ) : moving ? (
        <Animated.View style={[{ height: BAR.line, backgroundColor: colour }, width]} />
      ) : null}
    </View>
  );
}

/** On the night of the last scene, in both themes: the app's own buttons are drawn for its pages. */
function SceneButton({
  label,
  icon: Icon,
  filled,
  onPress,
}: {
  label: string;
  icon?: LucideIcon;
  filled?: boolean;
  onPress: () => void;
}) {
  const ink = filled ? YEAR_COLOURS.night.ground : YEAR_COLOURS.night.ink;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.button,
        filled ? { height: 52, backgroundColor: YEAR_COLOURS.night.ink } : styles.outlined,
        pressed && { opacity: 0.6 },
      ]}
    >
      {Icon ? <Icon size={19} strokeWidth={2.2} color={ink} /> : null}
      <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontSize: filled ? 16 : 15, fontWeight: '700', color: ink }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  taps: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', zIndex: 3 },
  bar: { position: 'absolute', left: 16, right: 16, zIndex: 4 },
  lines: { flexDirection: 'row', gap: 4 },
  line: { flex: 1, height: BAR.line, borderRadius: 2, overflow: 'hidden' },
  row: { height: BAR.row, flexDirection: 'row', alignItems: 'center', marginRight: -10 },
  title: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  // The screen's width, not the stage's: a squat phone narrows the drawing, and
  // two buttons side by side have no width to give.
  actions: { position: 'absolute', left: ACTIONS.inset, right: ACTIONS.inset, gap: 12, zIndex: 4 },
  pair: { flexDirection: 'row', gap: 12 },
  button: { borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  outlined: { flex: 1, height: 48, borderWidth: 1.5, borderColor: 'rgba(255, 248, 244, 0.5)' },
});
