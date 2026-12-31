import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RepeatIcon } from 'lucide-react-native';
import {
  categoryLabel,
  dayOfMonthLabel,
  minorToPesos,
  pesosToMinor,
  type MoneyRecurring,
} from '@/src/api';
import { useMoneyRecurring, useStopMoneyRecurring, useTheme, useUpdateMoneyRecurring } from '@/src/hooks';
import {
  Button,
  CardListSkeleton,
  EmptyState,
  ListRow,
  LoadFailed,
  ScreenHeader,
  TextButton,
  useConfirm,
} from '@/components';
import { FormCard, FormField, FormInput, FormSection } from '@/components/Form';
import { categoryIcon } from '@/components/money/icons';
import { signedAmount } from '@/components/money/MoneyRow';
import { dayLabel } from '@/src/lib/dates';
import { useKeyboardAwareScroll } from '@/src/lib/keyboard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** One repeating entry; tapped open to change its amount or stop it. */
function RecurringRow({
  item,
  first,
  open,
  onToggle,
  onSaved,
  onStop,
  onFieldFocus,
}: {
  item: MoneyRecurring;
  first: boolean;
  open?: boolean;
  onToggle?: () => void;
  /** The new amount went through: closes it, if it is still open. */
  onSaved?: () => void;
  onStop?: () => void;
  onFieldFocus?: () => void;
}) {
  const update = useUpdateMoneyRecurring();
  const [amount, setAmount] = useState(() => minorToPesos(item.amountMinor));
  /** What is wrong with the amount typed, once Save has been tried. */
  const [wrong, setWrong] = useState<string | null>(null);
  const income = item.kind === 'income';
  const title = item.counterparty || categoryLabel(item.kind, item.category);
  const signed = signedAmount(item.kind, item.amountMinor);
  // Two lines, so the next day is never what gets cut.
  const detail = item.stopped
    ? ['Stopped']
    : [`Every month on ${dayOfMonthLabel(item.dayOfMonth)}`, `Next: ${dayLabel(item.nextOn)}`];
  const said = [title, signed, ...detail, open ? 'open' : null].filter(Boolean).join(', ');

  const saveAmount = () => {
    const amountMinor = pesosToMinor(amount);
    if (!amountMinor) {
      setWrong('Enter an amount in pesos, like 1500 or 350.50.');
      return;
    }
    if (income && amountMinor < item.withheldMinor) {
      setWrong("It can't be less than the tax the client withholds each month.");
      return;
    }
    update.mutate(
      { id: item.id, amountMinor },
      {
        onSuccess: onSaved,
        onError: (err) => toastError("Couldn't save it", err),
      },
    );
  };

  return (
    // A stopped one only says what it was: read out as one thing, not four.
    <View accessible={item.stopped} accessibilityLabel={item.stopped ? said : undefined}>
      <ListRow
        first={first}
        icon={categoryIcon(item.kind, item.category)}
        title={title}
        lines={2}
        note={detail.join('\n')}
        trailing={
          <Text
            className={`text-body font-semibold ${income ? 'text-success' : 'text-foreground'}`}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {signed}
          </Text>
        }
        onPress={item.stopped ? undefined : onToggle}
        accessibilityLabel={said}
        accessibilityHint={open ? 'Closes it' : 'Change its amount, or stop it'}
      />
      {open ? (
        <View className="px-4 pt-1 pb-2 gap-2">
          <FormField
            label="Amount each month"
            wrong={!!wrong}
            hint={
              wrong ??
              'A new amount applies from the next one. Entries already made stay as they are — edit those in Money.'
            }
          >
            <View className="flex-row items-center gap-2">
              <View className="flex-1 min-w-0">
                <FormInput
                  value={amount}
                  onChangeText={(next) => {
                    setAmount(next);
                    setWrong(null);
                  }}
                  wrong={!!wrong}
                  lead={<Text className="text-muted-foreground text-control font-semibold">₱</Text>}
                  onFocus={onFieldFocus}
                  keyboardType="decimal-pad"
                  inputAccessoryViewButtonLabel={KEYBOARD_DONE}
                  accessibilityLabel="Amount each month, in pesos"
                />
              </View>
              <Button label="Save" busy={update.isPending && 'Saving…'} onPress={saveAmount} />
            </View>
          </FormField>
          {/* No bin: nothing is deleted, the entries already made stay. */}
          <TextButton tone="danger" icon={null} label="Stop repeating" onPress={() => onStop?.()} className="self-start" />
        </View>
      ) : null}
    </View>
  );
}

/**
 * What repeats every month: the subscription, the rent, a retainer. Each
 * makes an ordinary entry on its day — an expense as paid, income as due.
 * Started from an entry, with Repeat every month.
 */
export default function MoneyRecurringScreen() {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { recurring, isLoading, loadFailed, refetch } = useMoneyRecurring();
  const stop = useStopMoneyRecurring();
  // Asked here, not in the row: once it stops, the row moves to the other card
  // and would take the question with it.
  const confirm = useConfirm();
  const [open, setOpen] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const keyboard = useKeyboardAwareScroll();

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const askStop = (item: MoneyRecurring) =>
    confirm.ask({
      title: 'Stop repeating?',
      message: 'No more entries are made from it. The ones already made stay in your Money.',
      cancelLabel: 'Keep it',
      confirmLabel: 'Stop',
      busyLabel: 'Stopping…',
      onConfirm: () => stop.mutateAsync(item.id),
    });

  const running = recurring.filter((r) => !r.stopped);
  const stopped = recurring.filter((r) => r.stopped);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Repeats every month" subtitle="Made on their day, once" />
      {/* The amount opens inline, often low on the list: without this the
          keyboard came up over the very field being changed. */}
      <View className="flex-1">
        <ScrollView
          ref={keyboard.scrollRef}
          onScroll={keyboard.onScroll}
          scrollEventThrottle={keyboard.scrollEventThrottle}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: PAGE_MARGIN,
            paddingTop: 12,
            paddingBottom: pageBottom + keyboard.room,
            gap: SECTION_GAP,
          }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
        >
          {isLoading ? (
            <View className="-mx-5">
              <CardListSkeleton count={3} />
            </View>
          ) : loadFailed && recurring.length === 0 ? (
            <LoadFailed what="what repeats" onRetry={() => void refetch()} />
          ) : recurring.length === 0 ? (
            <EmptyState
              fill
              icon={RepeatIcon}
              title="Nothing repeats yet"
              body="Open an entry that comes every month — a subscription, your studio rent, a retainer — and turn on Repeat every month. Money adds it on its day."
            />
          ) : (
            <>
              {running.length > 0 ? (
                <FormCard>
                  {running.map((item, i) => (
                    <RecurringRow
                      key={item.id}
                      item={item}
                      first={i === 0}
                      open={open === item.id}
                      onToggle={() => setOpen((current) => (current === item.id ? null : item.id))}
                      onSaved={() => setOpen((current) => (current === item.id ? null : current))}
                      onStop={() => askStop(item)}
                      onFieldFocus={() => keyboard.onFocus()}
                    />
                  ))}
                </FormCard>
              ) : null}
              {stopped.length > 0 ? (
                <FormSection title="Stopped">
                  <FormCard>
                    {stopped.map((item, i) => (
                      <RecurringRow key={item.id} item={item} first={i === 0} />
                    ))}
                  </FormCard>
                </FormSection>
              ) : null}
              <Text className="text-muted-foreground text-meta">
                Expenses are added as paid on their day; income is added as due, for you to mark received when it
                lands.
              </Text>
            </>
          )}
        </ScrollView>
      </View>
      {confirm.element}
    </SafeAreaView>
  );
}
