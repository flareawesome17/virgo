import { useCallback, useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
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

/** The tallest a toast gets (three lines), with its air: what has to fit above a sheet. */
const ROOM = 104;

/** The open sheets, in the order they opened, and how tall each one stands. */
const sheets = new Map<symbol, number>();
const sheetWatchers = new Set<() => void>();
const topSheet = () => [...sheets.values()].pop() ?? 0;

/**
 * For a sheet: says how tall it is while it is open, and 0 once it is leaving.
 * A toast then sits above it. Over it, "Marked paid" hid the buttons of the
 * sheet that the payment had opened.
 */
export function useToastAbove(): (height: number) => void {
  const [me] = useState(() => Symbol());
  const say = useCallback(
    (height: number) => {
      if ((sheets.get(me) ?? 0) === height) return;
      if (height > 0) sheets.set(me, height);
      else sheets.delete(me);
      sheetWatchers.forEach((tell) => tell());
    },
    [me],
  );
  useEffect(() => () => say(0), [say]);
  return say;
}

/** Everywhere a toast could be drawn, in the order they opened. The last one draws it. */
const places: symbol[] = [];
const watchers = new Set<() => void>();

function usePlaceOnTop(active: boolean): boolean {
  const [me] = useState(() => Symbol());
  const [onTop, setOnTop] = useState(false);
  useEffect(() => {
    if (!active) return;
    const look = () => setOnTop(places[places.length - 1] === me);
    places.push(me);
    watchers.add(look);
    watchers.forEach((tell) => tell());
    return () => {
      places.splice(places.indexOf(me), 1);
      watchers.delete(look);
      setOnTop(false);
      watchers.forEach((tell) => tell());
    };
  }, [active, me]);
  return onTop;
}

/**
 * Draws the app's toast (src/lib/toast.ts). Mounted once, at the root, above
 * the navigator; on iOS inside a FullWindowOverlay, or a toast raised from a
 * sheet would be drawn underneath it.
 *
 * Android has no such overlay: a Modal is a window of its own, above anything
 * the root draws, so "Copied" from inside a sheet was read out and never seen.
 * There a Modal draws the toast itself, with `ToastInModal`.
 */
export function ToastHost() {
  return <ToastBar active />;
}

/**
 * The last child of a <Modal> that stays open while things are done in it.
 * `active` is false once it is leaving, so what it says on its way out is
 * drawn by the screen that is left.
 */
export function ToastInModal({ active = true }: { active?: boolean }) {
  return Platform.OS === 'ios' ? null : <ToastBar active={active} />;
}

function ToastBar({ active }: { active: boolean }) {
  const [current, setShown] = useState<ShownToast | null>(null);
  const onTop = usePlaceOnTop(active);
  const shown = onTop ? current : null;
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [sheet, setSheet] = useState(topSheet);
  useEffect(() => {
    const look = () => setSheet(topSheet());
    sheetWatchers.add(look);
    look();
    return () => {
      sheetWatchers.delete(look);
    };
  }, []);

  // Over the keyboard, not behind it: a form's "Couldn't save" came up where
  // only the space bar could see it.
  const [keyboard, setKeyboard] = useState(0);

  useEffect(() => subscribeToast(setShown), []);

  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const shows = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) =>
      // Android measures its keyboard from above the navigation bar.
      setKeyboard(event.endCoordinates.height + (ios ? 0 : insets.bottom)),
    );
    const hides = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(0));
    return () => {
      shows.remove();
      hides.remove();
    };
  }, [insets.bottom]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => dismissToast(shown.id), shown.duration);
    return () => clearTimeout(timer);
  }, [shown]);

  // Above an open sheet, when there is room for it there. A sheet's height has
  // the phone's bottom edge in it already.
  const overSheet = keyboard + sheet + 12;
  const aboveSheet = sheet > 0 && overSheet + ROOM < windowHeight - insets.top;

  const bar = shown ? (
    <Animated.View
      key={shown.id}
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(140)}
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 20,
        right: 20,
        bottom: aboveSheet ? overSheet : (keyboard || insets.bottom) + (shown.bottom ?? CLEAR_OF_FOOTER),
      }}
    >
      <Pressable
        onPress={() => dismissToast(shown.id)}
        // Read out once by announce(); not a second time as a control.
        accessible={false}
        testID="app-toast"
        className="flex-row items-center gap-2.5 rounded-[14px] min-h-[52px] active:opacity-60"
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
        <Text className="flex-1 text-body py-3.5" style={{ color: INK }} numberOfLines={3}>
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
            className="min-h-[36px] px-4 rounded-full items-center justify-center active:opacity-60"
            style={{ backgroundColor: 'rgba(255, 248, 244, 0.14)' }}
          >
            <Text className="text-meta font-semibold" style={{ color: INK }}>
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
