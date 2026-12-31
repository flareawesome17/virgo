import { useEffect } from 'react';
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useRevealOnMount } from '@/src/providers/ChromeProvider';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

/**
 * The shape of what is coming, while it comes.
 *
 * Tab screens used to show a lone spinner on first load — or, on Workspaces,
 * nothing at all under the bar — and then the whole screen appeared at once.
 * A placeholder in the layout's own shape says what is loading, and the real
 * thing lands where the eye already is.
 *
 * It breathes, slowly, on the UI thread. With Reduce Motion on it holds still.
 */
export function Skeleton({
  className = 'rounded-lg',
  style,
  onDark,
}: {
  /** Shape and radius. The colour is the muted fill, always. */
  className?: string;
  /** Size, by plain style: width and height. */
  style?: StyleProp<ViewStyle>;
  /** On a screen that is dark in both themes, where the light theme's muted would glare. */
  onDark?: boolean;
}) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reduced) return;
    pulse.value = withRepeat(
      withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
    return () => cancelAnimation(pulse);
  }, [reduced, pulse]);

  const breathe = useAnimatedStyle(() => ({ opacity: 1 - pulse.value * 0.45 }));

  // The fill is on a plain View inside: NativeWind does not reach
  // Reanimated's components.
  return (
    <Animated.View style={[style, breathe]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View className={`flex-1 ${onDark ? 'bg-white/10' : 'bg-muted'} ${className}`} />
    </Animated.View>
  );
}

/** Rows of cards — workspaces, jobs, posts, bookings — while a list loads. */
export function CardListSkeleton({ count = 4, onDark }: { count?: number; onDark?: boolean }) {
  useRevealOnMount();
  return (
    <View
      className="px-5 pt-3 gap-4"
      accessible
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
    >
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          className={`flex-row gap-3 rounded-[20px] border p-4 ${onDark ? 'bg-white/5 border-white/10' : 'bg-card border-border/40'}`}
        >
          <Skeleton onDark={onDark} className="rounded-xl" style={{ width: 48, height: 48 }} />
          <View className="flex-1 justify-center gap-2">
            <Skeleton onDark={onDark} style={{ width: '62%', height: 14 }} />
            <Skeleton onDark={onDark} style={{ width: '38%', height: 11 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Rows on their way inside a sheet or a card, where a list of cards would be
 * a card in a card: a picture and two lines each.
 */
export function RowsSkeleton({
  count = 3,
  label = 'Loading',
  className = 'px-5',
}: {
  count?: number;
  label?: string;
  /** The margin of the rows that replace it. */
  className?: string;
}) {
  return (
    <View className={className} accessible accessibilityLabel={label} accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className="min-h-[60px] flex-row items-center gap-3 py-2">
          <Skeleton className="rounded-xl" style={{ width: 44, height: 44 }} />
          <View className="flex-1 gap-2">
            <Skeleton style={{ width: i % 2 ? '44%' : '58%', height: 14 }} />
            <Skeleton style={{ width: '32%', height: 11 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** The feed's posts, while the first page loads. */
export function FeedSkeleton() {
  useRevealOnMount();
  const { width } = useWindowDimensions();
  return (
    <View accessible accessibilityLabel="Loading the feed" accessibilityRole="progressbar">
      {[0, 1].map((i) => (
        <View key={i} className="mb-2 pb-4 bg-card">
          <View className="h-[60px] flex-row items-center gap-[11px] px-5">
            <Skeleton className="rounded-full" style={{ width: 40, height: 40 }} />
            <View className="flex-1 gap-1.5">
              <Skeleton style={{ width: '45%', height: 13 }} />
              <Skeleton style={{ width: '60%', height: 11 }} />
            </View>
          </View>
          <Skeleton className="rounded-none" style={{ width, height: Math.round(width * 1.15) }} />
          <View className="h-12 flex-row items-center gap-5 px-5">
            <Skeleton style={{ width: 40, height: 20 }} />
            <Skeleton style={{ width: 40, height: 20 }} />
          </View>
          <View className="px-5 gap-2">
            <Skeleton style={{ width: '92%', height: 13 }} />
            <Skeleton style={{ width: '70%', height: 13 }} />
          </View>
        </View>
      ))}
    </View>
  );
}
