import { runOnJS, KeyboardState, useAnimatedKeyboard, useAnimatedReaction } from 'react-native-reanimated';
import { useWindowInsets } from '@/src/lib/window-insets';

/**
 * Android: how tall the keyboard is, each time that changes while it is up.
 *
 * React Native says when the keyboard opens and closes and nothing between, so
 * going from an amount (a number pad) to a name (letters, with a row of
 * suggestions above) grew the keyboard over the button that had been lifted
 * clear of the shorter one. Reanimated hears of every change.
 *
 * It draws nothing. A component rather than a hook so that only Android has it:
 * iOS sends its own event for a change of height, and the web has no keyboard
 * to follow. In a Modal it hears nothing: that is a window of its own (see
 * heightAfterSort).
 */
export function AndroidKeyboardHeight({ onHeight }: { onHeight: (height: number, bar: number) => void }) {
  const { height, state } = useAnimatedKeyboard();
  // Covered by the keyboard, and counted in its height here.
  const bar = useWindowInsets().bottom;
  useAnimatedReaction(
    () => (state.value === KeyboardState.OPEN ? height.value : 0),
    (now, before) => {
      if (now > 0 && now !== before) runOnJS(onHeight)(now, bar);
    },
    [bar, onHeight],
  );
  return null;
}
