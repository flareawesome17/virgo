import { Platform } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { Tabs } from 'expo-router';
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FolderIcon,
  CalendarIcon,
  HomeIcon,
  GalleryVerticalEndIcon,
  BriefcaseIcon,
  SlidersHorizontalIcon,
} from 'lucide-react-native';
import { cssInterop, useColorScheme } from 'nativewind';
import {
  useCollaboratorInvitations,
  useEventInvitations,
  useUnseenJobs,
} from '@/src/hooks';
import { AppTabBar } from '@/components/AppTabBar';
import { ChromeProvider, useChrome } from '@/src/providers/ChromeProvider';
import { PALETTES } from '@/theme';

for (const Icon of [FolderIcon, CalendarIcon, HomeIcon, GalleryVerticalEndIcon, BriefcaseIcon, SlidersHorizontalIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** Icon area, excluding padding. Shorter since the labels came off. */
const TAB_CONTENT_HEIGHT = 38;
const TAB_PADDING_TOP = 8;

const badgeCount = (n: number) => (n > 0 ? (n > 99 ? '99+' : n) : undefined);

/**
 * The stock bar, on Android, with the same going-away behaviour as the iOS
 * capsule.
 *
 * It floats over the screens, as the capsule does, and slides down past the
 * bottom edge on the UI thread. It used to sit in the navigator's own space,
 * which it kept while away: an empty band where the bar had been, since a list
 * that reflowed every time the bar went would jump under the finger that sent
 * it away. Floating, there is no band and nothing reflows. Tab screens keep
 * the bar's height clear at the foot of their lists (useTabBottomInset), so
 * nothing is left under it while it shows.
 */
function SlidingBar(props: BottomTabBarProps) {
  const { hidden } = useChrome();
  const insets = useSafeAreaInsets();
  const height = TAB_CONTENT_HEIGHT + TAB_PADDING_TOP + Math.max(insets.bottom, 8);

  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: hidden.value * height }],
  }));

  return (
    <Animated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0 }, slide]}>
      <BottomTabBar {...props} />
    </Animated.View>
  );
}

function TabsLayoutInner() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const { reveal } = useChrome();
  // An invitation is invisible until answered — the workspace does not
  // show up anywhere else — so the count has to live on the tab itself.
  const { invitations } = useCollaboratorInvitations();
  // Invitations to somebody else's shoot, waiting on an answer.
  const { invitations: eventInvites } = useEventInvitations();
  // Jobs posted since the board was last opened. It moved down here with the
  // tab; the top bar no longer carries it.
  // New postings and applications waiting on you, both: applicants never lit
  // the badge, so somebody waiting for an answer was invisible from the bar.
  const { total: unseenJobs } = useUnseenJobs();
  // Unread messages, friend requests and waiting rewards all badge the top
  // bar now rather than a tab, so this layout no longer counts them.
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  // Used by the stock bar only; the iOS capsule draws its own.
  const tabBarBadgeStyle = {
    backgroundColor: palette.action,
    color: palette.actionForeground,
    fontSize: 11,
    fontWeight: '700' as const,
    minWidth: 17,
    height: 17,
    lineHeight: 13,
  };

  // The bar was a fixed height:88 / paddingBottom:28. On an iPhone with a home
  // indicator the bottom inset is 34pt, so 28 put the labels *underneath* it;
  // on a device with no indicator the same 28 was dead space. Deriving both
  // from the real inset fixes each case, with a floor so the bar never hugs
  // the very bottom edge on hardware-button devices.
  const bottomInset = Math.max(insets.bottom, 8);

  return (
    <Tabs
      // Back goes to the tab you came from. The default is the first tab, so
      // Schedule → Messages → back landed on the Dashboard, and Connect has no
      // back button of its own.
      backBehavior="history"
      // iOS gets the floating capsule. Android — and the web preview, which
      // reports its own platform — keep the stock bar with the options below,
      // exactly as before.
      tabBar={(props) =>
        Platform.OS === 'ios' ? <AppTabBar {...props} /> : <SlidingBar {...props} />
      }
      // Both bars come back whenever a tab comes into focus — switched to,
      // opened from a tile, or returned to from a pushed screen. Connect, Chat
      // and Network never report their scrolling, so a Dashboard
      // scrolled far enough to hide the bars used to open Connect with no
      // navigation at all, and nothing on it could bring them back.
      screenListeners={{ focus: reveal }}
      screenOptions={{
        headerShown: false,
        // A tab that is not on screen stops redrawing. Every tab stays
        // mounted once visited, and each went on re-rendering behind the one
        // in front for every poll and every socket frame that touched its
        // data: the Feed's cards, the conversation list, the job board, all at
        // once, on a phone showing one of them. Frozen, it keeps its state and
        // its scroll, and draws what is new when it is next in front.
        freezeOnBlur: true,
        // No transition between tabs: they cut straight across, as the system
        // tab bars do. A cross-fade was tried and is gone — the navigator
        // detaches the tab you leave and fades the one you arrive at in from
        // nothing, and the two together left the Feed at zero opacity on
        // every other visit: a white screen until you switched away and back.
        tabBarStyle: {
          backgroundColor: palette.card,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: TAB_CONTENT_HEIGHT + TAB_PADDING_TOP + bottomInset,
          paddingTop: TAB_PADDING_TOP,
          paddingBottom: bottomInset,
        },
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.mutedForeground,
        // Icons alone, at five destinations. "Dashboard" and "Workspaces" do
        // not fit a fifth of a phone at a legible size, and shrinking the type
        // until they did would have made them unreadable rather than helpful.
        // The title still names each tab to a screen reader.
        tabBarShowLabel: false,
      }}
    >
      {/* The five places the work happens, in the order a day runs through
          them: what is on today, what other people are making, what is going,
          what you are delivering, and when. Connect is in the top bar instead
          — somewhere you dip into, not a place you live. Settings is a tab of
          the Dashboard, under your profile. */}
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ focused, color }) => (
            <HomeIcon color={color} size={23} strokeWidth={focused ? 2.5 : 2} />
          ),
        }}
      />
      <Tabs.Screen
        name="feed"
        options={{
          title: 'Feed',
          // A stack of cards, which is what the Feed is. It was a grid of
          // squares, which is what it is not — and with no labels on the bar,
          // the picture is all that says where a tab goes.
          tabBarIcon: ({ focused, color }) => (
            <GalleryVerticalEndIcon color={color} size={23} strokeWidth={focused ? 2.5 : 2} />
          ),
        }}
      />
      <Tabs.Screen
        name="jobs"
        options={{
          title: 'Jobs',
          tabBarIcon: ({ focused, color }) => (
            <BriefcaseIcon color={color} size={23} strokeWidth={focused ? 2.5 : 2} />
          ),
          tabBarBadge: badgeCount(unseenJobs),
          tabBarBadgeStyle,
        }}
      />
      <Tabs.Screen
        name="workspaces"
        options={{
          title: 'Work',
          tabBarIcon: ({ focused, color }) => (
            <FolderIcon
              color={color}
              size={23}
              strokeWidth={focused ? 2.5 : 2}
            />
          ),
          tabBarBadge: badgeCount(invitations.length),
          tabBarBadgeStyle,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Schedule',
          tabBarBadge: badgeCount(eventInvites.length),
          tabBarBadgeStyle,
          tabBarIcon: ({ focused, color }) => (
            <CalendarIcon
              color={color}
              size={23}
              strokeWidth={focused ? 2.5 : 2}
            />
          ),
        }}
      />
      {/* The phone's own photos, edited on the phone (boards 221–226). iPhone
          only for now: the Android app blocks READ_MEDIA_IMAGES (app.json), so
          reading the library there needs a new build and Play's photo
          permission declaration. */}
      <Tabs.Screen
        name="photo-editor"
        options={{
          ...(Platform.OS === 'android' ? { href: null } : {}),
          title: 'Photo editor',
          tabBarIcon: ({ focused, color }) => (
            <SlidersHorizontalIcon
              color={color}
              size={23}
              strokeWidth={focused ? 2.5 : 2}
            />
          ),
        }}
      />
      {/* Reached from the top bar. Tab routes rather than pushed screens, so
          the bar stays put and going back lands where you were. */}
      <Tabs.Screen name="connect" options={{ href: null }} />
      {/* Kept for deep links and existing calls. Connect owns their UI. */}
      <Tabs.Screen name="network" options={{ href: null }} />
      <Tabs.Screen name="chat" options={{ href: null }} />
    </Tabs>
  );
}

/**
 * The provider sits above the navigator so both bars and every screen under
 * it share one value — the top bar is drawn inside each screen, the bottom
 * one by the navigator, and neither can see a scroll view on its own.
 */
export default function TabsLayout() {
  return (
    <ChromeProvider>
      <TabsLayoutInner />
    </ChromeProvider>
  );
}
