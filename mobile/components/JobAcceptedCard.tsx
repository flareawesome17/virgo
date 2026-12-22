import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BriefcaseIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useBooking, useConfirmBooking, useTheme } from '@/src/hooks';
import { rateLabel, type Booking, type JobAcceptedContext } from '@/src/api';
import { alertError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

cssInterop(BriefcaseIcon, {
  className: { target: 'style', nativeStyleToProp: { color: true } },
});

/** Matches web's bookingState so both clients say the same words. */
function stateOf(booking: Booking): string {
  if (booking.cancelledAt) {
    return booking.cancelReason ?? 'This booking was cancelled.';
  }
  if (booking.confirmed) {
    return booking.yourSide === 'poster'
      ? 'They confirmed these terms.'
      : 'You confirmed these terms.';
  }
  return booking.yourSide === 'poster'
    ? 'They have not confirmed these terms yet.'
    : 'They set these terms. Confirm them, or say so in the chat.';
}

/**
 * The first thing in a job's conversation.
 *
 * Accepting somebody opened this chat and left it empty. Both people arrived
 * at a blank thread and had to remember which job it was, which role was
 * accepted, and what had been agreed — while the booking that answers all
 * three sat on a screen neither of them was on.
 *
 * Read live from the booking rather than from a snapshot in the message,
 * because the terms are editable: a card frozen at the rate it opened with
 * would put two different agreements on one screen.
 */
export function JobAcceptedCard({ context }: { context: JobAcceptedContext }) {
  const { booking, isLoading, loadFailed } = useBooking(context.bookingId);
  const confirm = useConfirmBooking(context.bookingId);
  const rate = booking ? rateLabel(booking.rateMinor, booking.currency) : null;
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  return (
    <View className="border-border bg-card my-1.5 gap-2 rounded-2xl border p-4">
      <View className="flex-row items-center gap-1.5">
        <BriefcaseIcon size={12} className="text-muted-foreground" />
        <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[1.5px]">
          {context.role ? `Hired as ${context.role}` : 'Hired'}
        </Text>
      </View>

      <Pressable
        onPress={() => router.push(`/jobs/${context.postSlug}`)}
        accessibilityRole="button"
        className="active:opacity-60"
      >
        <Text className="text-foreground text-body font-bold leading-snug">
          {context.postTitle}
        </Text>
      </Pressable>

      {isLoading ? (
        <ActivityIndicator color={palette.primary} className="my-2" />
      ) : loadFailed || !booking ? (
        // The card is the only path to the booking from here, so a failed load
        // has to say so rather than quietly show a title and nothing.
        <Pressable
          onPress={() => router.push('/bookings')}
          accessibilityRole="button"
          className="active:opacity-60"
        >
          <Text className="text-muted-foreground text-meta leading-5">
            Couldn’t load the terms.{' '}
            <Text className="text-primary font-semibold">Open bookings</Text>
          </Text>
        </Pressable>
      ) : (
        <>
          <View className="border-border gap-1.5 border-t pt-2.5">
            <Row
              label="Date"
              value={
                booking.eventDate
                  ? new Date(`${booking.eventDate}T12:00:00`).toLocaleDateString()
                  : null
              }
            />
            <Row label="Location" value={booking.location} />
            <Row label="Rate" value={rate} strong />
          </View>

          <Text className="text-muted-foreground text-meta leading-5">
            {stateOf(booking)}
          </Text>

          {/* Only the person hired. The poster wrote the offer; agreeing
              with your own offer is a step with no decision in it. */}
          {!booking.cancelledAt && !booking.confirmed && booking.yourSide === 'creative' && (
            <Pressable
              className="items-center rounded-xl py-3 bg-action active:opacity-60"
              style={{ opacity: confirm.isPending ? 0.5 : 1 }}
              disabled={confirm.isPending}
              accessibilityRole="button"
              onPress={() =>
                confirm.mutate(undefined, {
                  onError: (e: Error) => alertError('Couldn’t confirm', e),
                })
              }
            >
              <Text className="text-meta font-bold text-action-foreground">
                Confirm these terms
              </Text>
            </Pressable>
          )}

          <Pressable
            className="border-border items-center rounded-xl border py-3 active:opacity-60"
            accessibilityRole="button"
            onPress={() => router.push(`/bookings/${booking.id}`)}
          >
            <Text className="text-foreground text-meta font-bold">
              {/* Only the poster gets an offer to change them. The creative is
                  looking at somebody else's terms, and this chat is where they
                  say what they think of them. */}
              {booking.yourSide === 'poster' && !booking.cancelledAt
                ? 'Change the terms'
                : 'View booking'}
            </Text>
          </Pressable>

          <Text className="text-muted-foreground text-meta leading-5">
            A record of what you agreed, not a legal contract.{' '}
            {booking.yourSide === 'poster'
              ? 'Changing anything clears their confirmation, so you cannot alter agreed terms on your own.'
              : 'Only they can change these terms — if something is not right, say so here.'}
          </Text>
        </>
      )}
    </View>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
}) {
  return (
    <View className="flex-row items-baseline justify-between gap-4">
      <Text className="text-muted-foreground text-meta">{label}</Text>
      <Text
        className={
          value
            ? strong
              ? 'text-foreground flex-1 text-right text-meta font-bold'
              : 'text-foreground flex-1 text-right text-meta'
            : 'text-muted-foreground flex-1 text-right text-meta'
        }
      >
        {value || 'Not set'}
      </Text>
    </View>
  );
}
