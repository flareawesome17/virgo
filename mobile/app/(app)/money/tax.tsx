import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { CalendarClockIcon, InfoIcon, LandmarkIcon } from 'lucide-react-native';
import {
  formatMoney,
  TAX_FORM_LABELS,
  todayIso,
  type MoneyTax,
  type MoneyTaxOption,
} from '@/src/api';
import { useMark2307, useMoneyTax, useTheme } from '@/src/hooks';
import { CardListSkeleton, ListRow, LoadFailed, ScreenHeader, TextButton } from '@/components';
import { FormCard, FormNotice, FormSection } from '@/components/Form';
import { PickRow } from '@/components/PickRow';
import { Pill } from '@/components/WorkspaceBits';
import { YearStepper } from '@/components/money/YearStepper';
import { dayLabel } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

const FIRST_YEAR = 2000;

// Each title is a tax form's name, so each gets a plain line under it: "OSD"
// and "graduated" meant nothing to most of the people reading (board 338).
const OPTIONS: { key: 'eightPercent' | 'osd' | 'itemized'; title: string; plain: string; note: string }[] = [
  {
    key: 'eightPercent',
    title: '8% of gross',
    plain: 'A flat 8% of what clients paid you.',
    note: 'Only if you have no salary from an employer. Chosen on your first quarterly return, for the whole year. Replaces the 3% percentage tax.',
  },
  {
    key: 'osd',
    title: 'Graduated + OSD',
    plain: 'Graduated: the income-tax brackets. OSD: 40% taken off first, no receipts.',
    note: '40% of gross is deducted for you, and expenses need no receipts. Plus 3% percentage tax.',
  },
  {
    key: 'itemized',
    title: 'Graduated + itemized',
    plain: 'The brackets, after your recorded expenses.',
    note: 'Your recorded expenses are deducted — each needs a receipt. Plus 3% percentage tax.',
  },
];

/** A figure on an estimate; `minus` for what comes off. */
function Line({ label, minor, strong, minus }: { label: string; minor: number; strong?: boolean; minus?: boolean }) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className={`flex-1 text-meta ${strong ? 'text-foreground font-bold' : 'text-muted-foreground'}`}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
        className={`text-meta text-foreground ${strong ? 'font-bold' : 'font-semibold'}`}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {minus ? '−' : ''}
        {formatMoney(minor)}
      </Text>
    </View>
  );
}

function OptionCard({
  title,
  plain,
  note,
  option,
  withheldMinor,
  lowest,
}: {
  title: string;
  plain: string;
  note: string;
  option: MoneyTaxOption;
  withheldMinor: number;
  lowest: boolean;
}) {
  return (
    // FormCard's own shape, drawn here because the lowest one's line is terracotta.
    <View className={`rounded-[20px] border bg-card p-4 ${lowest ? 'border-primary' : 'border-border/40'}`}>
      {/* The mark drops under the name where the two do not fit on a line. */}
      <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <Text className="text-foreground text-body font-bold">{title}</Text>
        {lowest ? (
          <Pill>Lowest on these numbers</Pill>
        ) : null}
      </View>
      <Text className="text-muted-foreground text-meta mt-0.5">{plain}</Text>
      <Text
        className="text-foreground text-title font-bold tracking-tight mt-2"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {formatMoney(option.totalMinor)}
      </Text>
      <View className="gap-1 mt-2">
        <Line label="Income tax" minor={option.incomeTaxMinor} />
        {option.percentageTaxMinor > 0 ? <Line label="Percentage tax (3%)" minor={option.percentageTaxMinor} /> : null}
        {withheldMinor > 0 && option.incomeTaxMinor > 0 ? (
          <Line label="Withheld by clients" minor={Math.min(withheldMinor, option.incomeTaxMinor)} minus />
        ) : null}
        <Line label="Still to pay" minor={option.stillToPayMinor} strong />
        {option.excessCreditMinor > 0 ? (
          <Text className="text-muted-foreground text-meta mt-1">
            {formatMoney(option.excessCreditMinor)} more was withheld than this income tax — a credit to ask your accountant about.
          </Text>
        ) : null}
      </View>
      <Text className="text-muted-foreground text-meta mt-3">{note}</Text>
    </View>
  );
}

/** Gross receipts against the ₱3M line where VAT begins. */
function Meter({ tax }: { tax: MoneyTax }) {
  const share = Math.min(1, tax.grossMinor / tax.threshold.limitMinor);
  const { status } = tax.threshold;
  return (
    <FormCard>
      <View className="p-4">
        <Text className="text-muted-foreground text-meta font-semibold">Gross receipts</Text>
        <Text className="text-muted-foreground text-meta">Everything clients paid you this year, before expenses.</Text>
        <Text
          className="text-foreground text-display font-bold tracking-tight mt-1"
          style={{ fontVariant: ['tabular-nums'] }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
        >
          {formatMoney(tax.grossMinor)}
        </Text>
        <Text className="text-muted-foreground text-meta">of the {formatMoney(tax.threshold.limitMinor)} line</Text>
        <View className="h-2.5 rounded-full bg-muted mt-3 overflow-hidden">
          <View
            className={`h-full rounded-full ${status === 'under' ? 'bg-success' : status === 'near' ? 'bg-warning' : 'bg-destructive'}`}
            style={{ width: `${Math.max(1, Math.round(share * 100))}%` }}
          />
        </View>
        <Text
          className={`text-meta mt-3 ${status === 'under' ? 'text-muted-foreground' : status === 'near' ? 'text-warning font-semibold' : 'text-destructive font-semibold'}`}
        >
          {status === 'under'
            ? 'Under ₱3M, so the 8% rate is open to you.'
            : status === 'near'
              ? 'Close to ₱3M. Above it you would register for VAT, and the 8% rate is no longer an option — talk to your accountant.'
              : 'Over ₱3M. You would register for VAT, so the estimates below do not apply — talk to your accountant.'}
        </Text>
      </View>
    </FormCard>
  );
}

/** One quarter's figures. */
function QuarterRow({ q }: { q: MoneyTax['quarters'][number] }) {
  return (
    <View
      accessible
      accessibilityLabel={`Q${q.quarter}: ${formatMoney(q.grossMinor)} gross, ${formatMoney(q.expenseMinor)} expenses, ${formatMoney(q.withheldMinor)} withheld`}
      className="flex-row items-center gap-2 py-2.5"
    >
      <Text className="w-10 text-foreground text-meta font-bold">Q{q.quarter}</Text>
      {[q.grossMinor, q.expenseMinor, q.withheldMinor].map((v, i) => (
        // It shrinks before it is cut: a figure missing its last digits is a wrong figure.
        <Text
          key={i}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
          className="flex-1 text-right text-foreground text-meta"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {formatMoney(v)}
        </Text>
      ))}
    </View>
  );
}

/** When one return is due. A past one is marked, not faded: it is still there to be read. */
function DeadlineRow({
  deadline: d,
  when,
  first,
}: {
  deadline: MoneyTax['deadlines'][number];
  when: 'past' | 'next' | 'later';
  first: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const Icon = d.form === '1701A' ? LandmarkIcon : CalendarClockIcon;
  const which = `Form ${d.form} · ${d.period}`;
  const who = d.who === 'graduated' ? 'Only on the graduated rates' : 'Everyone';
  const mark = when === 'next' ? 'Next' : when === 'past' ? 'Past' : null;
  const due = dayLabel(d.dueOn);
  return (
    <View
      accessible
      accessibilityLabel={[TAX_FORM_LABELS[d.form], which, who, mark, due].filter(Boolean).join(', ')}
    >
      <ListRow
        first={first}
        lead={<Icon size={20} color={when === 'next' ? palette.primary : palette.secondaryForeground} />}
        title={TAX_FORM_LABELS[d.form]}
        lines={2}
        note={`${which}\n${who}`}
        trailing={
          <View className="items-end">
            {mark ? (
              <Text className={`text-meta font-semibold ${when === 'next' ? 'text-primary' : 'text-muted-foreground'}`}>
                {mark}
              </Text>
            ) : null}
            <Text className={`text-meta ${when === 'next' ? 'text-foreground font-bold' : 'text-muted-foreground'}`}>
              {due}
            </Text>
          </View>
        }
      />
    </View>
  );
}

/**
 * Tax help: what a self-employed creative's returns are made from — gross
 * against the ₱3M line, three estimates side by side, the 2307s to collect,
 * and when each return is due. Estimates for planning, never advice, and the
 * screen says so before anything else.
 */
export default function MoneyTaxScreen() {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const params = useLocalSearchParams<{ year?: string }>();
  const today = todayIso();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(() => {
    const asked = Number(params.year);
    return Number.isInteger(asked) && asked >= FIRST_YEAR && asked <= thisYear ? asked : thisYear;
  });
  const [refreshing, setRefreshing] = useState(false);
  const { tax, isLoading, loadFailed, refetch } = useMoneyTax(year);
  const mark = useMark2307();

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  // Back to the Insights this was opened from, not a second one on top of it.
  // On another year than it was left on, it is told which.
  const toInsights = () => {
    if (params.year === String(year) && router.canGoBack()) router.back();
    else
      router.dismissTo({
        pathname: '/money',
        params: { tab: 'insights', year: String(year), at: String(Date.now()) },
      });
  };

  const toggle2307 = (entryIds: string[], received: boolean) =>
    mark.mutate(
      { entryIds, received },
      {
        onError: (err) => toastError("Couldn't save that", err, () => toggle2307(entryIds, received)),
      },
    );

  const upcoming = tax?.deadlines.filter((d) => d.dueOn >= today) ?? [];
  const next = upcoming[0]?.dueOn;
  const missing = tax?.form2307.filter((g) => !g.received).length ?? 0;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Tax help" subtitle="Estimates for planning — not tax advice" />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
      >
        {/* Said before any number. */}
        <FormNotice
          icon={InfoIcon}
          title="These are estimates from what you've recorded, to plan with."
          body="They are not tax advice — have your accountant check them before you file. Virgo doesn't file returns."
        />

        <YearStepper year={year} first={FIRST_YEAR} last={thisYear} onChange={setYear} />

        {!tax ? (
          isLoading ? (
            <View className="-mx-5">
              <CardListSkeleton count={3} />
            </View>
          ) : loadFailed ? (
            <LoadFailed what="your tax summary" onRetry={() => void refetch()} compact />
          ) : null
        ) : (
          <>
            <Meter tax={tax} />

            <FormSection title={year === thisYear ? `Estimates on ${year} so far` : `Estimates for ${year}`}>
              {tax.estimates ? (
                <>
                  <Text className="text-muted-foreground text-meta">
                    On {formatMoney(tax.grossMinor)} gross and {formatMoney(tax.expenseMinor)} of expenses
                    {year === thisYear ? ' recorded so far. If more comes in, these go up.' : ` in ${year}.`}
                  </Text>
                  <View className="gap-4">
                    {OPTIONS.map((o) => (
                      <OptionCard
                        key={o.key}
                        title={o.title}
                        plain={o.plain}
                        note={o.note}
                        option={tax.estimates![o.key]}
                        withheldMinor={tax.withheldMinor}
                        lowest={tax.estimates!.lowest === o.key}
                      />
                    ))}
                  </View>
                </>
              ) : (
                <Text className="text-muted-foreground text-meta">
                  Above ₱3M none of these apply. Your accountant can work out VAT and income tax with you.
                </Text>
              )}
            </FormSection>

            <FormSection title="By quarter">
              <FormCard>
                <View className="px-4 py-2">
                  <View className="flex-row gap-2 py-2 border-b border-border/40">
                    <View className="w-10" />
                    <Text className="flex-1 text-right text-muted-foreground text-meta font-semibold">Gross</Text>
                    <Text className="flex-1 text-right text-muted-foreground text-meta font-semibold">Expenses</Text>
                    <Text className="flex-1 text-right text-muted-foreground text-meta font-semibold">Withheld</Text>
                  </View>
                  {tax.quarters.map((q) => (
                    <QuarterRow key={q.quarter} q={q} />
                  ))}
                </View>
              </FormCard>
            </FormSection>

            <FormSection title={missing > 0 ? `Forms 2307 · ${missing} to collect` : 'Forms 2307'}>
              <Text className="text-muted-foreground text-meta">
                A company client who keeps tax from your fee owes you a BIR Form 2307 for each quarter. It is how
                you claim that tax. Tick each one when you have it.
              </Text>
              {tax.form2307.length === 0 ? (
                <Text className="text-muted-foreground text-meta">
                  No tax withheld in {year}. When a client keeps part of a fee, enter it as Tax withheld on the income.
                </Text>
              ) : (
                <FormCard>
                  {tax.form2307.map((g, i) => (
                    <PickRow
                      key={`${g.client ?? ''}-${g.quarter}`}
                      many
                      first={i === 0}
                      title={`${g.client ?? 'No client named'} · Q${g.quarter}`}
                      note={`${formatMoney(g.withheldMinor)} withheld on ${formatMoney(g.grossMinor)}${
                        g.entries.length > 1 ? ` · ${g.entries.length} payments` : ''
                      }`}
                      value={g.received ? 'Have it' : 'Missing'}
                      on={g.received}
                      locked={mark.isPending}
                      onPress={() => toggle2307(g.entries.map((e) => e.id), !g.received)}
                    />
                  ))}
                </FormCard>
              )}
            </FormSection>

            <FormSection title="When returns are due">
              <FormCard>
                {tax.deadlines.map((d, i) => (
                  <DeadlineRow
                    key={`${d.form}-${d.period}`}
                    deadline={d}
                    when={d.dueOn < today ? 'past' : d.dueOn === next ? 'next' : 'later'}
                    first={i === 0}
                  />
                ))}
              </FormCard>
              <Text className="text-muted-foreground text-meta">
                A deadline on a weekend moves to the Monday. Holidays can move them too — check the BIR&apos;s
                announcements.
              </Text>
            </FormSection>
          </>
        )}

        <TextButton
          label={`See ${year} in Insights`}
          onPress={toInsights}
          className="self-center"
        />

        <Text className="text-muted-foreground text-meta text-center">
          A summary for you and your accountant, counted on the day each payment moved. Virgo doesn&apos;t file or
          certify returns, and this isn&apos;t a book of accounts.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
