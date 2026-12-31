import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { WalletIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { formatMoney, todayIso } from '@/src/api';
import {
  useDismissMoneySuggestion,
  useMoneyForBooking,
  useUpdateMoneyEntry,
} from '@/src/hooks';
import { Button } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { MoneyRow, rowOf } from '@/components/money/MoneyRow';
import { SectionHeading } from '@/components/SectionHeading';
import { toastError } from '@/src/lib/toast';

cssInterop(WalletIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * A booking's money, on the booking's own screen: the entry Money offers to
 * record for it, or what has been recorded from it, with "Mark paid" for one
 * still owed. The "Got paid?" notification opens this screen, so this is
 * where that question is answered.
 *
 * Draws nothing when there is nothing to say — a booking not agreed yet, or
 * one turned down with "not this" and never recorded.
 */
export function BookingMoney({ bookingId, cancelled }: { bookingId: string; cancelled: boolean }) {
  const { suggestion, entries } = useMoneyForBooking(bookingId);
  const dismiss = useDismissMoneySuggestion();
  const update = useUpdateMoneyEntry();

  const markPaid = (id: string) =>
    update.mutate(
      { id, paidOn: todayIso() },
      { onError: (error) => toastError('Couldn’t mark it paid', error, () => markPaid(id)) },
    );

  if (entries.length > 0) {
    return (
      <View className="gap-2.5">
        <SectionHeading>In your Money</SectionHeading>
        <View>
          {entries.map((entry, i) => (
            <MoneyRow
              key={entry.id}
              row={rowOf(entry)}
              first={i === 0}
              last={i === entries.length - 1}
              onPress={() => router.push(`/money/new?edit=${entry.id}`)}
              onMarkPaid={entry.paidOn === null ? () => markPaid(entry.id) : undefined}
            />
          ))}
        </View>
        {cancelled ? (
          <Text className="text-muted-foreground text-meta">
            This booking was cancelled. Keep these only for money that actually moved — a
            reservation fee you kept, say.
          </Text>
        ) : null}
      </View>
    );
  }

  if (!suggestion) return null;
  const income = suggestion.kind === 'income';
  const amount = suggestion.amountMinor !== null ? formatMoney(suggestion.amountMinor) : null;

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <View className="flex-row items-start gap-3">
          <WalletIcon size={20} className={income ? 'text-success' : 'text-primary'} />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold">
              {income ? 'Record this fee in Money' : 'Record this cost in Money'}
            </Text>
            <Text className="text-muted-foreground text-meta">
              {income
                ? `${amount ? `${amount} from ${suggestion.counterparty}` : `From ${suggestion.counterparty}`} — so you know what this shoot really earned.`
                : `${amount ? `${amount} to ${suggestion.counterparty}` : `What you pay ${suggestion.counterparty}`} — so you know what this shoot really cost.`}
            </Text>
          </View>
        </View>
        <View className="flex-row gap-3">
          <Button
            tone="quiet"
            label="Not this"
            accessibilityLabel="Not this — don't offer this booking again"
            disabled={dismiss.isPending}
            onPress={() => dismiss.mutate(suggestion.bookingId)}
            className="flex-1"
          />
          <Button
            label="Record"
            onPress={() => router.push(`/money/new?booking=${suggestion.bookingId}`)}
            className="flex-1"
          />
        </View>
      </View>
    </FormCard>
  );
}
