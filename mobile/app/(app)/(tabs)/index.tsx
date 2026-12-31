import { useContext, useState } from 'react';
import { Platform, RefreshControl, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useComposedEventHandler,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useQueryClient } from '@tanstack/react-query';
import { AppTopBar } from '@/components/AppTopBar';
import { AfterTheShoot, useShootBooking } from '@/components/home/AfterTheShoot';
import { Cover, COVER_DARK, useCoverHeight } from '@/components/home/Cover';
import { YouButton } from '@/components/home/CoverBar';
import { FinishSetupBanner } from '@/components/home/FinishSetupBanner';
import { FirstSteps } from '@/components/home/FirstSteps';
import { OfflineStrip } from '@/components/OfflineStrip';
import { ForThisShoot } from '@/components/home/ForThisShoot';
import { MoneyLine } from '@/components/home/MoneyLine';
import { NewFromPeople } from '@/components/home/NewFromPeople';
import { PickUp } from '@/components/home/PickUp';
import { useHomeDay } from '@/components/home/useHomeDay';
import { WaitingOnYou } from '@/components/home/WaitingOnYou';
import { WorkNearYou } from '@/components/home/WorkNearYou';
import { YourWeek } from '@/components/home/YourWeek';
import { UpdateBanner } from '@/components/UpdateBanner';
import { YearCard } from '@/components/year/YearCard';
import { useBarHeight, useChrome, useChromeScroll, useTabTop } from '@/src/providers/ChromeProvider';

/** Room under the last panel, over the tab bar. */
const CLEARANCE = 24;
/** How much of the scroll the bar and the status strip take to fade in. */
const FADE = 24;

/**
 * Home: the one thing your day is about, over a photograph of it, then
 * whatever is waiting on you.
 *
 * The cover answers the clock (src/lib/home-day.ts), and so does the order
 * under it: with a shoot close, what you need for it comes first; when it is
 * over, what is left to do on it; on a free day, work and people. The week,
 * the month's money and your recent jobs follow, every day.
 *
 * It has no bar of its own to start with — the cover wears one. The ordinary
 * bar takes over once the cover has gone.
 */
export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const tabBarHeight = useContext(BottomTabBarHeightContext) ?? 0;
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const { now, day, events, loading, failed, refetch } = useHomeDay();
  const booking = useShootBooking(day.kind === 'wrap' ? day.event : null);

  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  // Tapping Home again goes back to the top (board 281).
  useTabTop(scrollRef);
  const { hidden } = useChrome();
  const { barHeight, setBarHeight } = useBarHeight();
  const chromeScroll = useChromeScroll();
  const scrollY = useSharedValue(0);
  const trackScroll = useAnimatedScrollHandler((event) => {
    scrollY.value = event.contentOffset.y;
  });
  const onScroll = useComposedEventHandler([chromeScroll, trackScroll]);

  const coverHeight = useCoverHeight();
  // The cover's foot reaches the status bar, and before it the bar under it.
  const stripAt = coverHeight - insets.top;
  const barAt = stripAt - barHeight;
  // Off the cover: dark clock, and the bar can be pressed.
  const [past, setPast] = useState(false);
  useAnimatedReaction(
    () => scrollY.value >= barAt,
    (is, was) => {
      if (is !== was) runOnJS(setPast)(is);
    },
    [barAt],
  );
  const strip = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [stripAt - FADE, stripAt], [0, 1], Extrapolation.CLAMP),
  }));
  const bar = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [barAt - FADE, barAt], [0, 1], Extrapolation.CLAMP) * (1 - hidden.value),
    transform: [{ translateY: -barHeight * hidden.value }],
  }));
  const onBarLayout = (event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.height;
    if (measured > 0 && measured !== barHeight) setBarHeight(measured);
  };

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ type: 'active' });
    } finally {
      setRefreshing(false);
    }
  };

  const free = day.kind === 'free';
  return (
    <View className="flex-1 bg-background overflow-hidden">
      {/* White on the photograph. Under the verify-email banner there is no
          status bar here to colour. */}
      {focused && !past && insets.top > 0 ? <StatusBar style="light" /> : null}
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        // Dark behind the content, so pulling the cover down shows more of
        // the cover rather than a strip of page above it.
        style={{ flex: 1, backgroundColor: COVER_DARK }}
        contentContainerStyle={{ flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            progressViewOffset={insets.top + 48}
          />
        }
      >
        <Cover day={day} now={now} loading={loading} failed={failed} onRetry={() => void refetch()} />

        <View className="flex-1 bg-background" style={{ paddingBottom: tabBarHeight + CLEARANCE }}>
          <OfflineStrip className="mt-4" />
          <UpdateBanner />
          {/* "Your 2026", and from midnight the New Year greeting. It takes
              Home's own clock, which ticks at midnight, so it turns by itself. */}
          <YearCard now={now} />
          {/* Above everything of the day, for a new account: what the job
              board and Nearby need, then the steps to a first delivery. */}
          <FinishSetupBanner />
          <FirstSteps />

          {day.kind === 'soon' || day.kind === 'on' ? <ForThisShoot key={day.event.id} event={day.event} now={now} /> : null}
          {day.kind === 'wrap' ? <AfterTheShoot event={day.event} booking={booking} /> : null}
          <WaitingOnYou now={now} exceptBooking={booking?.bookingId} />
          {/* Free only once the schedule has said so. */}
          {free && !loading && !failed ? (
            <>
              <WorkNearYou />
              <NewFromPeople />
            </>
          ) : null}
          {loading || failed ? null : <YourWeek events={events} day={day} now={now} />}
          <MoneyLine />
          <PickUp />
          {/* And page, not cover, when an iPhone pulls past the other end. */}
          {Platform.OS === 'ios' ? (
            <View pointerEvents="none" className="bg-background" style={styles.below} />
          ) : null}
        </View>
      </Animated.ScrollView>

      <Animated.View
        onLayout={onBarLayout}
        pointerEvents={past ? 'box-none' : 'none'}
        accessibilityElementsHidden={!past}
        importantForAccessibility={past ? 'auto' : 'no-hide-descendants'}
        style={[styles.bar, { top: insets.top }, bar]}
      >
        <AppTopBar leading={<YouButton size={34} />} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.strip, { height: insets.top }, strip]}>
        <View className="flex-1 bg-background" />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0 },
  strip: { position: 'absolute', left: 0, right: 0, top: 0 },
  below: { position: 'absolute', left: 0, right: 0, top: '100%', height: 600 },
});
