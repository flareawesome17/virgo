import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ChartColumnIcon, ChevronLeftIcon, ChevronRightIcon, LandmarkIcon, RepeatIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  categoryLabel,
  formatMoney,
  todayIso,
  type MoneyInsights,
  type MoneyKind,
} from '@/src/api';
import { useMoneyInsights, useMoneyRecurring, useTheme } from '@/src/hooks';
import { CardListSkeleton, EmptyState } from '@/components';
import { LoadFailed } from '@/components/LoadFailed';
import { categoryIcon } from '@/components/money/icons';
import { PALETTES } from '@/theme';

for (const Icon of [ChartColumnIcon, ChevronLeftIcon, ChevronRightIcon, LandmarkIcon, RepeatIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
/** The oldest year the ledger takes. */
const FIRST_YEAR = 2000;

/** "up 24%" / "down 8%" against last year, or null when there is nothing to compare. */
function change(now: number, before: number): { up: boolean; text: string } | null {
  if (before <= 0 || now === before) return null;
  const pct = Math.round((Math.abs(now - before) / before) * 100);
  if (pct === 0) return null;
  return { up: now > before, text: `${now > before ? 'up' : 'down'} ${pct}%` };
}

/** "Mar 8": how far into last year this year is compared. */
function shortDate(day: string): string {
  const month = Number(day.slice(5, 7));
  return `${MONTH_SHORT[month - 1]} ${Number(day.slice(8, 10))}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="mt-7">
      <Text
        accessibilityRole="header"
        className="text-foreground text-heading leading-6 font-bold mb-2.5"
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

/** A row with a bar under it for its share of the largest. */
function ShareRow({
  label,
  detail,
  minor,
  share,
  tone,
  icon: Icon,
  first,
  last,
  onPress,
}: {
  label: string;
  detail?: string;
  minor: number;
  share: number;
  tone: 'in' | 'out';
  icon?: ReturnType<typeof categoryIcon>;
  first: boolean;
  last: boolean;
  onPress?: () => void;
}) {
  const income = tone === 'in';
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}, ${formatMoney(minor)}${detail ? `, ${detail}` : ''}`}
      className={`bg-card px-4 py-3 ${onPress ? 'active:opacity-60' : ''} ${first ? 'rounded-t-2xl' : ''} ${
        last ? 'rounded-b-2xl' : 'border-b border-border'
      }`}
    >
      <View className="flex-row items-center gap-3">
        {Icon ? (
          <View
            className={`w-8 h-8 rounded-xl items-center justify-center ${income ? 'bg-success/15' : 'bg-primary/10'}`}
          >
            <Icon size={15} className={income ? 'text-success' : 'text-primary'} />
          </View>
        ) : null}
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {label}
          </Text>
          {detail ? (
            <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
              {detail}
            </Text>
          ) : null}
        </View>
        <Text
          className={`text-body font-bold ${minor < 0 ? 'text-destructive' : income ? 'text-success' : 'text-foreground'}`}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {formatMoney(minor)}
        </Text>
      </View>
      <View className="h-1.5 rounded-full bg-muted mt-2 overflow-hidden">
        <View
          className={`h-full rounded-full ${income ? 'bg-success' : 'bg-primary'}`}
          style={{ width: `${Math.max(2, Math.round(share * 100))}%` }}
        />
      </View>
    </Pressable>
  );
}

/**
 * Twelve months as pairs of bars, drawn with plain views: in beside out,
 * against the year's biggest month. A month is tapped to read its figures.
 */
function MonthBars({
  months,
  selected,
  onSelect,
}: {
  months: MoneyInsights['months'];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const top = Math.max(1, ...months.map((m) => Math.max(m.incomeMinor, m.expenseMinor)));
  const height = 120;
  return (
    <View className="flex-row items-end" style={{ height: height + 24 }}>
      {months.map((m, i) => {
        const on = i === selected;
        return (
          <Pressable
            key={m.month}
            onPress={() => onSelect(i)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${MONTH_LONG[i]}: ${formatMoney(m.incomeMinor)} in, ${formatMoney(m.expenseMinor)} out`}
            className="flex-1 items-center active:opacity-60"
          >
            <View
              className={`flex-row items-end justify-center gap-[2px] w-full rounded-lg ${on ? 'bg-muted' : ''}`}
              style={{ height, paddingHorizontal: 2, paddingTop: 4 }}
            >
              <View
                className="bg-success rounded-t-[3px]"
                style={{ width: '40%', height: m.incomeMinor > 0 ? Math.max(2, (m.incomeMinor / top) * (height - 4)) : 0 }}
              />
              <View
                className="bg-primary/70 rounded-t-[3px]"
                style={{ width: '40%', height: m.expenseMinor > 0 ? Math.max(2, (m.expenseMinor / top) * (height - 4)) : 0 }}
              />
            </View>
            <Text
              className={`text-eyebrow mt-1.5 ${on ? 'text-foreground font-bold' : 'text-muted-foreground'}`}
              numberOfLines={1}
            >
              {MONTH_SHORT[i]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Insights: a year of Money at a glance — what came in and went out each
 * month, where it went, who paid the most, and what each job earned.
 * Counted on the day money moved, like the rest of Money.
 *
 * A page, not a screen: Money holds it as one of its tabs, under its own
 * header. `year` and `month` (YYYY-MM) are where it opens.
 */
export function InsightsPage(params: { year?: string; month?: string }) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const today = todayIso();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(() => {
    const asked = Number(params.year);
    return Number.isInteger(asked) && asked >= FIRST_YEAR && asked <= thisYear ? asked : thisYear;
  });
  const [picked, setPicked] = useState<number | null>(() => {
    const asked = Number(params.month?.slice(5, 7));
    return Number.isInteger(asked) && asked >= 1 && asked <= 12 ? asked - 1 : null;
  });
  const [refreshing, setRefreshing] = useState(false);
  const { insights, isLoading, loadFailed, refetch } = useMoneyInsights(year);
  const { recurring } = useMoneyRecurring();
  const running = recurring.filter((r) => !r.stopped).length;

  // This year opens on this month; a past year on its busiest.
  const selected = useMemo(() => {
    if (picked !== null) return picked;
    if (!insights) return 0;
    if (year === thisYear) return Number(today.slice(5, 7)) - 1;
    let best = 0;
    insights.months.forEach((m, i) => {
      const b = insights.months[best];
      if (m.incomeMinor + m.expenseMinor > b.incomeMinor + b.expenseMinor) best = i;
    });
    return best;
  }, [picked, insights, year, thisYear, today]);

  const switchYear = (next: number) => {
    setYear(next);
    setPicked(null);
  };

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const y = insights;
  const empty = y ? y.incomeMinor + y.expenseMinor === 0 && y.packages.length === 0 : false;
  const kept = y ? y.incomeMinor - y.expenseMinor : 0;
  const incomeChange = y ? change(y.incomeMinor, y.lastYear.incomeMinor) : null;
  const month = y?.months[selected];

  const byKind = (kind: MoneyKind) => (y ? y.byCategory.filter((c) => c.kind === kind).slice(0, 6) : []);
  const spending = byKind('expense');
  const earning = byKind('income');
  const topSpend = Math.max(1, ...spending.map((c) => c.totalMinor));
  const topEarn = Math.max(1, ...earning.map((c) => c.totalMinor));
  const topClient = Math.max(1, ...(y?.topClients.map((c) => c.totalMinor) ?? []));
  const topJob = Math.max(1, ...(y?.packages.map((p) => Math.max(p.profitMinor, 0)) ?? []));

  return (
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
      >
        {/* Tax help and what repeats: first, above every chart (board 303).
            They sat under all of them, and whatever the year showed. */}
        <View className="mt-1 bg-card rounded-[20px] border border-border/40 overflow-hidden">
          <Pressable
            onPress={() => router.push(`/money/tax?year=${year}`)}
            accessibilityRole="button"
            accessibilityHint="Estimates, the ₱3M line, your 2307s and when returns are due"
            className="min-h-[56px] px-4 py-3 flex-row items-center gap-3 active:opacity-60"
          >
            <View className="w-8 h-8 rounded-[10px] bg-success/15 items-center justify-center">
              <LandmarkIcon size={16} color={palette.success} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold">Tax help</Text>
              <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
                Estimates, your 2307s and when returns are due
              </Text>
            </View>
            <ChevronRightIcon size={16} className="text-muted-foreground" />
          </Pressable>
          <Pressable
            onPress={() => router.push('/money/recurring')}
            accessibilityRole="button"
            accessibilityHint="Subscriptions, rent, retainers"
            className="min-h-[56px] px-4 py-3 flex-row items-center gap-3 border-t border-border/40 active:opacity-60"
          >
            <View className="w-8 h-8 rounded-[10px] bg-primary/10 items-center justify-center">
              <RepeatIcon size={16} color={palette.primary} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold">Repeats</Text>
              <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
                {running > 0 ? 'Subscriptions, rent, retainers' : 'Turn on Repeat on an entry'}
              </Text>
            </View>
            <Text className="text-muted-foreground text-meta">{running > 0 ? `${running} set up` : 'None yet'}</Text>
            <ChevronRightIcon size={16} className="text-muted-foreground" />
          </Pressable>
        </View>

        <View className="mt-5 flex-row items-center gap-2">
          <Pressable
            onPress={() => switchYear(Math.max(FIRST_YEAR, year - 1))}
            disabled={year <= FIRST_YEAR}
            accessibilityRole="button"
            accessibilityLabel="Previous year"
            className="w-10 h-10 rounded-xl bg-secondary items-center justify-center active:opacity-60"
          >
            <ChevronLeftIcon size={18} className="text-foreground" />
          </Pressable>
          <Text className="flex-1 text-center text-foreground text-heading font-bold" accessibilityRole="header">
            {year}
          </Text>
          <Pressable
            onPress={() => switchYear(Math.min(thisYear, year + 1))}
            disabled={year >= thisYear}
            accessibilityRole="button"
            accessibilityLabel="Next year"
            className="w-10 h-10 rounded-xl bg-secondary items-center justify-center active:opacity-60"
            style={{ opacity: year >= thisYear ? 0.4 : 1 }}
          >
            <ChevronRightIcon size={18} className="text-foreground" />
          </Pressable>
        </View>

        {!y ? (
          isLoading ? (
            <View className="-mx-5 mt-4">
              <CardListSkeleton count={3} />
            </View>
          ) : loadFailed ? (
            <View className="mt-10">
              <LoadFailed what="your insights" onRetry={() => void refetch()} compact />
            </View>
          ) : null
        ) : empty ? (
          <View className="mt-8">
            <EmptyState
              icon={ChartColumnIcon}
              title={`Nothing recorded in ${year}`}
              body="Once money comes in or goes out, this is where you see the year: your best months, where it went, and what each job earned."
            />
          </View>
        ) : (
          <>
            {/* The year so far. */}
            <View className="mt-4 bg-card rounded-[20px] border border-border/40 p-5">
              <Text className="text-muted-foreground text-meta font-semibold">
                {year === thisYear ? `Kept so far in ${year}` : `Kept in ${year}`}
              </Text>
              <Text
                numberOfLines={1}
                className={`text-display font-bold tracking-tight mt-1 ${kept < 0 ? 'text-destructive' : 'text-foreground'}`}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {formatMoney(kept)}
              </Text>
              <View className="mt-3 gap-1.5">
                <View className="flex-row justify-between">
                  <Text className="text-muted-foreground text-meta font-semibold">In</Text>
                  <Text className="text-success text-body font-bold" style={{ fontVariant: ['tabular-nums'] }}>
                    {formatMoney(y.incomeMinor)}
                  </Text>
                </View>
                <View className="flex-row justify-between">
                  <Text className="text-muted-foreground text-meta font-semibold">Out</Text>
                  <Text className="text-foreground text-body font-bold" style={{ fontVariant: ['tabular-nums'] }}>
                    {formatMoney(y.expenseMinor)}
                  </Text>
                </View>
              </View>
              {incomeChange ? (
                <Text className="text-meta mt-3 leading-[18px] text-muted-foreground">
                  Income is{' '}
                  <Text className={`font-bold ${incomeChange.up ? 'text-success' : 'text-foreground'}`}>
                    {incomeChange.text}
                  </Text>{' '}
                  on {year - 1}
                  {year === thisYear ? ` to ${shortDate(y.lastYear.through)}` : ''}.
                </Text>
              ) : null}
              {y.withheldMinor > 0 ? (
                <Text className="text-muted-foreground text-meta mt-2 leading-[17px]">
                  {formatMoney(y.withheldMinor)} was withheld by clients as tax. Keep their 2307s.
                </Text>
              ) : null}
            </View>

            {/* Month by month. */}
            <Section title="Month by month">
              <View className="bg-card rounded-[20px] border border-border/40 px-3 pt-3 pb-2">
                <MonthBars months={y.months} selected={selected} onSelect={setPicked} />
                {month ? (
                  <View className="flex-row items-center justify-between mt-2 px-1">
                    <Text className="text-foreground text-body font-bold">{MONTH_LONG[selected]}</Text>
                    <Text className="text-meta" style={{ fontVariant: ['tabular-nums'] }}>
                      <Text className="text-success font-bold">{formatMoney(month.incomeMinor)}</Text>
                      <Text className="text-muted-foreground"> in · </Text>
                      <Text className="text-foreground font-bold">{formatMoney(month.expenseMinor)}</Text>
                      <Text className="text-muted-foreground"> out</Text>
                    </Text>
                  </View>
                ) : null}
                <View className="flex-row gap-4 mt-2 px-1">
                  <View className="flex-row items-center gap-1.5">
                    <View className="w-2.5 h-2.5 rounded-sm bg-success" />
                    <Text className="text-muted-foreground text-meta">In</Text>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View className="w-2.5 h-2.5 rounded-sm bg-primary/70" />
                    <Text className="text-muted-foreground text-meta">Out</Text>
                  </View>
                </View>
              </View>
            </Section>

            {y.packages.length > 0 ? (
              <Section title="What each job earned">
                {y.packages.map((p, i) => (
                  <ShareRow
                    key={p.id}
                    label={p.title}
                    detail={`${formatMoney(p.receivedMinor)} in${p.costsMinor > 0 ? ` · ${formatMoney(p.costsMinor)} costs` : ''}`}
                    minor={p.profitMinor}
                    share={Math.max(p.profitMinor, 0) / topJob}
                    tone="in"
                    first={i === 0}
                    last={i === y.packages.length - 1}
                    onPress={() => router.push(`/money/packages/${p.id}`)}
                  />
                ))}
              </Section>
            ) : null}

            {y.topClients.length > 0 ? (
              <Section title="Top clients">
                {y.topClients.map((c, i) => (
                  <ShareRow
                    key={c.name}
                    label={c.name}
                    detail={`${c.count} ${c.count === 1 ? 'payment' : 'payments'}`}
                    minor={c.totalMinor}
                    share={c.totalMinor / topClient}
                    tone="in"
                    first={i === 0}
                    last={i === y.topClients.length - 1}
                  />
                ))}
                {y.unnamedIncomeMinor > 0 ? (
                  <Text className="text-muted-foreground text-meta mt-2 px-1 leading-[17px]">
                    {formatMoney(y.unnamedIncomeMinor)} of income has no client named. Add one on the entry to see it here.
                  </Text>
                ) : null}
              </Section>
            ) : null}

            {spending.length > 0 ? (
              <Section title="Where it went">
                {spending.map((c, i) => (
                  <ShareRow
                    key={c.category}
                    label={categoryLabel('expense', c.category)}
                    detail={`${Math.round((c.totalMinor / Math.max(1, y.expenseMinor)) * 100)}% of spending`}
                    minor={c.totalMinor}
                    share={c.totalMinor / topSpend}
                    tone="out"
                    icon={categoryIcon('expense', c.category)}
                    first={i === 0}
                    last={i === spending.length - 1}
                  />
                ))}
              </Section>
            ) : null}

            {earning.length > 0 ? (
              <Section title="Where it came from">
                {earning.map((c, i) => (
                  <ShareRow
                    key={c.category}
                    label={categoryLabel('income', c.category)}
                    detail={`${c.count} ${c.count === 1 ? 'entry' : 'entries'}`}
                    minor={c.totalMinor}
                    share={c.totalMinor / topEarn}
                    tone="in"
                    icon={categoryIcon('income', c.category)}
                    first={i === 0}
                    last={i === earning.length - 1}
                  />
                ))}
              </Section>
            ) : null}
          </>
        )}

        <Text className="mt-8 text-muted-foreground text-meta leading-[17px] text-center">
          Counted on the day each was paid, from what you’ve recorded. For planning — not tax advice.
        </Text>
      </ScrollView>
  );
}
