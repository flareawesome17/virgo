import { View, Text, Image, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router } from 'expo-router';
import { useAuth } from '@/src/hooks';
import { Button } from '@/components/Button';
import { AuthFooter, AuthFrame, AuthTermsLine } from '@/components/auth/AuthFrame';
import { AppleButton } from '@/components/auth/AppleButton';
import { GoogleButton } from '@/components/auth/GoogleButton';

/** What Virgo is for, in three plain lines. No icons: the words carry it. */
const REASONS = [
  { title: 'Deliver the work', line: 'Albums your clients open with a link' },
  { title: 'Find the next job', line: 'A board of shoots that need your role' },
  { title: 'Know what you earned', line: 'Fees, expenses and what to set aside' },
] as const;

/**
 * How tall the page is with everything on it, buttons included, and with the
 * tighter spacing of a small phone. Less than that and the last point goes:
 * it ended up under the first button, cut through the middle of its words.
 */
const ROOMY = 692;
const TIGHT = 625;
/** Apple's button and the gap under it, on an iPhone only. */
const APPLE = 62;

export default function WelcomeScreen() {
  const { user } = useAuth();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const room = height - insets.top - Math.max(insets.bottom, 12) - (Platform.OS === 'ios' ? APPLE : 0);
  const tight = room < ROOMY;
  const reasons = room < TIGHT ? REASONS.slice(0, 2) : REASONS;

  // Declarative redirect, not router.replace(). Calling replace() here ran a
  // navigation side effect during render, which updates the navigation
  // container while React is rendering this component — the "Cannot update a
  // component while rendering a different component" error. <Redirect> defers
  // the navigation until after the commit.
  if (process.env.EXPO_PUBLIC_RAPIDNATIVE_MODE !== 'designer' && user) {
    return <Redirect href="/(app)/(tabs)" />;
  }

  return (
    <AuthFrame
      footer={
        <AuthFooter>
          {/* Apple's draws on an iPhone only, Google's wherever the API has
              a Google client; each draws nothing otherwise. Either makes the
              account when there is none, then asks what sign-up would. */}
          <AppleButton />
          <GoogleButton />
          <Button size="lg" label="Sign up with email" onPress={() => router.push('/sign-up')} />
          <Button size="lg" tone="quiet" label="Sign in" onPress={() => router.push('/sign-in')} />

          {/* Terms. Both used to be styled as links and were not tappable — the
              document lives outside (app) precisely so it can be read before
              signing in. */}
          <AuthTermsLine onTerms={() => router.push('/legal')} onPrivacy={() => router.push('/legal?tab=privacy')} />
        </AuthFooter>
      }
    >
      {/* A little more room than a form gets: there is no bar above this one,
          and it is the first thing anybody sees. A small phone has none to
          spare. */}
      <View className={tight ? 'gap-4' : 'pt-[22px] gap-6'}>
        <View className="flex-row items-center gap-3">
          {/*
            The real mark, not a letter in a box.

            This was a "V" set in the app's own font on an orange tile — a
            stand-in from before the logo existed, and the first thing anybody
            sees. Shown bare rather than inside a tile, which is what the web
            sign-in already does: the mark carries its own colour and a
            container behind it only competes with it.
          */}
          <Image
            source={require('@/assets/splash-icon.png')}
            style={{ width: 48, height: 48 }}
            resizeMode="contain"
            accessibilityLabel="Virgo"
          />
          <Text className="text-foreground text-title font-bold tracking-tight">Virgo</Text>
        </View>

        <View className="gap-2.5">
          <Text
            accessibilityRole="header"
            className="text-foreground text-display font-bold tracking-tight"
          >
            Your shoots, your clients, your money. One place.
          </Text>
          <Text className="text-muted-foreground text-body">
            Made for photographers and videographers in the Philippines.
          </Text>
        </View>

        <View className="border-y border-border/40">
          {reasons.map((reason, i) => (
            <View
              key={reason.title}
              className={`${tight ? 'py-2' : 'py-3.5'} gap-0.5 ${i > 0 ? 'border-t border-border/40' : ''}`}
            >
              <Text className="text-foreground text-body font-semibold">{reason.title}</Text>
              <Text className="text-muted-foreground text-meta">{reason.line}</Text>
            </View>
          ))}
        </View>
      </View>
    </AuthFrame>
  );
}
