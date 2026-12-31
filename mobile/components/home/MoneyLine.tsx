import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Panel, PanelFailed } from '@/components/home/HomePanel';
import { PressableFade } from '@/components/PressableFade';
import { Skeleton } from '@/components/Skeleton';
import { useAuth, useMoneyInsights, useMoneySummary } from '@/src/hooks';
import { formatMoney, monthOf, monthRange, todayIso } from '@/src/api';
import { MONTH_NAMES } from '@/src/lib/home-day';

const BAR = { width: 18, height: 56 };

/** The last `n` months up to this one, oldest first, as "2026-10" keys. */
function lastMonths(n: number, now = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

/** What came in this month, what is still to come, and the half year behind it. */
export function MoneyLine() {
  const { user } = useAuth();
  const enabled = { enabled: !!user?.id };
  // Six months reach back into last year until June, and the insights come a
  // calendar year at a time: then it takes two. Worked out each time, since
  // Home stays open past the end of a month.
  const months = lastMonths(6);
  const year = Number(months[5].slice(0, 4));
  const spansYears = Number(months[0].slice(0, 4)) !== year;
  const { insights: current, loadFailed, refetch } = useMoneyInsights(year, enabled);
  const { insights: before } = useMoneyInsights(year - 1, { enabled: !!user?.id && spansYears });
  const range = monthRange(monthOf(todayIso()));
  const { summary } = useMoneySummary(range.from, range.to, enabled);

  if (!current || (spansYears && !before)) {
    if (loadFailed) {
      return (
        <Panel className="py-1.5">
          <PanelFailed what="your money" onRetry={() => refetch()} />
        </Panel>
      );
    }
    return (
      <Panel className="px-5 py-4">
        <View accessible accessibilityLabel="Loading your money">
          <Skeleton style={{ width: 130, height: 13 }} />
          <Skeleton style={{ width: 110, height: 24, marginTop: 8 }} />
          <Skeleton style={{ width: 150, height: 13, marginTop: 8 }} />
        </View>
      </Panel>
    );
  }

  const income = months.map(
    (key) => [...(before?.months ?? []), ...current.months].find((m) => m.month === key)?.incomeMinor ?? 0,
  );
  const thisMonth = income[5];
  const peak = Math.max(...income, 1);
  const name = MONTH_NAMES[Number(months[5].slice(5, 7)) - 1];
  // Left out until it is known: "Nothing left to collect" while it was still
  // being asked, or could not be, was a claim about somebody's money.
  const under = !summary
    ? null
    : summary.owedToYouMinor > 0
      ? `${formatMoney(summary.owedToYouMinor)} still to come`
      : income.some((amount) => amount > 0)
        ? 'Nothing left to collect'
        : 'Record what a job paid';

  return (
    <Panel className="">
      <PressableFade
        onPress={() => router.push('/money')}
        accessibilityRole="button"
        accessibilityLabel={[`Money. Earned in ${name}, ${formatMoney(thisMonth)}`, under].filter(Boolean).join('. ')}
        className="flex-row items-center gap-4 px-5 py-4"
      >
        <View className="flex-1 min-w-0">
          <Text className="text-muted-foreground text-meta">Earned in {name}</Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            className="text-foreground text-title font-bold tracking-tight"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {formatMoney(thisMonth)}
          </Text>
          {under ? <Text className="text-muted-foreground text-meta">{under}</Text> : null}
        </View>
        <View className="flex-row items-end gap-1.5" style={{ height: BAR.height }}>
          {income.map((amount, i) => (
            <View
              key={months[i]}
              className={`rounded-sm ${i === 5 ? 'bg-primary' : 'bg-action-soft'}`}
              style={{ width: BAR.width, height: Math.max(4, Math.round((amount / peak) * BAR.height)) }}
            />
          ))}
        </View>
      </PressableFade>
    </Panel>
  );
}
