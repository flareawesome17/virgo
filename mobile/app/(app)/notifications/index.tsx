import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  Text,
  View,
} from 'react-native';
import { useMemo, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import {
  BellIcon,
  CheckCheckIcon,
  CheckIcon,
  MailIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  useDeleteNotifications,
  useMarkNotificationsRead,
  useMarkNotificationsUnread,
  useNotificationFeed,
  useTheme,
} from '@/src/hooks';
import { IconButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FilterChip } from '@/components/FilterChip';
import { LoadFailed } from '@/components/LoadFailed';
import { NotificationIcon } from '@/components/NotificationIcon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { FinishSetupPinned } from '@/components/home/FinishSetupBanner';
import type { AppNotification, NotificationCategory } from '@/src/api';
import { agoLabel, clockTime, dayLabel } from '@/src/lib/dates';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { openHref } from '@/src/lib/navigation';
import { CATEGORY_LABELS, FILTER_CATEGORIES, groupByDay } from '@/src/lib/notification-categories';
import { destination } from '@/src/lib/notification-topics';
import { sendLater, useHeld } from '@/src/lib/send-later';
import { toastError } from '@/src/lib/toast';
import { PALETTES, type Palette } from '@/theme';

/** What a swipe uncovers: one of the two things to do with a row. */
function SwipeAction({
  icon: Icon,
  label,
  name = label,
  danger,
  palette,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  /** Read out in place of the label, which is cut to fit. */
  name?: string;
  danger?: boolean;
  palette: Palette;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name}
      className={`w-[78px] items-center justify-center gap-1 active:opacity-60 ${
        danger ? 'bg-destructive-solid' : 'bg-muted'
      }`}
    >
      <Icon size={20} color={danger ? palette.destructiveForeground : palette.foreground} />
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
        className={`text-meta font-semibold ${danger ? 'text-destructive-foreground' : 'text-foreground'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * One notification in the list.
 *
 * The title is never cut — it is usually the whole point — and the body is
 * previewed in two lines; tapping opens all of it. Swiping left offers read
 * or unread and delete, which screen readers get as actions on the row.
 */
function Row({
  n,
  today,
  first,
  last,
  palette,
  onToggleRead,
  onDelete,
  onOpen,
}: {
  n: AppNotification;
  today: boolean;
  first: boolean;
  last: boolean;
  palette: Palette;
  onToggleRead: (n: AppNotification) => void;
  onDelete: (n: AppNotification) => void;
  onOpen: (n: AppNotification) => void;
}) {
  const unread = !n.readAt;
  const opensDetail = WORDS_ARE_THE_POINT.has(n.topic) || !destination(n);

  return (
    // Each row draws its own part of the day's card, so a long list still recycles.
    <View
      className={`mx-5 overflow-hidden border-x border-border/40 bg-card ${first ? 'rounded-t-[20px] border-t' : ''} ${
        last ? 'rounded-b-[20px] border-b' : ''
      }`}
    >
      <ReanimatedSwipeable
        friction={2}
        rightThreshold={48}
        overshootRight={false}
        renderRightActions={(_progress, _translation, swipeable) => (
          <View className="flex-row">
            <SwipeAction
              icon={unread ? CheckIcon : MailIcon}
              label={unread ? 'Read' : 'Unread'}
              name={unread ? 'Mark as read' : 'Mark as unread'}
              palette={palette}
              onPress={() => {
                swipeable.close();
                onToggleRead(n);
              }}
            />
            <SwipeAction icon={Trash2Icon} label="Delete" danger palette={palette} onPress={() => onDelete(n)} />
          </View>
        )}
      >
        {/* Solid under the unread tint, or the buttons show through a row half swiped. */}
        <View className="bg-card">
          <Pressable
            onPress={() => onOpen(n)}
            accessibilityRole="button"
            accessibilityHint={opensDetail ? 'Opens the whole notification' : 'Opens what it is about'}
            accessibilityActions={[
              { name: unread ? 'markRead' : 'markUnread', label: unread ? 'Mark as read' : 'Mark as unread' },
              { name: 'delete', label: 'Delete' },
            ]}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === 'delete') onDelete(n);
              else onToggleRead(n);
            }}
            className={`min-h-[52px] flex-row items-start gap-3 p-4 active:opacity-60 ${unread ? 'bg-primary/5' : ''} ${
              first ? '' : 'border-t border-border/40'
            }`}
          >
            <NotificationIcon topic={n.topic} palette={palette} />
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-baseline gap-2">
                <Text
                  // As in Messages: unread is what gets weight.
                  className={`min-w-0 flex-1 text-foreground text-body ${unread ? 'font-bold' : 'font-semibold'}`}
                >
                  {n.title}
                </Text>
                <Text className="text-muted-foreground text-meta">
                  {today ? agoLabel(n.createdAt) : clockTime(n.createdAt)}
                </Text>
              </View>
              <Text
                className={`text-meta ${unread ? 'text-secondary-foreground' : 'text-muted-foreground'}`}
                numberOfLines={2}
              >
                {n.body}
              </Text>
            </View>
            {unread && <View accessibilityLabel="Unread" className="mt-2 h-2 w-2 rounded-full bg-primary" />}
          </Pressable>
        </View>
      </ReanimatedSwipeable>
    </View>
  );
}

/** What a deleted one is held as until its Undo is gone. */
const heldKey = (id: string) => `notification:${id}`;

/** Topics whose row opens the notification itself: its text is the news. */
const WORDS_ARE_THE_POINT = new Set<AppNotification['topic']>(['app-update', 'announcement']);

/**
 * Everything that happened while you were not looking.
 *
 * Grouped by day, filterable by kind, and paged back through everything the
 * server keeps (90 days) as you scroll. Each notification opens in full on
 * its own screen; before that screen existed, a notification longer than two
 * lines couldn’t be read anywhere on the phone.
 */
export default function NotificationsScreen() {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState<NotificationCategory | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const {
    notifications,
    unread: allUnread,
    categoryUnread,
    isLoading,
    loadFailed,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useNotificationFeed({ unread: unreadOnly, category });
  // Inside a kind, its own count and its own "mark all": the global ones
  // cleared every other kind along with it.
  const unread = category ? (categoryUnread ?? allUnread) : allUnread;
  const markRead = useMarkNotificationsRead();
  const markUnread = useMarkNotificationsUnread();
  const remove = useDeleteNotifications();

  const held = useHeld();
  const sections = useMemo(
    () =>
      groupByDay(notifications.filter((n) => !held.has(heldKey(n.id)))).map(({ items }) => ({
        // The day as the whole app names it: "Yesterday", "Sat, Dec 19".
        title: dayLabel(items[0].createdAt),
        data: items,
      })),
    [notifications, held],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  /*
   * mutateAsync, not per-call callbacks: those are dropped for every swipe but
   * the last, and once the list has closed, and a failure then said nothing.
   */
  const setRead = (id: string, read: boolean): void => {
    (read ? markRead : markUnread)
      .mutateAsync([id])
      .catch((error: unknown) =>
        toastError(read ? 'Couldn’t mark it as read' : 'Couldn’t mark it as unread', error, () => setRead(id, read)),
      );
  };
  const markAllRead = (kind: NotificationCategory | null): void => {
    markRead
      .mutateAsync(kind ? { category: kind } : undefined)
      .catch((error: unknown) => toastError('Couldn’t mark them all as read', error, () => markAllRead(kind)));
  };
  // Held while its Undo is up: the server has no way to bring one back.
  const deleteNow = (id: string): Promise<unknown> =>
    remove
      .mutateAsync([id])
      .catch((error: unknown) =>
        toastError('Couldn’t delete the notification', error, () => void deleteNow(id)),
      );
  const deleteOne = (id: string): void => sendLater(heldKey(id), 'Notification deleted', () => deleteNow(id));

  /**
   * A row opens what it is about (board 280), where a push for the same thing
   * goes: the booking, the thread, the album's picks. It opened a page that
   * repeated the row with one button on it. News and app updates still open
   * that page — their words are the point — and so does anything with
   * nowhere else to go. Opened is read, as with a push.
   */
  const openRow = (n: AppNotification) => {
    if (!n.readAt) setRead(n.id, true);
    const href = destination(n);
    if (!href || WORDS_ARE_THE_POINT.has(n.topic) || /^https?:\/\//.test(href)) {
      router.push(`/notifications/${n.id}` as never);
      return;
    }
    openHref(href);
  };

  const showAll = () => {
    setUnreadOnly(false);
    setCategory(null);
  };

  const emptyTitle = unreadOnly
    ? 'Nothing unread'
    : category
      ? `No ${CATEGORY_LABELS[category].toLowerCase()} notifications`
      : 'Nothing yet';

  return (
    // The stack runs headerShown:false, so nothing above this reserves the
    // status bar.
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Notifications"
        subtitle={unread > 0 ? `${unread} unread` : undefined}
        right={
          <>
            <IconButton
              icon={CheckCheckIcon}
              label="Mark all read"
              onPress={() => markAllRead(category)}
              disabled={unread === 0 || markRead.isPending}
            />
            <IconButton
              icon={SlidersHorizontalIcon}
              label="Notification settings"
              onPress={() => router.push('/settings/notifications' as never)}
            />
          </>
        }
      />

      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          // The 4 above is the chips' own reach: past the scroller a tap is lost.
          contentContainerStyle={{ gap: 8, paddingHorizontal: PAGE_MARGIN, paddingTop: 4, paddingBottom: 10 }}
        >
          <FilterChip label="All" on={!unreadOnly && !category} onPress={showAll} />
          <FilterChip label="Unread" count={unread} on={unreadOnly} onPress={() => setUnreadOnly(!unreadOnly)} />
          {FILTER_CATEGORIES.map((key) => (
            <FilterChip
              key={key}
              label={CATEGORY_LABELS[key]}
              on={category === key}
              onPress={() => setCategory(category === key ? null : key)}
            />
          ))}
        </ScrollView>
      </View>

      {/* Pinned above the list and outside it, so no filter, swipe or Mark all
          read can move it: finishing is what clears it (board 311). */}
      <FinishSetupPinned />

      {isLoading && notifications.length === 0 ? (
        <CardListSkeleton />
      ) : loadFailed && notifications.length === 0 ? (
        <LoadFailed what="your notifications" onRetry={() => refetch()} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(n) => n.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: pageBottom }}
          renderSectionHeader={({ section }) => (
            <SectionHeading quiet className={`px-5 pb-2 ${section.title === sections[0].title ? 'pt-2' : 'pt-5'}`}>
              {section.title}
            </SectionHeading>
          )}
          renderItem={({ item, index, section }) => (
            <Row
              n={item}
              today={section.title === 'Today'}
              first={index === 0}
              last={index === section.data.length - 1}
              palette={palette}
              onToggleRead={(n) => setRead(n.id, !n.readAt)}
              onDelete={(n) => deleteOne(n.id)}
              onOpen={openRow}
            />
          )}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={
            <View className="flex-1 justify-center">
              <EmptyState
                icon={BellIcon}
                title={emptyTitle}
                body="Applications, answers, bookings and client picks will show up here."
                action={unreadOnly || category ? { label: 'Show all', onPress: showAll } : undefined}
              />
            </View>
          }
          ListFooterComponent={
            isFetchingNextPage ? (
              <ActivityIndicator color={palette.primary} className="mt-5" />
            ) : !hasNextPage && notifications.length > 0 ? (
              <Text className="mt-5 px-5 text-center text-muted-foreground text-meta">
                That is everything from the last 90 days.
              </Text>
            ) : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={palette.primary}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}
