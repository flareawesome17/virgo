import { useContext } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import {
  BottomTabBarHeightCallbackContext,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { CommonActions } from '@react-navigation/native';
import { useTheme } from '@/src/hooks';
import { useChrome } from '@/src/providers/ChromeProvider';
import { PALETTES } from '@/theme';

/**
 * iOS 26 geometry: a capsule floating 21pt in from the sides and up from the
 * bottom edge — inside the home-indicator zone, as the system bar sits. Tab
 * screens already end their scroll content 120pt up, which clears the 83pt
 * this takes, so none of them needed to change.
 */
const INSET = 21;
const HEIGHT = 54;
/** iPad (supportsTablet) — a capsule the width of the screen is a shelf. */
const MAX_WIDTH = 480;

/**
 * The bottom bar on iOS: a floating, rounded capsule rather than a strip.
 *
 * Android keeps the stock bar untouched — _layout.tsx only routes iOS here —
 * so this has to reproduce what BottomTabBar does for the routes it draws:
 * the same tabPress/tabLongPress events (a focused tab pops to its root
 * through them), the same navigate action, the options' icons and badges.
 *
 * It is opaque on purpose. Real Liquid Glass needs a native
 * module and so a store build; this ships as an update and the material can
 * change underneath it later without the layout moving.
 */
export function AppTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const setTabBarHeight = useContext(BottomTabBarHeightCallbackContext);
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  // expo-router turns `href: null` into a hidden item style. The stock bar
  // honours that itself; a custom one would otherwise draw Dashboard, Jobs,
  // network and chat as tabs.
  const routes = state.routes.filter(
    (route) =>
      StyleSheet.flatten(descriptors[route.key].options.tabBarItemStyle)?.display !== 'none',
  );
  // Dashboard and Jobs live in the top bar, so while one of them is showing
  // no bottom tab is selected — the same as the stock bar did.
  const focusedKey = state.routes[state.index]?.key;
  const { hidden } = useChrome();

  // Slid out rather than faded: it is already floating clear of the content,
  // so there is somewhere to go. On the UI thread, from the same value the
  // scrolling drives there, so it moves with the list rather than after it.
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: hidden.value * (HEIGHT + INSET * 2) }],
    // Gone before it reaches the edge, so it never sits half-cut by it.
    opacity: interpolate(hidden.value, [0, 0.7], [1, 0], 'clamp'),
  }));

  return (
    <Animated.View
      pointerEvents="box-none"
      // Reported so useBottomTabBarHeight() means the space to keep clear,
      // including the gap under the capsule, not the capsule alone. It keeps
      // reporting the same height while hidden: a list that reflowed every
      // time the bar went would jump under the finger that sent it away.
      onLayout={(e) => setTabBarHeight?.(e.nativeEvent.layout.height + INSET)}
      style={[
        {
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: INSET,
          paddingHorizontal: INSET,
          alignItems: 'center',
        },
        slide,
      ]}
    >
      <View
        accessibilityRole="tablist"
        // Opaque until it can blur: at 95% with nothing blurring the content
        // behind it, rows scrolling underneath ghost through the labels.
        className="flex-row rounded-full border-border/40 bg-card"
        style={{
          width: '100%',
          maxWidth: MAX_WIDTH,
          height: HEIGHT,
          padding: 4,
          borderWidth: StyleSheet.hairlineWidth,
          shadowColor: '#000',
          shadowOpacity: isDark ? 0.35 : 0.12,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        {routes.map((route, i) => {
          const { options } = descriptors[route.key];
          const focused = route.key === focusedKey;
          const color = focused ? palette.primary : palette.foreground;
          const label =
            typeof options.tabBarLabel === 'string'
              ? options.tabBarLabel
              : (options.title ?? route.name);
          const badge = options.tabBarBadge;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!focused && !event.defaultPrevented) {
              navigation.dispatch({
                ...CommonActions.navigate(route),
                target: state.key,
              });
            }
          };
          const onLongPress = () => {
            navigation.emit({ type: 'tabLongPress', target: route.key });
          };

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={onLongPress}
              // 'tab' carries no trait on iOS, so VoiceOver would read the
              // name alone. The stock bar uses button plus "tab, n of m" in
              // the label for the same reason.
              accessibilityRole="button"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={
                options.tabBarAccessibilityLabel ??
                `${label}${badge != null ? `, ${badge} new` : ''}, tab, ${i + 1} of ${routes.length}`
              }
              // The name does not grow with Dynamic Type (the capsule is a
              // fixed height); holding a tab shows the enlarged label instead,
              // as the system bar does.
              accessibilityShowsLargeContentViewer
              accessibilityLargeContentTitle={label}
              testID={options.tabBarButtonTestID}
              // The lozenge behind the selected tab is how iOS 26 marks it —
              // tint alone is easy to miss on a bar this light.
              className={`flex-1 items-center justify-center rounded-full active:opacity-60 ${
                focused ? 'bg-foreground/10' : ''
              }`}
            >
              {/* Where you are, in a word; the rest are icons. Five names do
                  not fit across a phone at a size anybody can read, but one
                  does, and a new person learns the others by visiting them.
                  Every tab is still named to a screen reader, and holding one
                  shows its name enlarged. */}
              <View>
                {options.tabBarIcon?.({ focused, color, size: 25 })}
                {badge != null && (
                  <View
                    className="absolute h-[18px] min-w-[18px] items-center justify-center rounded-full bg-action px-[5px]"
                    style={{ top: -6, left: 16 }}
                  >
                    <Text maxFontSizeMultiplier={1.3} className="text-action-foreground text-eyebrow font-bold">
                      {badge}
                    </Text>
                  </View>
                )}
              </View>
              {focused ? <TabName>{label}</TabName> : null}
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}

/** The name under the selected tab, on both bars. Keep a tab's title to one short word. */
export function TabName({ children }: { children: string }) {
  return (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      className="text-primary text-eyebrow font-semibold"
    >
      {children}
    </Text>
  );
}
