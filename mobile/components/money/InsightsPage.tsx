import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import {
  ChartColumnIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LandmarkIcon,
  RepeatIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  categoryLabel,
  formatMoney,
  todayIso,
  type MoneyInsights,
  type MoneyKind,
} from '@/src/api';
import { useMoneyInsights, useMoneyRecurring, useTheme } from '@/src/hooks';
import { CardListSkeleton, EmptyState, IconButton, ListRow, LoadFailed } from '@/components';
import { FormCard, FormSection } from '@/components/Form';
import { YearStepper } from '@/components/money/YearStepper';
import { categoryIcon } from '@/components/money/icons';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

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

/** "Mar 8": how far into last year this year is compared. No year: the sentence has just said it. */
function monthAndDay(day: string): string {
  const month = Number(day.slice(5, 7));
  return `${MONTH_SHORT[month - 1]} ${Number(day.slice(8, 10))}`;
}

/** A row in a card, with a bar under it for its share of the largest. */
function ShareRow({
  label,
  detail,
  minor,
  share,
  tone,
  icon: Icon,
  first,
  onPress,
}: {
  label: string;
  detail: string;
  minor: number;
  share: number;
  tone: 'in' | 'out';
  icon?: LucideIcon;
  first: boolean;
  onPress?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const income = tone === 'in';
  const look = `min-h-[52px] px-4 py-2.5 ${first ? '' : 'border-t border-border/40'}`;
  const said = `${label}, ${formatMoney(minor)}, ${detail}`;
  const parts = (
    <>
      <View className="flex-row items-center gap-3">
        {Icon ? <Icon size={20} color={palette.secondaryForeground} /> : null}
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {label}
          </Text>
          <Text className="text-muted-foreground text-meta">{detail}</Text>
        </View>
        <Text
          className={`text-body font-semibold ${minor < 0 ? 'text-destructive' : income ? 'text-success' : 'text-foreground'}`}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {formatMoney(minor)}
        </Text>
        {onPress ? <ChevronRightIcon size={16} color={palette.mutedForeground} /> : null}
      </View>
      <View className="h-1.5 rounded-full bg-muted mt-2 overflow-hidden">
        <View
          className={`h-full rounded-full ${income ? 'bg-success' : 'bg-primary'}`}
          style={{ width: `${Math.max(2, Math.round(share * 100))}%` }}
        />
      </View>
    </>
  );

  // A plain fact, as in ListRow: not a button that is turned off.
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={said} className={look}>
        {parts}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said}
      className={`${look} active:opacity-60`}
    >
      {parts}
    </Pressable>
  );
}

/**
 * Twelve months as pairs of bars, drawn with plain views: in beside out,
 * against the year's biggest month. A month is tapped to read its figures,
 * anywhere in its column; at twelve across that is still narrow for a finger,
 * so the arrows under the chart step through them too.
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
    <View className="flex-row" style={{ height: height + 24 }}>
      {months.map((m, i) => {
        const on = i === selected;
        return (
          <Pressable
            key={m.month}
            onPress={() => onSelect(i)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${MONTH_LONG[i]}: ${formatMoney(m.incomeMinor)} in, ${formatMoney(m.expenseMinor)} out`}
            className="flex-1 h-full items-center justify-end active:opacity-60"
          >
            <View
              className={`flex-row items-end justify-center gap-[2px] w-full rounded ${on ? 'bg-muted' : ''}`}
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
              maxFontSizeMultiplier={1.3}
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
  const pageBottom = usePageBottom();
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
  const { data: repeats, refetch: refetchRepeats } = useMoneyRecurring();
  // Null until it is known: "None yet" while it loads, or after it failed, is a guess.
  const running = repeats ? repeats.filter((r) => !r.stopped).length : null;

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
    await Promise.all([refetch(), refetchRepeats()]);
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
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
      >
        {/* Tax help and what repeats: first, above every chart (board 303).
            They sat under all of them, and whatever the year showed. */}
        <FormCard>
          <ListRow
            first
            icon={LandmarkIcon}
            title="Tax help"
            note="Estimates, your 2307s and due dates"
            onPress={() => router.push(`/money/tax?year=${year}`)}
            accessibilityHint="Estimates, the ₱3M line, your 2307s and when returns are due"
          />
          <ListRow
            icon={RepeatIcon}
            title="Repeats"
            note={running === null ? undefined : running > 0 ? 'Subscriptions, rent, retainers' : 'Turn on Repeat on an entry'}
            value={running === null ? undefined : running > 0 ? `${running} set up` : 'None yet'}
            onPress={() => router.push('/money/recurring')}
            accessibilityHint="Subscriptions, rent, retainers"
          />
        </FormCard>

        <YearStepper year={year} first={FIRST_YEAR} last={thisYear} onChange={switchYear} />

        {!y ? (
          isLoading ? (
            <View className="-mx-5">
              <CardListSkeleton count={3} />
            </View>
          ) : loadFailed ? (
            <LoadFailed what="your insights" onRetry={() => void refetch()} compact />
          ) : null
        ) : empty ? (
          <EmptyState
            icon={ChartColumnIcon}
            title={`Nothing recorded in ${year}`}
            body="Once money comes in or goes out, this is where you see the year: your best months, where it went, and what each job earned."
          />
        ) : (
          <>
            {/* The year so far. */}
            <FormCard>
              <View className="p-4">
                <Text className="text-muted-foreground text-meta font-semibold">
                  {year === thisYear ? `Kept so far in ${year}` : `Kept in ${year}`}
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.5}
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
                  <Text className="text-meta mt-3 text-muted-foreground">
                    Income is{' '}
                    <Text className={`font-bold ${incomeChange.up ? 'text-success' : 'text-foreground'}`}>
                      {incomeChange.text}
                    </Text>{' '}
                    on {year - 1}
                    {year === thisYear ? ` to ${monthAndDay(y.lastYear.through)}` : ''}.
                  </Text>
                ) : null}
                {y.withheldMinor > 0 ? (
                  <Text className="text-muted-foreground text-meta mt-2">
                    {formatMoney(y.withheldMinor)} was withheld by clients as tax. Keep their 2307s.
                  </Text>
                ) : null}
              </View>
            </FormCard>

            {/* Month by month. */}
            <FormSection title="Month by month">
              <FormCard>
                <View className="p-4">
                  <MonthBars months={y.months} selected={selected} onSelect={setPicked} />
                  {month ? (
                    <View className="flex-row items-center gap-2 mt-3">
                      <IconButton
                        icon={ChevronLeftIcon}
                        label="Previous month"
                        filled
                        disabled={selected <= 0}
                        onPress={() => setPicked(Math.max(0, selected - 1))}
                      />
                      <View className="flex-1 min-w-0" accessible accessibilityLiveRegion="polite">
                        <Text className="text-foreground text-body font-bold text-center">{MONTH_LONG[selected]}</Text>
                        <Text className="text-meta text-center" style={{ fontVariant: ['tabular-nums'] }}>
                          <Text className="text-success font-bold">{formatMoney(month.incomeMinor)}</Text>
                          <Text className="text-muted-foreground"> in · </Text>
                          <Text className="text-foreground font-bold">{formatMoney(month.expenseMinor)}</Text>
                          <Text className="text-muted-foreground"> out</Text>
                        </Text>
                      </View>
                      <IconButton
                        icon={ChevronRightIcon}
                        label="Next month"
                        filled
                        disabled={selected >= y.months.length - 1}
                        onPress={() => setPicked(Math.min(y.months.length - 1, selected + 1))}
                      />
                    </View>
                  ) : null}
                  <View className="flex-row gap-4 mt-3">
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
              </FormCard>
            </FormSection>

            {y.packages.length > 0 ? (
              <FormSection title="What each job earned">
                <FormCard>
                  {y.packages.map((p, i) => (
                    <ShareRow
                      key={p.id}
                      label={p.title}
                      detail={`${formatMoney(p.receivedMinor)} in${p.costsMinor > 0 ? ` · ${formatMoney(p.costsMinor)} costs` : ''}`}
                      minor={p.profitMinor}
                      share={Math.max(p.profitMinor, 0) / topJob}
                      tone="in"
                      first={i === 0}
                      onPress={() => router.push(`/money/packages/${p.id}`)}
                    />
                  ))}
                </FormCard>
              </FormSection>
            ) : null}

            {y.topClients.length > 0 ? (
              <FormSection title="Top clients">
                <FormCard>
                  {y.topClients.map((c, i) => (
                    <ShareRow
                      key={c.name}
                      label={c.name}
                      detail={`${c.count} ${c.count === 1 ? 'payment' : 'payments'}`}
                      minor={c.totalMinor}
                      share={c.totalMinor / topClient}
                      tone="in"
                      first={i === 0}
                    />
                  ))}
                </FormCard>
                {y.unnamedIncomeMinor > 0 ? (
                  <Text className="text-muted-foreground text-meta">
                    {formatMoney(y.unnamedIncomeMinor)} of income has no client named. Add one on the entry to see it here.
                  </Text>
                ) : null}
              </FormSection>
            ) : null}

            {spending.length > 0 ? (
              <FormSection title="Where it went">
                <FormCard>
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
                    />
                  ))}
                </FormCard>
              </FormSection>
            ) : null}

            {earning.length > 0 ? (
              <FormSection title="Where it came from">
                <FormCard>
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
                    />
                  ))}
                </FormCard>
              </FormSection>
            ) : null}
          </>
        )}

        <Text className="text-muted-foreground text-meta text-center">
          Counted on the day each was paid, from what you’ve recorded. For planning — not tax advice.
        </Text>
      </ScrollView>
  );
}
