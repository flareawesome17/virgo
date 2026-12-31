import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { goBackOr } from '@/components/ScreenHeader';
import { useIsFocused, type NavigationState } from '@react-navigation/native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { TabScreen } from '@/components';
import { PageTabs } from '@/components/PageTabs';
import { PeopleView } from '@/components/connect/PeopleView';
import { useMarkPeopleSeen, usePeopleUnseen, useUnreadCount } from '@/src/hooks';
import ChatScreen from './chat';


type ConnectView = 'messages' | 'people';

/** What each tab is called, for "Back to Feed". */
const TAB_NAMES: Record<string, string> = {
  index: 'Home',
  feed: 'Feed',
  jobs: 'Jobs',
  workspaces: 'Work',
  schedule: 'Schedule',
  'photo-editor': 'Photo editor',
  network: 'People',
  chat: 'Messages',
};

/**
 * The tab this one was opened from, by the tabs' own history (backBehavior
 * "history"), or null when it was the first thing opened — a notification,
 * a link — and Back would go nowhere useful.
 */
function useCameFrom(focused: boolean): string | null {
  const navigation = useNavigation();
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!focused) return;
    const state = navigation.getState() as NavigationState | undefined;
    // A tab navigator's state carries the visits, as { type: 'route', key }.
    const visits = ((state as { history?: unknown[] } | undefined)?.history ?? []) as { type?: string; key?: string }[];
    const history = visits.filter((h) => h.type === 'route');
    const previous = history.length > 1 ? history[history.length - 2] : undefined;
    const name = previous ? state?.routes.find((r) => r.key === previous.key)?.name : undefined;
    setFrom(name && name !== 'connect' ? (TAB_NAMES[name] ?? 'where you were') : null);
  }, [focused, navigation]);
  return from;
}

/**
 * Conversations and the people you work with, as one destination.
 *
 * Which half shows is the address, not state kept beside it. The switch
 * writes it (setParams), and a link — a notification, "Find people", the
 * connections count on your page — sets it. With state that only followed the
 * address when the address changed, switching to Messages by hand and then
 * following a second link to People left you on Messages.
 *
 * Both halves stay mounted once they have been shown, so switching keeps a
 * typed search and the scroll position, and does not refetch everything on
 * every switch.
 */
export default function ConnectScreen() {
  const params = useLocalSearchParams<{ view?: string }>();
  const view: ConnectView = params.view === 'people' ? 'people' : 'messages';
  const setView = (next: ConnectView) => router.setParams({ view: next });

  const unread = useUnreadCount();
  const unseen = usePeopleUnseen();
  const markSeen = useMarkPeopleSeen();
  const focused = useIsFocused();

  // Reached from the top bar, not from a tab (board 278): it had no way back,
  // no tab lit, and nothing to say where you were. Back goes to the tab you
  // came from, and so, on iPhone, does a swipe in from the left edge.
  const cameFrom = useCameFrom(focused);
  const goBack = () => goBackOr();
  const edgeSwipe = Gesture.Pan()
    .activeOffsetX(24)
    .failOffsetY([-16, 16])
    .onEnd((e) => {
      if (e.translationX > 72 || e.velocityX > 600) runOnJS(goBack)();
    });

  // People is mounted the first time it is shown, and kept from then on.
  const [peopleMounted, setPeopleMounted] = useState(view === 'people');
  useEffect(() => {
    if (view === 'people') setPeopleMounted(true);
  }, [view]);

  /*
   * Opening People is seeing what is waiting there: the requests stay listed
   * until they are answered, but they stop lighting the Messages dot. On
   * arriving, and again if one lands while you are looking at the list.
   */
  const lookingAtPeople = focused && view === 'people';
  const waitingUnseen = unseen.count;
  const wasLooking = useRef(false);
  useEffect(() => {
    const arrived = lookingAtPeople && !wasLooking.current;
    wasLooking.current = lookingAtPeople;
    // Not again on an API without the marker: its count only falls by
    // answering, and marking again on every refetch would never stop.
    if (arrived || (lookingAtPeople && waitingUnseen > 0 && unseen.supported)) markSeen.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookingAtPeople, waitingUnseen]);

  return (
    <TabScreen
      title="Messages"
      back={cameFrom ? { label: `Back to ${cameFrom}`, onPress: goBack } : undefined}
    >
      {/* The screen's two pages, as your own page's and Jobs' are: words
          with a line under the one you are on, each with what is waiting. */}
      <PageTabs<ConnectView>
        tabs={[
          { key: 'messages', label: 'Messages', badge: unread },
          { key: 'people', label: 'People', badge: lookingAtPeople ? 0 : unseen.count },
        ]}
        value={view}
        onChange={setView}
      />

      <View className="flex-1" style={view === 'messages' ? undefined : { display: 'none' }}>
        <ChatScreen embedded />
      </View>
      {peopleMounted && (
        <View className="flex-1" style={view === 'people' ? undefined : { display: 'none' }}>
          <PeopleView />
        </View>
      )}

      {/* The strip a swipe back starts in: its own view, at the edge, so the
          lists keep every scroll that starts anywhere else. Android has the
          system's back gesture there already. */}
      {cameFrom && Platform.OS === 'ios' ? (
        <GestureDetector gesture={edgeSwipe}>
          <View
            style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 16 }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </GestureDetector>
      ) : null}
    </TabScreen>
  );
}
