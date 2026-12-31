import { useEffect, useRef, type ReactNode } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { BellIcon, CalendarIcon, MailIcon, MapPinIcon, UserIcon, type LucideIcon } from 'lucide-react-native';
import {
  useAlbum,
  useBooking,
  useDeleteNotifications,
  useMarkNotificationsRead,
  useMarkNotificationsUnread,
  useNotification,
  useScheduleEvent,
  useTheme,
} from '@/src/hooks';
import { bookingStanding } from '@/components/BookingsList';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard } from '@/components/Form';
import { NotificationIcon } from '@/components/NotificationIcon';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { Pill } from '@/components/WorkspaceBits';
import { CATEGORY_OF_TOPIC, rateLabel, type AppNotification, type NotificationCategory } from '@/src/api';
import { formatTime } from '@/src/lib/calendar';
import { clockTime, dayLabel, shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { openHref } from '@/src/lib/navigation';
import { CATEGORY_LABELS, actionLabel } from '@/src/lib/notification-categories';
import { destination } from '@/src/lib/notification-topics';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES, type Palette } from '@/theme';

/** Back to the list, even when this was opened straight from a push. */
const LIST = '/notifications';

function Fact({ icon: Icon, text, palette }: { icon: LucideIcon; text: string | null; palette: Palette }) {
  if (!text) return null;
  return (
    <View className="flex-row items-center gap-2">
      <Icon size={16} color={palette.mutedForeground} />
      <Text className="text-secondary-foreground flex-1 text-body">{text}</Text>
    </View>
  );
}

/** The card for what a notification is about. */
function ContextCard({ title, status, children }: { title: string; status?: ReactNode; children?: ReactNode }) {
  return (
    <FormCard>
      <View className="gap-3 p-4">
        <View className="flex-row items-start gap-3">
          <Text className="flex-1 text-foreground text-body font-semibold">{title}</Text>
          {status}
        </View>
        {children ? <View className="gap-2">{children}</View> : null}
      </View>
    </FormCard>
  );
}

function BookingContext({ bookingId, palette }: { bookingId: string; palette: Palette }) {
  const { booking } = useBooking(bookingId);
  if (!booking) return null;
  const standing = bookingStanding(booking);
  const rate = rateLabel(booking.rateMinor, booking.currency);
  return (
    <ContextCard title={booking.postTitle} status={<Pill tone={standing.tone}>{standing.label}</Pill>}>
      <Fact
        icon={CalendarIcon}
        text={booking.eventDate ? shortDate(booking.eventDate.slice(0, 10)) : null}
        palette={palette}
      />
      <Fact icon={MapPinIcon} text={booking.location} palette={palette} />
      <Fact
        icon={UserIcon}
        text={`With ${booking.otherParty.displayName}${rate ? ` · ${rate}` : ''}`}
        palette={palette}
      />
    </ContextCard>
  );
}

function EventContext({ eventId, palette }: { eventId: string; palette: Palette }) {
  const { data: event } = useScheduleEvent(eventId);
  if (!event) return null;
  const date = shortDate(event.event_date.slice(0, 10));
  return (
    <ContextCard title={event.title}>
      <Fact
        icon={CalendarIcon}
        text={event.event_time ? `${date}, ${formatTime(event.event_time)}` : date}
        palette={palette}
      />
      <Fact icon={MapPinIcon} text={event.location} palette={palette} />
    </ContextCard>
  );
}

function AlbumContext({ albumId }: { albumId: string }) {
  const { data: album } = useAlbum(albumId);
  if (!album) return null;
  return <ContextCard title={album.name} />;
}

/** What the notification is about, when that is something the app can show. */
function Context({ n, palette }: { n: AppNotification; palette: Palette }) {
  const id = (key: string) => (typeof n.data[key] === 'string' ? (n.data[key] as string) : null);
  const bookingId = n.topic === 'booking' ? id('bookingId') : null;
  if (bookingId) return <BookingContext bookingId={bookingId} palette={palette} />;
  const eventId =
    n.topic === 'event-invite' || n.topic === 'event-updated' || n.topic === 'event-response'
      ? id('eventId')
      : null;
  if (eventId) return <EventContext eventId={eventId} palette={palette} />;
  const albumId = n.topic === 'client-picks' ? id('albumId') : null;
  if (albumId) return <AlbumContext albumId={albumId} />;
  return null;
}

/**
 * One notification, all of it.
 *
 * The list previews a notification in two lines; this is where it is read —
 * the whole title and body, when it came, what it is about, and the one thing
 * to do about it. Opening it marks it read, once: marking it unread again from
 * here sticks.
 */
export default function NotificationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const { notification: n, error, loadFailed, refetch } = useNotification(id);
  const { mutate: markRead } = useMarkNotificationsRead();
  const markUnread = useMarkNotificationsUnread();
  const remove = useDeleteNotifications();
  const confirm = useConfirm();

  // Settled the first time it is here, read or not. Noted only when it was
  // unread, one opened already read was marked read again the moment you
  // marked it unread.
  const autoRead = useRef<string | null>(null);
  useEffect(() => {
    if (!n || autoRead.current === n.id) return;
    autoRead.current = n.id;
    if (!n.readAt) markRead([n.id]);
  }, [n, markRead]);

  if (!n) {
    return (
      <DetailFallback
        title="Notification"
        what="this notification"
        gone="It was deleted, or it is older than 90 days."
        icon={BellIcon}
        fallback={LIST}
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  // Nothing for a topic newer than this app: the server can send one.
  const category: NotificationCategory | undefined = CATEGORY_OF_TOPIC[n.topic];
  const kind = category ? CATEGORY_LABELS[category] : '';
  const href = destination(n);
  const outside = !!href && /^https:\/\//.test(href);

  const follow = () => {
    if (!href) return;
    // A link outside the app goes to the system browser; everything else is a
    // route inside it.
    if (outside) {
      Linking.openURL(href).catch(() =>
        toast({ text: 'Couldn’t open the link', icon: 'failed', action: { label: 'Try again', onPress: follow } }),
      );
    } else openHref(href);
  };

  const setUnread = (): void => {
    markUnread
      .mutateAsync([n.id])
      .catch((err: unknown) => toastError('Couldn’t mark it as unread', err, setUnread));
  };

  // Asked first: the server has no way to bring one back.
  const askDelete = () =>
    confirm.ask({
      title: 'Delete this notification?',
      message: 'It leaves your list for good. What it is about stays as it is.',
      onConfirm: () => remove.mutateAsync([n.id]),
      onDone: () => goBackOr(LIST),
    });

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Notification" onBack={() => goBackOr(LIST)} />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 8,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
          flexGrow: 1,
        }}
      >
        <View className="flex-row items-center gap-3">
          <View className="flex-row items-center gap-2 rounded-full bg-muted py-1 pl-1 pr-3">
            <NotificationIcon topic={n.topic} palette={palette} size={24} />
            <Text className="text-foreground text-meta font-semibold">{kind}</Text>
          </View>
          <Text className="flex-1 text-muted-foreground text-meta">
            {`${dayLabel(n.createdAt)}, ${clockTime(n.createdAt)}`}
          </Text>
        </View>

        <View className="gap-2">
          <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
            {n.title}
          </Text>
          <Text className="text-foreground text-body">{n.body}</Text>
        </View>

        <Context n={n} palette={palette} />

        <View className="gap-3">
          {href ? (
            <Button
              size="lg"
              label={actionLabel(n)}
              onPress={follow}
              accessibilityHint={outside ? 'Opens in your browser' : undefined}
            />
          ) : null}
          {n.readAt ? (
            <Button
              size="lg"
              tone="quiet"
              icon={MailIcon}
              label="Mark as unread"
              busy={markUnread.isPending && 'Marking as unread…'}
              onPress={setUnread}
            />
          ) : null}
          <TextButton tone="danger" label="Delete notification" onPress={askDelete} />
        </View>

        <View className="flex-1" />

        {category === 'support' ? (
          <Text className="text-center text-muted-foreground text-meta">Replies from support always reach you.</Text>
        ) : (
          <View className="items-center">
            <Text className="text-center text-muted-foreground text-meta">
              This is one of your {kind.toLowerCase()} notifications.
            </Text>
            <TextButton
              small
              label="Notification settings"
              onPress={() => router.push('/settings/notifications' as never)}
              className="px-3"
            />
          </View>
        )}
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}
