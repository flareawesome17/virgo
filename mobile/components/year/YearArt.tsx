import { memo, useId, useMemo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { RemoteImage } from '@/components/RemoteImage';
import type { YearPhoto } from '@/src/api';
import { FEATHER_PATH, RAY_STOPS, TOWN, TOWN_COLOURS, YEAR_COLOURS, confetti, firework } from '@/src/lib/year-wrap';

/**
 * What "Your 2026" is drawn from: feathers of Virgo's logo as confetti and as
 * fireworks, the town under them, and photographs printed with a white border.
 *
 * Nothing in here moves. On an iPhone a tilt or a bob reads as the screen
 * shaking; the turn of a print is how it was laid down, and it stays there.
 */

type Box = readonly [number, number, number, number];

/** Loose feathers over a box, always the same ones for a seed. Nothing lands in `clear`. */
export const Confetti = memo(function Confetti({
  width,
  height,
  count,
  seed,
  clear,
  scale = 1,
}: {
  width: number;
  height: number;
  count: number;
  seed: number;
  clear?: readonly Box[];
  /** Drawn at `width` x `height`, shown this many times larger. */
  scale?: number;
}) {
  const feathers = useMemo(() => confetti(width, height, count, seed, clear), [width, height, count, seed, clear]);
  return (
    <Svg width={width * scale} height={height * scale} viewBox={`0 0 ${width} ${height}`}>
      {feathers.map((feather, i) => (
        <Path key={i} d={FEATHER_PATH} fill={feather.colour} transform={feather.transform} />
      ))}
    </Svg>
  );
});

/** x, y, radius, how many long rays. */
export type Burst = readonly [number, number, number, number];
/** Where a town stands: its left edge, its base line, its width. */
export type TownSpot = readonly [number, number, number];

/** Fireworks over the town. One picture, so nothing is cut where one town meets the next. */
export const NightSky = memo(function NightSky({
  width,
  height,
  bursts,
  towns,
  colours,
  ground,
}: {
  width: number;
  height: number;
  bursts: readonly Burst[];
  towns: readonly TownSpot[];
  colours: keyof typeof TOWN_COLOURS;
  /** Fills from here to the foot with the ground the town stands on. */
  ground?: number;
}) {
  // A gradient is found by its name, and more than one sky can be mounted.
  const ray = `ray${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const rays = useMemo(() => bursts.flatMap(([x, y, r, n]) => firework(x, y, r, n)), [bursts]);
  const paint = TOWN_COLOURS[colours];
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <LinearGradient id={ray} x1="0" y1="1" x2="0" y2="0">
          {RAY_STOPS.map((stop) => (
            <Stop key={stop.at} offset={stop.at} stopColor={stop.colour} />
          ))}
        </LinearGradient>
      </Defs>
      {rays.map(({ transform }, i) => (
        <Path key={i} d={FEATHER_PATH} fill={`url(#${ray})`} transform={transform} />
      ))}
      {towns.map(([x, y, w]) => (
        <G key={x} transform={`translate(${x} ${y}) scale(${(w / TOWN.width).toFixed(4)}) translate(0 ${-TOWN.height})`}>
          <Path d={TOWN.back} fill={paint.back} />
          <Path d={TOWN.front} fill={paint.front} />
          {TOWN.windows.map(([left, top, across, down]) => (
            <Rect key={`${left}-${top}`} x={left} y={top} width={across} height={down} rx={1} fill={paint.lit} />
          ))}
          {TOWN.palms.map((palm) => (
            <G key={palm.trunk}>
              <Path d={palm.trunk} stroke={paint.front} strokeWidth={4} strokeLinecap="round" fill="none" />
              {palm.fronds.map((frond) => (
                <Path key={frond} d={TOWN.frond} fill={paint.front} transform={frond} />
              ))}
            </G>
          ))}
        </G>
      ))}
      {ground !== undefined ? (
        <Rect x={0} y={ground - 1} width={width} height={height - ground + 1} fill={paint.front} />
      ) : null}
    </Svg>
  );
});

/** A print on the table: white paper, a soft shadow, laid down a little crooked. */
export function Paper({
  width,
  height,
  turn,
  border,
  caption,
  captionSize = 17,
  children,
}: {
  width: number;
  height: number;
  /** Degrees. */
  turn: number;
  border: number;
  /** Written under the picture, inside the paper. */
  caption?: string;
  captionSize?: number;
  children: ReactNode;
}) {
  const written = Math.round(captionSize * 2.3);
  return (
    <View
      style={{
        width,
        height,
        padding: border,
        paddingBottom: caption ? 0 : border,
        backgroundColor: 'white',
        borderRadius: 4,
        shadowColor: '#000',
        shadowOpacity: 0.2,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 7 },
        elevation: 6,
        transform: [{ rotate: `${turn}deg` }],
      }}
    >
      <View style={{ flex: 1, borderRadius: 2, overflow: 'hidden' }}>{children}</View>
      {caption ? (
        <Text
          numberOfLines={1}
          // Written on the paper, which does not grow with the system's text.
          allowFontScaling={false}
          style={{
            height: written,
            lineHeight: written,
            fontSize: captionSize,
            fontWeight: '600',
            textAlign: 'center',
            color: YEAR_COLOURS.peach.ink,
          }}
        >
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

export function PrintedPhoto({
  photo,
  small,
  onSettled,
  ...paper
}: {
  photo: YearPhoto;
  width: number;
  height: number;
  turn: number;
  border: number;
  /** The thumbnail is enough for one drawn this small. */
  small?: boolean;
  /** It is on the screen, or it never will be. */
  onSettled?: () => void;
}) {
  return (
    <Paper {...paper}>
      <RemoteImage
        source={{ uri: small ? photo.thumbUrl : photo.url }}
        placeholder={photo.blurDataUrl ? { uri: photo.blurDataUrl } : undefined}
        placeholderContentFit="cover"
        contentFit="cover"
        transition={160}
        onLoad={onSettled}
        onError={onSettled}
        style={{ flex: 1, backgroundColor: YEAR_COLOURS.peach.ground }}
      />
    </Paper>
  );
}
