import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, Share, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeftIcon, Share2Icon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { IconButton } from '@/components/Button';
import { PageTabs } from '@/components/PageTabs';
import { ProfileWorkTaste } from '@/components/ProfileWorkTaste';
import { goBackOr } from '@/components/ScreenHeader';
import { SettingsList } from '@/components/SettingsList';
import { ProfileAbout } from '@/components/you/ProfileAbout';
import { OfflineStrip } from '@/components/OfflineStrip';
import { YouHeader } from '@/components/you/YouHeader';
import { YearRow } from '@/components/year/YearRow';
import { useAuth, useProfileSettings, usePromoOffers, useTheme } from '@/src/hooks';
import { profileUrl } from '@/src/api';
import { usePageBottom } from '@/src/lib/layout';
import { SITE } from '@/src/lib/profile-media';
import { PALETTES } from '@/theme';

cssInterop(ChevronLeftIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

const YOU_TABS = ['posts', 'taste', 'about', 'settings'] as const;
type YouTab = (typeof YOU_TABS)[number];

const isYouTab = (value: string | undefined): value is YouTab =>
  !!value && (YOU_TABS as readonly string[]).includes(value);

/**
 * Your own page, behind your photo on Home: who you are, then what you
 * posted, what you kept, your details, and every setting.
 *
 * All of it was tabs of Home, so the screen that opened the app was a day, a
 * profile and a settings list at once. Home has one job now, and this is laid
 * out as other people's profiles are.
 *
 * `?tab=taste|about|settings` opens a tab: the old /profile and /settings
 * addresses, and Home's old tabs, land on theirs.
 */
export default function YouScreen() {
  const pageBottom = usePageBottom();
  const queryClient = useQueryClient();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { user, profile } = useAuth();
  const { settings } = useProfileSettings();
  const { offers: rewards } = usePromoOffers(!!user?.id);

  const params = useLocalSearchParams<{ tab?: string }>();
  const requested: YouTab = isYouTab(params.tab) ? params.tab : 'posts';
  const [tab, setTab] = useState<YouTab>(requested);
  useEffect(() => {
    setTab(requested);
  }, [requested]);

  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollY = useSharedValue(0);
  // Where the tabs reach the top: the head's height.
  const headHeight = useSharedValue(0);
  const [stickAt, setStickAt] = useState(0);
  const [viewport, setViewport] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.value = event.contentOffset.y;
  });
  // Your name in the bar once the big one has gone under it. A fade and
  // nothing else: text that slides as well reads as the screen shaking.
  const nameStyle = useAnimatedStyle(() => ({
    opacity:
      headHeight.value === 0
        ? 0
        : interpolate(scrollY.value, [PHOTO_GONE - 24, PHOTO_GONE], [0, 1], Extrapolation.CLAMP),
  }));

  // Kept in the address as well as in state: otherwise a link asking for a
  // tab you had already left by hand would change nothing.
  const show = (next: YouTab) => {
    // With the head scrolled away, the next tab opens at its own top, under
    // the tabs, instead of wherever the last one had been read to.
    if (stickAt > 0 && scrollY.value > stickAt) {
      scrollRef.current?.scrollTo({ y: stickAt, animated: false });
    }
    setTab(next);
    router.setParams({ tab: next === 'posts' ? undefined : next });
  };

  // Everything on screen: a bio or a photo changed on the web shows once the
  // session is fetched again too.
  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ type: 'active' });
    } finally {
      setRefreshing(false);
    }
  };

  const name = profile?.displayName?.trim() || user?.email.split('@')[0] || '';
  const handle = settings?.handle ?? null;
  // Only once it is published: before that the address answers "not found" to
  // everybody else, and About offers publishing.
  const shareable = settings?.published && handle ? handle : null;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <View className="min-h-12 flex-row items-center px-1">
        <Pressable
          onPress={() => goBackOr()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          className="w-11 h-11 items-center justify-center active:opacity-60"
        >
          <ChevronLeftIcon size={26} className="text-foreground" />
        </Pressable>
        <Animated.View
          style={[{ flex: 1 }, nameStyle]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Text numberOfLines={1} className="text-foreground text-heading font-bold">
            {name}
          </Text>
        </Animated.View>
        {shareable ? (
          <IconButton
            icon={Share2Icon}
            label="Share your profile"
            onPress={() => void Share.share({ message: `${name} on Virgo — ${profileUrl(shareable, SITE)}` })}
          />
        ) : null}
      </View>
      <OfflineStrip />

      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        // A style, not className: NativeWind does not reach Reanimated's
        // components.
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        stickyHeaderIndices={[1]}
        onLayout={(event) => setViewport(event.nativeEvent.layout.height)}
        contentContainerStyle={{ paddingBottom: pageBottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
      >
        {/* One child, whatever is in it: the tabs under it are the one that sticks. */}
        <View
          onLayout={(event) => {
            const height = event.nativeEvent.layout.height;
            headHeight.value = height;
            setStickAt(height);
          }}
        >
          <YouHeader onPosts={() => show('posts')} />
          <YearRow />
        </View>

        <PageTabs<YouTab>
          equal
          tabs={[
            { key: 'posts', label: 'Posts' },
            { key: 'taste', label: 'Kept' },
            { key: 'about', label: 'About' },
            {
              key: 'settings',
              label: 'Settings',
              dot: rewards.length > 0,
              accessibilityLabel: rewards.length > 0 ? 'Settings, an offer is waiting' : undefined,
            },
          ]}
          value={tab}
          onChange={show}
        />

        {/* At least a screen tall, so even a short tab can scroll the head
            away and keep the tabs where they were. */}
        <View style={{ minHeight: viewport }}>
          {tab === 'posts' || tab === 'taste' ? (
            <ProfileWorkTaste
              // Each half its own: a sheet open over one must not carry over.
              key={tab}
              only={tab === 'posts' ? 'work' : 'taste'}
              flush={tab === 'posts'}
              handle={handle ?? undefined}
              isSelf
              firstName="You"
              className=""
            />
          ) : tab === 'about' ? (
            <ProfileAbout />
          ) : (
            <SettingsList />
          )}
        </View>
      </Animated.ScrollView>
    </SafeAreaView>
  );
}

/** How far down the photo and the name under the bar have gone out of sight. */
const PHOTO_GONE = 90;
