/**
 * The histogram over the photo (board 255), from ⋯. Its corners turn on
 * clipping on the photo itself: red where highlights are pure white, blue
 * where shadows are pure black.
 */
import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Histogram } from '@/src/lib/photo-edit/histogram';
import { EDITOR } from './theme';

const WIDTH = 196;
const HEIGHT = 56;
const BINS = 64;

/** A channel's counts as a filled shape, the tallest bin (ignoring the two ends) at the top. */
function shape(counts: Uint32Array, peak: number): string {
  let d = `M0 ${HEIGHT}`;
  for (let i = 0; i < BINS; i++) {
    let sum = 0;
    for (let j = i * 4; j < i * 4 + 4; j++) sum += counts[j];
    const h = Math.min(1, Math.sqrt(sum / peak)) * HEIGHT;
    d += ` L${((i + 0.5) / BINS) * WIDTH} ${(HEIGHT - h).toFixed(1)}`;
  }
  return `${d} L${WIDTH} ${HEIGHT} Z`;
}

function percent(share: number): string {
  if (share <= 0) return '0%';
  if (share < 0.001) return '<0.1%';
  return `${(share * 100).toFixed(1)}%`;
}

export function HistogramCard({
  histogram,
  clip,
  onClip,
}: {
  histogram: Histogram | null;
  clip: { highlights: boolean; shadows: boolean };
  onClip: (clip: { highlights: boolean; shadows: boolean }) => void;
}) {
  const paths = useMemo(() => {
    if (!histogram) return null;
    let peak = 1;
    for (const counts of [histogram.r, histogram.g, histogram.b]) {
      for (let i = 1; i < BINS - 1; i++) {
        let sum = 0;
        for (let j = i * 4; j < i * 4 + 4; j++) sum += counts[j];
        peak = Math.max(peak, sum);
      }
    }
    return { r: shape(histogram.r, peak), g: shape(histogram.g, peak), b: shape(histogram.b, peak), luma: shape(histogram.luma, peak) };
  }, [histogram]);
  const corner = (which: 'shadows' | 'highlights') => {
    const on = clip[which];
    const colour = which === 'shadows' ? '#2F6BFF' : '#FF3B30';
    return (
      <Pressable className="active:opacity-60"
        onPress={() => onClip({ ...clip, [which]: !on })}
        accessibilityRole="switch"
        accessibilityLabel={which === 'shadows' ? 'Show pure black shadows in blue' : 'Show pure white highlights in red'}
        accessibilityState={{ checked: on }}
        hitSlop={10}
        style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 2, borderColor: colour, backgroundColor: on ? colour : 'transparent' }}
      />
    );
  };
  return (
    <View
      accessibilityLabel={
        histogram
          ? `Histogram. ${percent(histogram.clippedHighlights)} pure white, ${percent(histogram.clippedShadows)} pure black.`
          : 'Histogram'
      }
      style={{ width: WIDTH + 20, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.66)' }}
    >
      <Svg width={WIDTH} height={HEIGHT}>
        {paths && (
          <>
            <Path d={paths.luma} fill="rgba(255,255,255,0.35)" />
            <Path d={paths.r} fill="rgba(255,110,100,0.4)" />
            <Path d={paths.g} fill="rgba(120,220,120,0.35)" />
            <Path d={paths.b} fill="rgba(110,150,255,0.4)" />
          </>
        )}
      </Svg>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 5 }}>
        {corner('shadows')}
        <Text style={{ color: EDITOR.soft, fontSize: 11, fontVariant: ['tabular-nums'] }}>
          {histogram ? `Black ${percent(histogram.clippedShadows)} · White ${percent(histogram.clippedHighlights)}` : '…'}
        </Text>
        {corner('highlights')}
      </View>
    </View>
  );
}
