/**
 * React Native's Pressable, taking a style that depends on whether it is
 * pressed.
 *
 * NativeWind wraps every Pressable to read `className`, and on a phone that
 * wrapper drops a style given as a function: `style={({ pressed }) => ...}`
 * reached the screen as no style at all. Every editor button lost its size,
 * padding and background, so the tool strip and the top bar bunched up to
 * the left. Here the pressed state is kept in this component and the wrapper
 * only ever sees a plain style.
 */
import { forwardRef, useState, type ElementRef, type ReactNode } from 'react';
import { Pressable as NativePressable, type GestureResponderEvent, type PressableProps, type PressableStateCallbackType, type StyleProp, type ViewStyle } from 'react-native';

type State = PressableStateCallbackType;

export type EditorPressableProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle> | ((state: State) => StyleProp<ViewStyle>);
  children?: ReactNode | ((state: State) => ReactNode);
};

export const Pressable = forwardRef<ElementRef<typeof NativePressable>, EditorPressableProps>(function Pressable(
  { style, children, onPressIn, onPressOut, ...rest },
  ref,
) {
  const [pressed, setPressed] = useState(false);
  const state: State = { pressed };
  return (
    <NativePressable
      ref={ref}
      {...rest}
      onPressIn={(event: GestureResponderEvent) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={typeof style === 'function' ? style(state) : style}
    >
      {typeof children === 'function' ? children(state) : children}
    </NativePressable>
  );
});
