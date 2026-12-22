import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { CircleAlertIcon, CircleCheckIcon, CloudOffIcon } from 'lucide-react-native';
import { PALETTES } from '@/theme';
import { dismissToast, subscribeToast, type ShownToast } from '@/src/lib/toast';

/**
 * Clear of the tab bar (49 points) and of a form's pinned button (12 + 52 +
 * 12), with a little air: a toast sits above the buttons, never over them.
 */
const CLEAR_OF_FOOTER = 88;

/** The bar is dark in both themes; this is its ink. */
const BAR = PALETTES.light.foreground;
const INK = PALETTES.light.background;
/** Red that reads on the dark bar: the dark theme's text red. */
const RED_ON_DARK = PALETTES.dark.destructive;

/**
 * Draws the app's toast (src/lib/toast.ts). Mounted once, at the root, above
 * the navigator; on iOS inside a FullWindowOverlay, or a toast raised from a
 * sheet would be drawn underneath it.
 */
export function ToastHost() {
  const [shown, setShown] = useState<ShownToast | null>(null);
  const insets = useSafeAreaInsets();

  useEffect(() => subscribeToast(setShown), []);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => dismissToast(shown.id), shown.duration);
    return () => clearTimeout(timer);
  }, [shown]);

  const bar = shown ? (
    <Animated.View
      key={shown.id}
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(140)}
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: shown.bottom ?? insets.bottom + CLEAR_OF_FOOTER,
      }}
    >
      <Pressable
        onPress={() => dismissToast(shown.id)}
        // Read out once by announce(); not a second time as a control.
        accessible={false}
        testID="app-toast"
        className="flex-row items-center gap-2.5 rounded-2xl min-h-[52px] active:opacity-60"
        style={{
          paddingLeft: shown.icon === 'none' ? 16 : 14,
          paddingRight: shown.action ? 8 : 16,
          backgroundColor: BAR,
          shadowColor: '#000',
          shadowOpacity: 0.25,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 8 },
          elevation: 6,
        }}
      >
        {shown.icon === 'none' ? null : shown.icon === 'offline' ? (
          <CloudOffIcon size={20} color={RED_ON_DARK} />
        ) : shown.icon === 'failed' ? (
          <CircleAlertIcon size={20} color={RED_ON_DARK} />
        ) : (
          <CircleCheckIcon size={20} color={INK} />
        )}
        <Text className="flex-1 text-body leading-5 py-3.5" style={{ color: INK }} numberOfLines={3}>
          {shown.text}
        </Text>
        {shown.action ? (
          <Pressable
            onPress={() => {
              const act = shown.action!;
              dismissToast(shown.id);
              act.onPress();
            }}
            accessibilityRole="button"
            accessibilityLabel={shown.action.label}
            hitSlop={8}
            className="h-9 px-3 rounded-[10px] items-center justify-center active:opacity-60"
            style={{ backgroundColor: 'rgba(255, 248, 244, 0.14)' }}
          >
            <Text className="text-body font-semibold" style={{ color: INK }}>
              {shown.action.label}
            </Text>
          </Pressable>
        ) : null}
      </Pressable>
    </Animated.View>
  ) : null;

  if (Platform.OS === 'ios') {
    return <FullWindowOverlay>{bar}</FullWindowOverlay>;
  }
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      {bar}
    </View>
  );
}
