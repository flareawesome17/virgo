import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { CloudOffIcon, PaperclipIcon, RepeatIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  categoryLabel,
  formatMoney,
  isOverdue,
  methodLabel,
  todayIso,
  type MoneyEntry,
  type MoneyEntryInput,
} from '@/src/api';
import { Button } from '@/components/Button';
import { categoryIcon } from '@/components/money/icons';
import { dayLabel } from '@/src/lib/dates';

for (const Icon of [CloudOffIcon, PaperclipIcon, RepeatIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** "+₱15,000" in, "−₱350.50" out: the sign says the direction before the colour does. */
export function signedAmount(kind: MoneyEntry['kind'], minor: number): string {
  return `${kind === 'income' ? '+' : '−'}${formatMoney(minor)}`;
}

/** "Today", "Yesterday", "Tomorrow", or "Sat, Dec 19": a day of the ledger, as every date in the app is written. */
export function moneyDay(day: string, today: string = todayIso()): string {
  return dayLabel(day, new Date(`${today}T00:00:00`));
}

/** The same, in the middle of a line: "due today", "due Sat, Dec 19". */
export function dayInLine(day: string): string {
  const label = moneyDay(day);
  return /^(Today|Yesterday|Tomorrow)$/.test(label) ? label.toLowerCase() : label;
}

/** What an entry is worth to the person: the fee less what the client withholds. */
export const netOf = (entry: Pick<MoneyEntry, 'amountMinor' | 'withheldMinor'>): number =>
  entry.amountMinor - (entry.withheldMinor ?? 0);

/** Whose it is, or what it was for when nobody is named. */
export const nameOf = (entry: Pick<MoneyEntry, 'counterparty' | 'kind' | 'category'>): string =>
  entry.counterparty || categoryLabel(entry.kind, entry.category);

type Row = Pick<
  MoneyEntry,
  'id' | 'kind' | 'amountMinor' | 'withheldMinor' | 'category' | 'occurredOn' | 'paidOn' | 'method' | 'counterparty'
> & {
  hasReceipt?: boolean;
  /** Recorded from a booking that has been cancelled since. */
  bookingCancelled?: boolean;
  /** Made by, or started, an entry that repeats every month. */
  repeats?: boolean;
};

export function rowOf(entry: MoneyEntry): Row {
  return {
    ...entry,
    hasReceipt: !!entry.receipt,
    bookingCancelled: !!entry.booking?.cancelled,
    repeats: (entry.recurringId ?? null) !== null,
  };
}

export function rowOfQueued(input: MoneyEntryInput & { id: string }): Row {
  return {
    id: input.id,
    kind: input.kind,
    amountMinor: input.amountMinor,
    withheldMinor: input.withheldMinor ?? 0,
    category: input.category,
    occurredOn: input.occurredOn,
    paidOn: input.paidOn ?? null,
    method: input.method ?? null,
    counterparty: input.counterparty ?? null,
    hasReceipt: !!input.receiptId,
  };
}

/**
 * The right end of a row that is still to be paid: the amount, and under it
 * the way to say it was. Side by side they left a long name no room on a small
 * phone.
 *
 * The button stands beside the row's own press, not in it, or a screen reader
 * could not reach it. The amount opens the entry like the rest of the row, and
 * is read out there, so here it is only to look at and to touch.
 */
export function StillToPay({
  amount,
  ink = 'text-foreground',
  name,
  hint,
  onPress,
  onMarkPaid,
}: {
  amount: string;
  ink?: 'text-foreground' | 'text-success';
  /** Whose payment it is, for the button's name. */
  name: string;
  /** What the button does next, when it asks something first. */
  hint?: string;
  onPress?: () => void;
  onMarkPaid: () => void;
}) {
  return (
    <View className="items-end gap-1.5 py-3">
      <Text
        onPress={onPress}
        suppressHighlighting
        accessible={false}
        importantForAccessibility="no"
        className={`self-stretch text-right text-body font-semibold ${ink}`}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {amount}
      </Text>
      <Button
        size="sm"
        label="Mark paid"
        accessibilityLabel={`Mark ${name} paid`}
        accessibilityHint={hint}
        onPress={onMarkPaid}
      />
    </View>
  );
}

/**
 * One entry in a list: what it was, the amount, and — when it is still owed —
 * when, with a way to mark it paid right there.
 */
export const MoneyRow = memo(function MoneyRow({
  row,
  first,
  last,
  onPress,
  onMarkPaid,
  waiting,
  refused,
}: {
  row: Row;
  first: boolean;
  last: boolean;
  onPress?: () => void;
  onMarkPaid?: () => void;
  /** In the offline queue, not on the server yet. */
  waiting?: boolean;
  /** The server turned the queued entry down; this says why. */
  refused?: string | null;
}) {
  const Icon = categoryIcon(row.kind, row.category);
  const income = row.kind === 'income';
  const unpaid = row.paidOn === null;
  const overdue = isOverdue(row);
  const label = categoryLabel(row.kind, row.category);
  const title = row.counterparty || label;
  const amount = income ? signedAmount(row.kind, row.amountMinor) : formatMoney(row.amountMinor);
  const ink = income ? 'text-success' : 'text-foreground';

  const detail = refused
    ? refused
    : waiting
      ? 'Waiting for a connection'
      : row.bookingCancelled
        ? 'Booking cancelled'
        : unpaid
          ? `${overdue ? 'Overdue · was due' : 'Due'} ${dayInLine(row.occurredOn)}`
          : [row.counterparty ? label : null, methodLabel(row.method)].filter(Boolean).join(' · ');

  const said = [
    title,
    signedAmount(row.kind, row.amountMinor),
    unpaid ? 'not paid yet' : null,
    detail,
    row.repeats ? 'repeats every month' : null,
    row.hasReceipt ? 'has a receipt' : null,
  ];

  return (
    <View
      className={`bg-card border-x border-b border-border/40 flex-row items-center gap-3 px-4 ${first ? 'rounded-t-[20px] border-t' : ''} ${last ? 'rounded-b-[20px]' : ''}`}
    >
      {/* With nothing to open it is a plain fact, not a button that is turned off. */}
      <Pressable
        onPress={onPress}
        accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={said.filter(Boolean).join(', ')}
        className={`flex-1 flex-row items-center gap-3 py-3 min-h-[64px] ${onPress ? 'active:opacity-60' : ''}`}
      >
        <View className="w-10 h-10 rounded-xl bg-muted items-center justify-center">
          {waiting ? (
            <CloudOffIcon size={20} className="text-muted-foreground" />
          ) : (
            <Icon size={20} className="text-foreground" />
          )}
        </View>
        <View className="flex-1 min-w-0">
          <View className="flex-row items-center gap-1.5">
            <Text className="text-foreground text-body font-semibold flex-shrink" numberOfLines={1}>
              {title}
            </Text>
            {row.repeats ? <RepeatIcon size={12} className="text-muted-foreground" /> : null}
            {row.hasReceipt ? <PaperclipIcon size={12} className="text-muted-foreground" /> : null}
          </View>
          {detail ? (
            <Text
              // Beside the button there is less room, and the day comes last.
              numberOfLines={onMarkPaid ? 2 : 1}
              className={`text-meta mt-0.5 ${refused || overdue || row.bookingCancelled ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {detail}
            </Text>
          ) : null}
        </View>
        {onMarkPaid ? null : (
          <Text className={`text-body font-semibold ${ink}`} style={{ fontVariant: ['tabular-nums'] }}>
            {amount}
          </Text>
        )}
      </Pressable>
      {onMarkPaid ? (
        <StillToPay amount={amount} ink={ink} name={title} onPress={onPress} onMarkPaid={onMarkPaid} />
      ) : null}
    </View>
  );
});
