import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { PiggyBankIcon, PlusIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { formatMoney, monthLabel, savingProgress, type MoneySaving } from '@/src/api';
import { useMoneySavings, useTheme } from '@/src/hooks';
import { CardListSkeleton, EmptyState } from '@/components';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { PressableFade } from '@/components/PressableFade';
import { SavingBar, SavingTile } from '@/components/money/SavingBits';
import { CARD_GAP, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

cssInterop(PlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** A place in the grid: half the page, with half the gap on every side of it. */
const CELL = { width: '50%', padding: CARD_GAP / 2 } as const;
/** As tall as its neighbour in the row, and taller than the least when the text is large. */
const TILE = 'grow min-h-[172px] rounded-[20px]';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * What stands under a saving's amount: how far there is to go. `dated` adds
 * by when, for a screen reader; half a phone's width has no room for it, and
 * the saving's own screen says it.
 */
export function savingLine(saving: MoneySaving, today: string, dated = false): string {
  if (!saving.goalMinor) return 'No goal set';
  const left = saving.goalMinor - saving.balanceMinor;
  if (left <= 0) return 'Goal reached';
  const by =
    dated && saving.targetDate
      ? `, by ${MONTH_NAMES[Number(saving.targetDate.slice(5, 7)) - 1]}${
          saving.targetDate.slice(0, 4) === today.slice(0, 4) ? '' : ` ${saving.targetDate.slice(0, 4)}`
        }`
      : '';
  return `${formatMoney(left)} to go${by}`;
}

function SavingCard({ saving, today }: { saving: MoneySaving; today: string }) {
  const progress = savingProgress(saving);
  return (
    <PressableFade
      onPress={() => router.push(`/money/savings/${saving.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${saving.name}, ${formatMoney(saving.balanceMinor)}. ${savingLine(saving, today, true)}`}
      style={{ flexGrow: 1 }}
      className={`${TILE} border border-border/40 bg-card p-4`}
    >
      <SavingTile saving={saving} />
      <Text className="text-foreground text-body font-semibold mt-3" numberOfLines={1}>
        {saving.name}
      </Text>
      <Text
        className="text-foreground text-title font-bold tracking-tight mt-0.5"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {formatMoney(saving.balanceMinor)}
      </Text>
      <View className="grow" />
      {progress !== null ? (
        <View className="mt-2.5">
          <SavingBar progress={progress} />
        </View>
      ) : null}
      <Text className="text-muted-foreground text-meta mt-2" numberOfLines={1}>
        {savingLine(saving, today)}
      </Text>
    </PressableFade>
  );
}

/**
 * Savings: everything being put aside, and what is left that is not.
 *
 * As many as the person wants, two across. The total leads; under it, what
 * went in this month and what of the month's money has no job yet. Virgo
 * holds none of it, which is said once, at the bottom, in plain words.
 */
export function SavingsPage({
  month,
  today,
  keptMinor,
}: {
  /** The month Money is on, YYYY-MM: what "this month" means here. */
  month: string;
  today: string;
  /** In less out for that month; null while it is not known. */
  keptMinor: number | null;
}) {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { savings, totalMinor, monthMinor, isLoading, loadFailed, refetch } = useMoneySavings(month);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const add = () => router.push('/money/savings/new');
  const thisMonth = month === today.slice(0, 7);
  const free = keptMinor === null ? null : keptMinor - monthMinor;

  if (isLoading && savings.length === 0) {
    return (
      <View className="mt-1">
        <CardListSkeleton count={3} />
      </View>
    );
  }
  if (loadFailed && savings.length === 0) {
    return <LoadFailed what="your savings" onRetry={() => void refetch()} />;
  }

  return (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: pageBottom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
    >
      {savings.length === 0 ? (
        // Nothing yet: what it is for, and the one thing to do about it.
        <EmptyState
          icon={PiggyBankIcon}
          title="Put some aside"
          body="For the next lens, the tax bill, the slow months. Make as many as you like, and move a share into them whenever a client pays."
          action={{ label: 'New saving', icon: PlusIcon, onPress: add }}
        />
      ) : (
        <>
          <FormCard>
            <View className="p-4">
              {/* The words are the heading; the amount is only read. */}
              <Text className="text-muted-foreground text-meta font-semibold" accessibilityRole="header">
                Set aside
              </Text>
              <Text
                className="text-foreground text-display font-bold tracking-tight mt-0.5"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {formatMoney(totalMinor)}
              </Text>
              <View className="flex-row gap-4 mt-4 pt-4 border-t border-border/40">
                <View className="flex-1 min-w-0">
                  <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                    {thisMonth ? 'Added this month' : `Added in ${monthLabel(month, today)}`}
                  </Text>
                  <Text
                    className={`text-heading font-bold mt-0.5 ${monthMinor > 0 ? 'text-success' : 'text-foreground'}`}
                    numberOfLines={1}
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {monthMinor > 0 ? '+' : ''}
                    {formatMoney(monthMinor)}
                  </Text>
                </View>
                {free !== null ? (
                  <View className="flex-1 min-w-0">
                    <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                      Kept, not set aside
                    </Text>
                    <Text
                      className="text-foreground text-heading font-bold mt-0.5"
                      numberOfLines={1}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {formatMoney(Math.max(free, 0))}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </FormCard>

          <View className="flex-row flex-wrap" style={{ marginHorizontal: -CARD_GAP / 2, marginTop: CARD_GAP / 2 }}>
            {savings.map((saving) => (
              <View key={saving.id} style={CELL}>
                <SavingCard saving={saving} today={today} />
              </View>
            ))}
            <View style={CELL}>
              <PressableFade
                onPress={add}
                accessibilityRole="button"
                accessibilityLabel="New saving"
                style={{ flexGrow: 1 }}
                className={`${TILE} border border-dashed border-border items-center justify-center gap-2`}
              >
                <PlusIcon size={20} className="text-primary" />
                <Text className="text-primary text-body font-semibold">New saving</Text>
              </PressableFade>
            </View>
          </View>
        </>
      )}

      <Text className="text-muted-foreground text-meta text-center mt-5 px-2">
        Virgo doesn’t hold your money. These are your own notes of what you’ve put aside, wherever you keep it.
      </Text>
    </ScrollView>
  );
}
