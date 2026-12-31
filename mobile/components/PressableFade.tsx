import type { ReactNode } from 'react';
import {
  Pressable,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** In quickly, so the press is acknowledged under the finger; out gently. */
const PRESS_IN = { duration: 90 };
const RELEASE = { duration: 180 };
/** What `active:opacity-60` comes to: the app's one answer to a press. */
const PRESSED = 0.6;
/** Something that cannot be pressed now. Ten of its callers never said so. */
const OFF = 0.5;

type Props = Omit<PressableProps, 'style' | 'children'> & {
  /** The look: background, border, padding, radius. Drawn on the inner view. */
  className?: string;
  /**
   * Where it sits: flex, width, margins. On the outer view, the one that
   * fades, so it takes a plain style, never classes (see below).
   */
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

/**
 * A Pressable that dims under the finger, smoothly: for a card, a chip, a
 * whole row, where `active:opacity-60` would blink.
 *
 * It used to shrink, by nine different amounts, while the rest of the app
 * dimmed. One answer to a press now.
 *
 * Two layers, deliberately. The outer one is Reanimated's and carries only
 * the fade and a plain `style`; the inner one is a plain View with the
 * `className`. NativeWind does not reach Reanimated's components, and would
 * flatten an animated style into its own object if it did, so the classes
 * never meet the animation, and it behaves the same on a phone as on the web.
 *
 * Do not put `active:` classes in `className`: on a View they turn it into a
 * Pressable of its own, which would take the touch.
 */
export function PressableFade({ className, style, onPressIn, onPressOut, disabled, children, ...rest }: Props) {
  const pressed = useSharedValue(0);
  const fade = useAnimatedStyle(() => ({ opacity: disabled ? OFF : 1 - (1 - PRESSED) * pressed.value }));

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={(event: GestureResponderEvent) => {
        pressed.value = withTiming(1, PRESS_IN);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        pressed.value = withTiming(0, RELEASE);
        onPressOut?.(event);
      }}
      style={[style, fade]}
    >
      <View className={className}>{children}</View>
    </AnimatedPressable>
  );
}
