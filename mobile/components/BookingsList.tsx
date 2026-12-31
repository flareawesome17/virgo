import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { router } from 'expo-router';
import { CalendarIcon, FileTextIcon, MapPinIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useBookings, useTheme } from '@/src/hooks';
import { useChromeScroll, useTabTop } from '@/src/providers/ChromeProvider';
import { EmptyState } from '@/components/EmptyState';
import { PersonFace } from '@/components/PersonFace';
import { PressableFade } from '@/components/PressableFade';
import { CardListSkeleton } from '@/components/Skeleton';
import { useTabObstruction } from '@/components/TabScreen';
import { Pill } from '@/components/WorkspaceBits';
import { rateLabel, type Booking } from '@/src/api';
import { shortDate } from '@/src/lib/dates';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { LoadFailed } from '@/components/LoadFailed';
import { PALETTES } from '@/theme';

const interop = { className: { target: 'style', nativeStyleToProp: { color: true } } } as const;
cssInterop(CalendarIcon, interop);
cssInterop(MapPinIcon, interop);

/**
 * Where a booking stands, in words that say whose move it is.
 *
 * "Pending" told nobody anything: the poster writes the terms and the
 * creative agrees to them, so the useful thing to say is which of the two is
 * being waited on. The web app's words (bookingState), and the ones the link
 * on an accepted application reads: this list had a wording of its own.
 */
export function bookingStanding(booking: Booking): { label: string; tone: 'success' | 'warning' | 'muted' } {
  if (booking.cancelledAt) return { label: 'Cancelled', tone: 'muted' };
  if (booking.confirmed) return { label: 'Agreed', tone: 'success' };
  return booking.yourSide === 'creative'
    ? { label: 'Needs you', tone: 'warning' }
    : { label: 'Waiting on them', tone: 'muted' };
}

/**
 * Every booking you are on, either side.
 *
 * The phone could open a booking from a notification or an accepted
 * application, and had no way to find one again afterwards — the web app has
 * listed them since bookings existed. Cancelled ones stay, as they do there:
 * a booking that fell through is part of what happened.
 */
export function BookingsList({
  bottomPadding = 40,
  // On the Jobs tab, whose address says which of its pages shows.
  onBrowse = () => router.setParams({ tab: 'browse', post: undefined }),
}: {
  bottomPadding?: number;
  /** Where "Browse jobs" goes when there are none yet. Anywhere but the Jobs tab, say where. */
  onBrowse?: () => void;
}) {
  const onScroll = useChromeScroll();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const { bookings, isLoading, loadFailed, refetch } = useBookings();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);
  const obstruction = useTabObstruction();

  if (isLoading && bookings.length === 0) {
    return <CardListSkeleton count={3} />;
  }
  if (loadFailed && bookings.length === 0) {
    return <LoadFailed what="your bookings" onRetry={() => void refetch()} />;
  }
  if (bookings.length === 0) {
    return (
      <View className="flex-1 justify-center" style={{ paddingBottom: obstruction }}>
        <EmptyState
          icon={FileTextIcon}
          title="No bookings yet"
          body="One is made when a job application is accepted, from either side. It holds the role, the day and the rate, so neither of you has to remember them."
          action={{ label: 'Browse jobs', onPress: onBrowse }}
        />
      </View>
    );
  }

  return (
    <Animated.ScrollView
      ref={topRef}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: bottomPadding, gap: CARD_GAP }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await refetch();
            setRefreshing(false);
          }}
          tintColor={palette.primary}
        />
      }
    >
      {bookings.map((booking) => {
        const state = bookingStanding(booking);
        const when = booking.eventDate ? shortDate(booking.eventDate.slice(0, 10)) : null;
        const rate = rateLabel(booking.rateMinor, booking.currency);
        const who = `${booking.role ? `${booking.role} · ` : ''}with ${booking.otherParty.displayName}`;
        return (
          <PressableFade
            key={booking.id}
            onPress={() => router.push(`/bookings/${booking.id}`)}
            accessibilityRole="button"
            accessibilityLabel={[booking.postTitle, who, state.label, when, booking.location, rate]
              .filter(Boolean)
              .join(', ')}
            className="bg-card rounded-[20px] border border-border/40 p-4 gap-3"
          >
            <View className="flex-row items-start gap-3">
              <PersonFace name={booking.otherParty.displayName} url={booking.otherParty.avatarUrl} size={40} />
              <View className="flex-1 min-w-0">
                {/* The state shares the title's lines and no more, so the name under it has the full width. */}
                <View className="flex-row items-start gap-2">
                  <Text className="flex-1 text-foreground text-control font-semibold" numberOfLines={2}>
                    {booking.postTitle}
                  </Text>
                  <View className="pt-0.5">
                    <Pill tone={state.tone}>{state.label}</Pill>
                  </View>
                </View>
                <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
                  {who}
                </Text>
              </View>
            </View>

            {(when || booking.location || rate) && (
              <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1.5">
                {when && (
                  <View className="flex-row items-center gap-1.5">
                    <CalendarIcon size={13} className="text-muted-foreground" />
                    <Text className="text-foreground text-meta">{when}</Text>
                  </View>
                )}
                {booking.location && (
                  <View className="flex-row items-center gap-1.5 flex-shrink">
                    <MapPinIcon size={13} className="text-muted-foreground" />
                    <Text className="text-foreground text-meta" numberOfLines={1}>{booking.location}</Text>
                  </View>
                )}
                {rate && <Text className="text-foreground text-meta font-semibold ml-auto">{rate}</Text>}
              </View>
            )}
          </PressableFade>
        );
      })}
    </Animated.ScrollView>
  );
}
