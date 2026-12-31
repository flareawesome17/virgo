import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { RemoteImage } from '@/components/RemoteImage';
import { Confetti, NightSky, Paper, PrintedPhoto } from '@/components/year/YearArt';
import { STAGE, YEAR_COLOURS, type YearScene } from '@/src/lib/year-wrap';

/**
 * One scene of the clip, drawn on a 390 x 844 stage and sized to the phone.
 *
 * Every measure is multiplied by the stage's scale rather than the whole
 * thing being scaled by a transform, which would blur the words on any phone
 * wider than the drawing.
 */

/** Where the drawing starts under the bar, and where the last of it ends. */
const TOP = 126;
const BOTTOM = 822;
/** The buttons on the last scene: Share, then the two under it. Real points, whatever the scale. */
export const ACTIONS = { height: 112, top: 704, inset: 24 } as const;

export interface Stage {
  width: number;
  height: number;
  /** How much larger than drawn. */
  k: number;
  /** Where the stage's own corner lands. */
  x: number;
  y: number;
}

/**
 * The stage on this screen: everything that has to be read sits between the
 * bar and the home indicator. A squatter phone gets a narrower stage with the
 * ground on both sides of it; a taller one shares what is left over.
 */
export function stageFor(width: number, height: number, barBottom: number, insetBottom: number): Stage {
  const room = height - barBottom - Math.max(insetBottom - 6, 10);
  const k = Math.min(width / STAGE.width, room / (BOTTOM - TOP));
  return {
    width,
    height,
    k,
    x: (width - STAGE.width * k) / 2,
    y: barBottom - TOP * k + (room - (BOTTOM - TOP) * k) / 2,
  };
}

/**
 * How far the last scene's words and town move up on a small phone, where the
 * buttons keep a finger's height and the drawing around them shrinks.
 */
export const makeRoom = (k: number) => Math.max(0, ACTIONS.height * (1 - k));

/** What the scene says, for a screen reader: the picture has no words of its own. */
export function sceneWords(scene: YearScene): string {
  const said = [scene.headline.join(' ')];
  // One face alone is already named in the headline.
  if (scene.kind === 'people' && scene.faces.length > 1) said.push(scene.faces.map((face) => face.name).join(', '));
  // "and 38 films" carries on the sentence before it.
  if (scene.sub?.startsWith('and ')) said[said.length - 1] += `, ${scene.sub}`;
  else if (scene.sub) said.push(scene.sub);
  if (scene.kind === 'albums' && scene.album) said.push(`Your biggest one, ${scene.album.name}`, scene.album.line);
  return said.map((part) => (/[.!?]$/.test(part) ? part : `${part}.`)).join(' ');
}

const OPEN_CLEAR = [
  [0, 40, 390, 330],
  [30, 330, 360, 740],
] as const;
const MONTH_CLEAR = [
  [0, 40, 390, 292],
  [10, 292, 380, 844],
] as const;

export const YearSceneView = memo(function YearSceneView({
  scene,
  stage,
  active,
  onReady,
}: {
  scene: YearScene;
  stage: Stage;
  /** In front. Mounted before that, so its photographs are there when it comes. */
  active: boolean;
  /** Every photograph is on the screen, or never will be. */
  onReady?: () => void;
}) {
  const { k, x, y, width, height } = stage;
  const { ground, ink, soft } = YEAR_COLOURS[scene.ground];
  const at = (left: number, top: number) => ({ position: 'absolute' as const, left: x + left * k, top: y + top * k });

  const wanted = scene.prints.length + (scene.kind === 'people' ? scene.faces.filter((f) => f.avatarUrl).length : 0);
  const settled = useRef(0);
  const onSettled = useCallback(() => {
    settled.current += 1;
    if (settled.current >= wanted) onReady?.();
  }, [wanted, onReady]);
  useEffect(() => {
    if (wanted === 0) onReady?.();
  }, [wanted, onReady]);

  const ending = scene.kind === 'end';
  const up = ending ? makeRoom(k) : 0;
  const bursts = useMemo(
    () =>
      (
        [
          [196, 268, 128, 16],
          [56, 180, 58, 12],
          [336, 164, 64, 12],
        ] as const
      ).map(([bx, by, r, n]) => [x + bx * k, y + by * k, r * k, n] as const),
    [x, y, k],
  );
  const base = y + 560 * k - up;
  const towns = useMemo(() => [[0, base, width] as const], [base, width]);

  return (
    <View
      accessible={active}
      accessibilityLabel={active ? sceneWords(scene) : undefined}
      style={[StyleSheet.absoluteFill, { backgroundColor: ground, overflow: 'hidden' }]}
    >
      {scene.kind === 'open' ? (
        <View style={at(0, 0)}>
          <Confetti {...STAGE} count={34} seed={77} clear={OPEN_CLEAR} scale={k} />
        </View>
      ) : scene.kind === 'month' ? (
        <View style={at(0, 0)}>
          <Confetti {...STAGE} count={18} seed={1234} clear={MONTH_CLEAR} scale={k} />
        </View>
      ) : ending ? (
        <View style={StyleSheet.absoluteFill}>
          <NightSky width={width} height={height} bursts={bursts} towns={towns} colours="scene" ground={base} />
        </View>
      ) : null}

      {ending ? (
        <View style={[at(5, 574), { width: 380 * k, marginTop: -up }]}>
          <Headline lines={scene.headline} size={scene.headlineSize * k} colour={ink} align="center" />
          <Line size={16 * k} lineHeight={22 * k} colour={soft} align="center" style={{ marginTop: 8 * k }}>
            {scene.sub}
          </Line>
        </View>
      ) : (
        <View style={[at(24, scene.kind === 'open' ? 134 : 128), { width: 354 * k }]}>
          <Headline lines={scene.headline} size={scene.headlineSize * k} colour={ink} />
          {scene.sub ? <Sub scene={scene} k={k} colour={soft} /> : null}
        </View>
      )}

      {scene.prints.map((print, i) => (
        <Settle key={print.photo.fileKey} index={i} active={active} style={at(print.x, print.y)}>
          <PrintedPhoto
            photo={print.photo}
            width={print.width * k}
            height={print.height * k}
            border={print.border * k}
            turn={print.turn}
            onSettled={onSettled}
          />
        </Settle>
      ))}

      {scene.kind === 'people'
        ? scene.faces.map((face, i) => (
            <Settle key={face.id} index={i} active={active} style={at(face.x, face.y)}>
              <Paper
                width={face.width * k}
                height={face.height * k}
                border={8 * k}
                turn={face.turn}
                caption={face.name}
                captionSize={(face.width > 200 ? 22 : 17) * k}
              >
                {face.avatarUrl ? (
                  <RemoteImage
                    source={{ uri: face.avatarUrl }}
                    contentFit="cover"
                    onLoad={onSettled}
                    onError={onSettled}
                    style={{ flex: 1, backgroundColor: YEAR_COLOURS.peach.ground }}
                  />
                ) : (
                  <Initial name={face.name} size={face.width * 0.36 * k} />
                )}
              </Paper>
            </Settle>
          ))
        : null}

      {scene.kind === 'albums' && scene.album ? (
        <View style={[at(24, 684), { width: 350 * k }]}>
          <Line size={17 * k} lineHeight={22 * k} weight="600" colour={soft}>
            Your biggest one
          </Line>
          <Headline lines={[scene.album.name]} size={32 * k} tall={1.15} colour={ink} />
          <Line size={17 * k} lineHeight={24 * k} colour={soft} style={{ marginTop: 4 * k }}>
            {scene.album.line}
          </Line>
        </View>
      ) : null}
    </View>
  );
});

/** Somebody without a picture: their initial, as everywhere else in the app. */
function Initial({ name, size }: { name: string; size: number }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: YEAR_COLOURS.peach.ground }}>
      <Text allowFontScaling={false} style={{ fontSize: size, fontWeight: '700', color: YEAR_COLOURS.clay.ground }}>
        {(name.trim().charAt(0) || '?').toUpperCase()}
      </Text>
    </View>
  );
}

/** The line under a headline: a sentence on the first scene, a count on the others. */
function Sub({ scene, k, colour }: { scene: YearScene; k: number; colour: string }) {
  const count = scene.kind === 'photos' || scene.kind === 'month';
  return (
    <Line
      size={(count ? 22 : 18) * k}
      lineHeight={(count ? 28 : 25) * k}
      weight={count || scene.kind === 'people' ? '600' : '500'}
      colour={colour}
      lines={scene.kind === 'open' ? 2 : 1}
      style={{ marginTop: (scene.kind === 'people' ? 2 : 7) * k, maxWidth: scene.kind === 'open' ? 300 * k : undefined }}
    >
      {/* The last word never on a line of its own. */}
      {scene.sub?.replace(/ (\S+)$/, '\u00A0$1')}
    </Line>
  );
}

/** One line each, shrunk a little when the phone's own letters run wider than the ones it was measured with. */
function Headline({
  lines,
  size,
  colour,
  align = 'left',
  tall = 1.04,
}: {
  lines: string[];
  size: number;
  colour: string;
  align?: TextStyle['textAlign'];
  tall?: number;
}) {
  // Lines this tight cut the tails off a y and a p. The room below is given
  // back to the next line, so the lines stay where they were drawn.
  const tail = Math.round(size * 0.14);
  return lines.map((line, i) => (
    <Text
      key={i}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      allowFontScaling={false}
      style={{
        fontSize: size,
        lineHeight: Math.round(size * tall),
        paddingBottom: tail,
        marginBottom: -tail,
        fontWeight: '800',
        letterSpacing: -0.04 * size,
        textAlign: align,
        color: colour,
        includeFontPadding: false,
      }}
    >
      {line}
    </Text>
  ));
}

function Line({
  size,
  lineHeight,
  colour,
  weight = '500',
  align = 'left',
  lines = 1,
  style,
  children,
}: {
  size: number;
  lineHeight: number;
  colour: string;
  weight?: TextStyle['fontWeight'];
  align?: TextStyle['textAlign'];
  lines?: number;
  style?: TextStyle;
  children: ReactNode;
}) {
  return (
    <Text
      numberOfLines={lines}
      adjustsFontSizeToFit={lines === 1}
      minimumFontScale={0.7}
      allowFontScaling={false}
      style={[{ fontSize: size, lineHeight, fontWeight: weight, textAlign: align, color: colour }, style]}
    >
      {children}
    </Text>
  );
}

/**
 * A print arriving: it fades in and comes the last few points down, once, and
 * then lies still. With Reduce Motion on it is simply there.
 */
function Settle({
  index,
  active,
  style,
  children,
}: {
  index: number;
  active: boolean;
  style: { position: 'absolute'; left: number; top: number };
  children: ReactNode;
}) {
  const laid = useSharedValue(0);
  useEffect(() => {
    if (active) laid.value = withDelay(80 + index * 70, withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) }));
  }, [active, index, laid]);
  const arrive = useAnimatedStyle(() => ({
    opacity: laid.value,
    transform: [{ translateY: (laid.value - 1) * 10 }],
  }));
  return (
    <Animated.View needsOffscreenAlphaCompositing style={[style, arrive]}>
      {children}
    </Animated.View>
  );
}
