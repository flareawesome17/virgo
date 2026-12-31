import { createContext, useContext, type ReactNode, type Ref } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AndroidKeyboardHeight } from '@/components/AndroidKeyboardHeight';
import { useKeyboardAwareScroll, useKeyboardUp } from '@/src/lib/keyboard';

type Keyboard = ReturnType<typeof useKeyboardAwareScroll>;

const KeyboardContext = createContext<Keyboard | null>(null);

/**
 * What a field calls when it takes focus or grows a line, so the form keeps it
 * above the keyboard. Outside a KeyboardFrame, nothing. FormInput and the
 * other shared fields call it themselves; a screen's own TextInput gives
 * `onFocus={reveal.onFocus}`.
 */
export function useKeyboardReveal() {
  const keyboard = useContext(KeyboardContext);
  return {
    onFocus: keyboard?.onFocus,
    onGrow: keyboard?.onGrow,
  };
}

/**
 * The bottom inset a footer pads for: the home indicator or the navigation
 * bar, or nothing while the keyboard is up, because then the keyboard covers
 * that strip. The chat composer already did this. The forms' footers kept the
 * inset and sat that far above the keyboard: on an Android phone with
 * three-button navigation, 48 points of empty band between the Save button and
 * the keys, taken out of the little room the form had left.
 */
export function useFooterInset(): number {
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  return keyboardUp ? 0 : insets.bottom;
}

/**
 * In place of KeyboardAvoidingView around a form: the scrolling part and the
 * footer under it (a FormFooter, an AuthFrame's buttons) rise with the
 * keyboard, and whatever field is being typed in scrolls clear of it.
 *
 * KeyboardAvoidingView lifted the footer on iOS, but never scrolled the field
 * into what was left: the Notes on a new event, last on the form, stayed under
 * the keyboard. On Android, drawing edge to edge, it often did not lift at all.
 * Put a KeyboardScroll inside, where the ScrollView was, and the footer after
 * it, in the flow: a footer laid over the scrolling part leaves the field being
 * typed in under the footer once the form scrolls it to the keyboard's edge.
 */
export function KeyboardFrame({
  children,
  className = 'flex-1',
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
}) {
  // A screen pushed over this one keeps it mounted: only the one in front moves.
  const navigation = useContext(NavigationContext);
  const keyboard = useKeyboardAwareScroll({
    lifts: true,
    active: () => navigation?.isFocused?.() ?? true,
  });
  return (
    <KeyboardContext.Provider value={keyboard}>
      <View
        ref={keyboard.frameRef}
        onLayout={keyboard.onFrameLayout}
        className={className}
        style={style}
      >
        {/* The keyboard's room comes off this box rather than padding the
            frame. A child pinned with position absolute and bottom 0 is placed
            against its parent's edge and ignores padding, so Edit profile's
            Save stayed under the keyboard on Android while the form rose. */}
        <View style={{ flex: 1, marginBottom: keyboard.lift }}>{children}</View>
        {Platform.OS === 'android' ? <AndroidKeyboardHeight onHeight={keyboard.onKeyboardHeight} /> : null}
      </View>
    </KeyboardContext.Provider>
  );
}

/**
 * Keeps a screen's bottom input above the keyboard: a chat's composer, a
 * post's comment box. Wrap everything under the screen's top inset in it.
 *
 * iOS keeps KeyboardAvoidingView, which follows the keyboard as it moves.
 * Android gets a KeyboardFrame, because KeyboardAvoidingView failed there in
 * both of its modes. "height" shrinks the view by giving it a height with
 * flex: 0, and NativeWind's flex-1 class on it won over that flex: 0, so the
 * view kept its full height and the composer stayed under the keyboard.
 * "padding" works out its padding from the keyboard-hidden event too, and
 * Android reads that position partway through the keyboard going down: about
 * 100 points of empty band stayed under the composer once the keyboard closed.
 * KeyboardFrame measures on the way up and drops to nothing on the way down.
 */
export function KeyboardLift({
  children,
  keyboardVerticalOffset = 0,
}: {
  children: ReactNode;
  /** iOS: where this starts on screen, when something above pushes it down. */
  keyboardVerticalOffset?: number;
}) {
  if (Platform.OS === 'android') return <KeyboardFrame>{children}</KeyboardFrame>;
  return (
    // Flex as a style, not a class: see above.
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} keyboardVerticalOffset={keyboardVerticalOffset}>
      {children}
    </KeyboardAvoidingView>
  );
}

/**
 * The form's ScrollView, inside a KeyboardFrame. Takes everything a ScrollView
 * does; scrolls itself to the field being typed in.
 */
export function KeyboardScroll({
  onScroll,
  scrollRef,
  ...props
}: ScrollViewProps & { scrollRef?: Ref<ScrollView> }) {
  const keyboard = useContext(KeyboardContext);
  if (!keyboard) {
    return <ScrollView ref={scrollRef} onScroll={onScroll} {...props} />;
  }
  return (
    <View ref={keyboard.viewportRef} onLayout={keyboard.onViewportLayout} className="flex-1">
      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        {...props}
        ref={(node) => {
          (keyboard.scrollRef as { current: ScrollView | null }).current = node;
          if (typeof scrollRef === 'function') scrollRef(node);
          else if (scrollRef) (scrollRef as { current: ScrollView | null }).current = node;
        }}
        scrollEventThrottle={props.scrollEventThrottle ?? keyboard.scrollEventThrottle}
        onScroll={(event) => {
          keyboard.onScroll(event);
          onScroll?.(event);
        }}
      />
    </View>
  );
}
