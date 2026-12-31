import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BriefcaseIcon, ChevronRightIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button } from '@/components/Button';
import { CardKindLabel } from '@/components/chat/cards/CardFrame';
import { LoadFailed } from '@/components/LoadFailed';
import { Skeleton } from '@/components/Skeleton';
import { useBooking, useConfirmBooking } from '@/src/hooks';
import { ApiError, rateLabel, type Booking, type JobAcceptedContext } from '@/src/api';
import { shortDate } from '@/src/lib/dates';
import { toastError } from '@/src/lib/toast';

for (const Icon of [BriefcaseIcon, ChevronRightIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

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
  const { booking, isLoading, loadFailed, refetch } = useBooking(context.bookingId);
  const confirm = useConfirmBooking(context.bookingId);
  const rate = booking ? rateLabel(booking.rateMinor, booking.currency) : null;

  // The terms this card is showing, so ones changed since are refused rather
  // than agreed to unseen, as on the booking's own screen.
  const agree = () =>
    confirm.mutate(booking?.updatedAt, {
      onError: (e: Error) =>
        // Changed since: the new terms are on their way to this card, and
        // trying again would only send the old ones.
        toastError('Couldn’t confirm', e, e instanceof ApiError && e.status === 409 ? undefined : agree),
    });

  return (
    <View className="my-1.5 gap-2 rounded-[20px] border border-border/40 bg-card p-4">
      <CardKindLabel icon={BriefcaseIcon} label={context.role ? `Hired as ${context.role}` : 'Hired'} />

      <Pressable
        onPress={() => router.push(`/jobs/${context.postSlug}`)}
        accessibilityRole="button"
        accessibilityHint="Opens the job"
        className="-my-1 min-h-[44px] flex-row items-center gap-2 active:opacity-60"
      >
        <Text className="flex-1 text-foreground text-body font-bold">{context.postTitle}</Text>
        <ChevronRightIcon size={18} className="text-muted-foreground" />
      </Pressable>

      {isLoading ? (
        <View className="gap-2 pt-1" accessible accessibilityLabel="Loading the terms" accessibilityRole="progressbar">
          <Skeleton style={{ width: '100%', height: 13 }} />
          <Skeleton style={{ width: '80%', height: 13 }} />
          <Skeleton style={{ width: '60%', height: 13 }} />
        </View>
      ) : loadFailed || !booking ? (
        // The card is the only path to the booking from here, so a failed load
        // has to say so rather than quietly show a title and nothing.
        <View className="-mx-4 -mb-2 border-t border-border/40">
          <LoadFailed inline what="the terms" onRetry={() => void refetch()} />
        </View>
      ) : (
        <>
          <View className="border-border/40 gap-1.5 border-t pt-2.5">
            <Row label="Date" value={booking.eventDate ? shortDate(booking.eventDate) : null} />
            <Row label="Location" value={booking.location} />
            <Row label="Rate" value={rate} strong />
          </View>

          <Text className="text-muted-foreground text-meta">
            {stateOf(booking)}
          </Text>

          {/* Only the person hired. The poster wrote the offer; agreeing
              with your own offer is a step with no decision in it. */}
          {!booking.cancelledAt && !booking.confirmed && booking.yourSide === 'creative' && (
            <Button label="Confirm these terms" busy={confirm.isPending && 'Confirming…'} onPress={agree} className="mt-1" />
          )}

          <Button
            tone="quiet"
            // Only the poster gets an offer to change them. The creative is
            // looking at somebody else's terms, and this chat is where they
            // say what they think of them.
            label={booking.yourSide === 'poster' && !booking.cancelledAt ? 'Change the terms' : 'View booking'}
            onPress={() => router.push(`/bookings/${booking.id}`)}
          />

          <Text className="text-muted-foreground text-meta">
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
