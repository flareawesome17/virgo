import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { ArrowLeftIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';
import { OfflineStrip } from '@/components/OfflineStrip';

/**
 * Leaves the screen, even when there is nowhere to go back to.
 *
 * A screen opened from a notification on a cold start is the only entry in its
 * stack, and `router.back()` there does nothing — the button looks broken. It
 * goes home instead.
 */
export function goBackOr(fallback: Href = '/(app)/(tabs)') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

/** The way back, on every pushed screen: an arrow on a quiet square, at the page's margin. */
export function BackButton({ onPress, label = 'Go back' }: { onPress?: () => void; label?: string }) {
  return <IconButton icon={ArrowLeftIcon} label={label} onPress={onPress ?? (() => goBackOr())} filled />;
}

/**
 * The header for a pushed screen: a back button, a title, and room on the right.
 *
 * The app's stacks hide the native header (`headerShown: false`), so a screen
 * that only set `<Stack.Screen options={{ title }} />` drew no title and no way
 * back at all — on iOS a dead end for anybody who does not know the edge swipe.
 * This is the header those screens were missing, and the one to use for new
 * ones. It stands above the scroller, never in it: `right` takes up to two
 * IconButtons, or one small Button.
 */
export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  /** Instead of leaving the screen — for a screen with a step of its own to go back from. */
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <>
      <View className="px-5 pt-3 pb-2 flex-row items-center gap-3">
        <BackButton onPress={onBack} />
        <View className="flex-1 min-w-0">
          <Text accessibilityRole="header" numberOfLines={1} className="text-foreground text-title font-bold tracking-tight">
            {title}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} className="text-muted-foreground text-meta">
              {subtitle}
            </Text>
          ) : null}
        </View>
        {/* Its icon's own room would otherwise set it in from the margin. */}
        {right ? <View className="flex-row items-center -mr-2">{right}</View> : null}
      </View>
      <OfflineStrip />
    </>
  );
}
