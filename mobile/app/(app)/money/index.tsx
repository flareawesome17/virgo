import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, SectionList, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockAlertIcon,
  DownloadIcon,
  PackagePlusIcon,
  PlusIcon,
  QrCodeIcon,
  WalletIcon,
} from 'lucide-react-native';
import {
  categoryLabel,
  dateOfIso,
  formatMoney,
  isOverdue,
  isoDay,
  monthLabel,
  monthOf,
  monthRange,
  shiftMonth,
  todayIso,
  type MoneyEntry,
  type MoneyKind,
  type MoneyPackage,
  type MoneySuggestion,
} from '@/src/api';
import {
  useDismissMoneySuggestion,
  useMoneyEntries,
  useMoneyExport,
  useMoneyPackages,
  useMoneyPayMethods,
  useMoneySavings,
  useMoneySuggestions,
  useMoneySummary,
  useTheme,
  useUpdateMoneyEntry,
} from '@/src/hooks';
import { PayPickSheet } from '@/components/money/PayPickSheet';
import { BottomSheet } from '@/components/BottomSheet';
import {
  Button,
  CardListSkeleton,
  EmptyState,
  FilterChip,
  IconButton,
  ListRow,
  ScreenHeader,
  SectionHeading,
  SheetHeader,
  Skeleton,
  TextButton,
  useConfirm,
} from '@/components';
import { DateTile } from '@/components/DateTile';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { PageTabs } from '@/components/PageTabs';
import { PickRow } from '@/components/PickRow';
import { InsightsPage } from '@/components/money/InsightsPage';
import { MoneyRow, StillToPay, moneyDay, rowOf, rowOfQueued } from '@/components/money/MoneyRow';
import { PackageRow } from '@/components/money/PackageRow';
import { SetAsideSheet } from '@/components/money/SavingBits';
import { SavingsPage } from '@/components/money/SavingsPage';
import { SuggestionRow } from '@/components/money/SuggestionRow';
import { shortDate } from '@/src/lib/dates';
import { CARD_GAP, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { discardQueuedMoneyEntry, useMoneyOutbox, type QueuedMoneyEntry } from '@/src/lib/money-outbox';
import { isDeveloperText } from '@/src/lib/say-error';
import { setAsidePrompt, useSetAsideOffer } from '@/src/lib/set-aside-prompt';
import { PALETTES } from '@/theme';
import { toast, toastError } from '@/src/lib/toast';

type Tab = 'activity' | 'owed' | 'savings' | 'insights';
const TABS: Tab[] = ['activity', 'owed', 'savings', 'insights'];
type Filter = 'all' | MoneyKind;

type Item =
  | { type: 'entry'; entry: MoneyEntry }
  | { type: 'queued'; queued: QueuedMoneyEntry }
  | { type: 'suggestion'; suggestion: MoneySuggestion };

interface Section {
  key: string;
  title: string;
  /** Beside the title, in grey: "2 entries". */
  note?: string;
  data: Item[];
}

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Whole days from `from` to `to`, both YYYY-MM-DD; negative when `to` is earlier. */
function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** "5 days late", "Due today", "Due in 6 days". */
function dueLine(day: string, today: string): { text: string; late: boolean } {
  const days = daysBetween(today, day);
  if (days < 0) return { text: `${-days} ${days === -1 ? 'day' : 'days'} late`, late: true };
  if (days === 0) return { text: 'Due today', late: false };
  return { text: `Due in ${days} ${days === 1 ? 'day' : 'days'}`, late: false };
}

/** What an unpaid entry is still worth to the person: the fee less what the client withholds. */
const netOf = (entry: MoneyEntry) => entry.amountMinor - (entry.withheldMinor ?? 0);
const nameOf = (entry: MoneyEntry) => entry.counterparty || categoryLabel(entry.kind, entry.category);

/**
 * An amount, or what stands for it until it is known: its shape while it is on
 * its way, a dash once it could not be read. A nought would be a claim about
 * somebody's month.
 */
function Amount({
  minor,
  failed,
  lead,
  ink = 'text-foreground',
  dash = 'text-muted-foreground',
  onDark,
}: {
  minor: number | null;
  failed: boolean;
  /** The one figure a card is about, rather than one of three under it. */
  lead?: boolean;
  ink?: string;
  dash?: string;
  onDark?: boolean;
}) {
  if (minor === null && !failed) {
    return (
      <View
        accessible
        accessibilityLabel="Loading"
        className={`justify-center ${lead ? 'min-h-[34px]' : 'min-h-[21px]'}`}
      >
        <Skeleton onDark={onDark} style={lead ? { width: 150, height: 26 } : { width: 64, height: 15 }} />
      </View>
    );
  }
  return (
    <Text
      accessibilityLabel={minor === null ? 'Not loaded' : undefined}
      className={`${lead ? 'text-display font-bold tracking-tight' : 'text-body font-semibold'} ${minor === null ? dash : ink}`}
      numberOfLines={lead ? undefined : 1}
      adjustsFontSizeToFit={!lead}
      minimumFontScale={0.85}
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {minor === null ? '–' : formatMoney(minor)}
    </Text>
  );
}

/** One of the three figures under the month's lead. */
function Figure({ label, minor, failed, ink }: { label: string; minor: number | null; failed: boolean; ink?: string }) {
  return (
    <View className="flex-1 min-w-0 gap-0.5">
      <Text className="text-muted-foreground text-meta" numberOfLines={1}>
        {label}
      </Text>
      <Amount minor={minor} failed={failed} ink={ink} />
    </View>
  );
}

/** A payment still waiting: its day on a tile, how late or how soon, and the way to say it came. */
function OwedRow({
  entry,
  today,
  first,
  last,
  onPress,
  onPaid,
}: {
  entry: MoneyEntry;
  today: string;
  first: boolean;
  last: boolean;
  onPress: () => void;
  onPaid: () => void;
}) {
  const due = dueLine(entry.occurredOn, today);
  const name = nameOf(entry);
  return (
    <View
      className={`bg-card border-x border-b border-border/40 flex-row items-center gap-3 px-4 ${
        first ? 'rounded-t-[20px] border-t' : ''
      } ${last ? 'rounded-b-[20px]' : ''}`}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${formatMoney(netOf(entry))}, ${due.text}`}
        className="flex-1 min-w-0 flex-row items-center gap-3 py-3 min-h-[68px] active:opacity-60"
      >
        <DateTile small={MONTH_SHORT[Number(entry.occurredOn.slice(5, 7)) - 1]} large={entry.occurredOn.slice(8, 10)} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
            {name}
          </Text>
          <Text
            className={`text-meta mt-0.5 ${due.late ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}
            numberOfLines={1}
          >
            {due.text}
          </Text>
        </View>
      </Pressable>
      <StillToPay
        amount={formatMoney(netOf(entry))}
        name={name}
        hint="Asks which day"
        onPress={onPress}
        onMarkPaid={onPaid}
      />
    </View>
  );
}

/** The day before `day`, both YYYY-MM-DD. */
function dayBefore(day: string): string {
  const date = dateOfIso(day);
  date.setDate(date.getDate() - 1);
  return isoDay(date);
}

/**
 * "When did Ana pay?" (board 303). Paid used to mark a client paid today,
 * even when they paid last week, with no way back. Today is picked, so one
 * tap and Mark still does it; Another day… opens the date picker the forms
 * use. Nothing later than today: a payment that has not happened is not paid.
 */
function PaidWhenSheet({
  entry,
  onClose,
  onConfirm,
}: {
  entry: MoneyEntry | null;
  onClose: () => void;
  onConfirm: (entry: MoneyEntry, day: string) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const today = todayIso();
  const yesterday = dayBefore(today);
  const [choice, setChoice] = useState<'today' | 'yesterday' | 'other'>('today');
  const [other, setOther] = useState<string | null>(null);
  const [androidPicker, setAndroidPicker] = useState(false);
  // Fresh for each payment asked about: reset as it opens on a new one.
  const [askedFor, setAskedFor] = useState<string | null>(null);
  if (entry && entry.id !== askedFor) {
    setAskedFor(entry.id);
    setChoice('today');
    setOther(null);
    setAndroidPicker(false);
  } else if (!entry && askedFor !== null) {
    setAskedFor(null);
  }

  const day = choice === 'today' ? today : choice === 'yesterday' ? yesterday : other;
  const name = entry ? nameOf(entry) : '';
  const income = entry?.kind === 'income';

  const pickOther = () => {
    setChoice('other');
    if (Platform.OS === 'android') setAndroidPicker(true);
    // iOS shows the wheel in the sheet, and the wheel only reports a change
    // once it moves: what it opens on is the answer until then.
    else if (!other) setOther(dayBefore(yesterday));
  };

  const picked = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      setAndroidPicker(false);
      if (event.type === 'set' && selected) setOther(isoDay(selected));
      else if (!other) setChoice('today');
      return;
    }
    if (selected) setOther(isoDay(selected));
  };

  return (
    <BottomSheet visible={entry !== null} onClose={onClose}>
      <SheetHeader title={income ? `When did ${name} pay?` : `When did you pay ${name}?`} />
      <View className="px-5 pb-3 gap-4">
        <View accessibilityRole="radiogroup">
          <PickRow
            bare
            title="Today"
            note={shortDate(today)}
            on={choice === 'today'}
            onPress={() => setChoice('today')}
          />
          <PickRow
            bare
            title="Yesterday"
            note={shortDate(yesterday)}
            on={choice === 'yesterday'}
            onPress={() => setChoice('yesterday')}
          />
          <PickRow
            bare
            title="Another day…"
            note={choice === 'other' && other ? shortDate(other) : undefined}
            on={choice === 'other'}
            onPress={pickOther}
          />
        </View>
        {Platform.OS === 'ios' && choice === 'other' && other ? (
          <DateTimePicker
            value={dateOfIso(other)}
            mode="date"
            display="spinner"
            maximumDate={dateOfIso(today)}
            onChange={picked}
            themeVariant={isDark ? 'dark' : 'light'}
            textColor={palette.foreground}
            accentColor={palette.primary}
          />
        ) : null}
        {androidPicker ? (
          <DateTimePicker
            value={dateOfIso(other ?? yesterday)}
            mode="date"
            display="default"
            maximumDate={dateOfIso(today)}
            onChange={picked}
          />
        ) : null}
        <Button
          size="lg"
          label={day && entry ? `Mark ${formatMoney(netOf(entry))} paid` : 'Choose the day'}
          disabled={!day}
          onPress={() => entry && day && onConfirm(entry, day)}
        />
      </View>
    </BottomSheet>
  );
}

/**
 * Money: one person's own ledger, in four pages.
 *
 * Activity is the month: what was kept, then what moved, by day. Owed is what
 * has not been paid yet, whatever the month, because a client who owes from
 * August still owes in October. Savings is what has been put aside. Insights
 * is the year. They used to be one long screen with a second screen behind an
 * icon; nothing on it said which number mattered.
 */
export default function MoneyScreen() {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const params = useLocalSearchParams<{ tab?: string }>();
  const today = todayIso();
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(params.tab as Tab) ? (params.tab as Tab) : 'activity'));
  const [month, setMonth] = useState(() => monthOf(today));
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const range = monthRange(month);
  const kind = filter === 'all' ? undefined : filter;

  const summary = useMoneySummary(range.from, range.to);
  const list = useMoneyEntries({ from: range.from, to: range.to, kind, limit: 200 });
  const unpaid = useMoneyEntries({ unpaid: true, limit: 100 });
  const queued = useMoneyOutbox();
  const offers = useMoneySuggestions();
  const owed = useMoneyPackages('open');
  const saved = useMoneySavings(month);
  const dismiss = useDismissMoneySuggestion();
  const update = useUpdateMoneyEntry();
  const exporter = useMoneyExport();
  const methods = useMoneyPayMethods();
  const { payMethods } = methods;
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  // Where to go once the picker has fully closed: iOS will not present the
  // full-screen QR over a sheet that is still on its way down.
  const afterPick = useRef<string | null>(null);

  // Show QR: straight to the code with one saved, a choice with more, and
  // the form with none, since there is nothing yet to show. None is only known
  // once the list is here: unread, it sent people with a QR saved to add one.
  const showQr = () => {
    const saved = methods.data;
    if (!saved) {
      toast({
        text: 'Couldn’t load your ways to pay. Check your connection and try again.',
        icon: 'offline',
        action: { label: 'Try again', onPress: () => void methods.refetch() },
      });
    } else if (saved.length === 0) router.push('/money/pay-methods/edit');
    else if (saved.length === 1) router.push(`/money/pay-methods/show?id=${saved[0].id}`);
    else setPicking(true);
  };

  // Soonest due first; the list arrives newest first. One marked paid
  // leaves at once: the update writes its paidOn into this list before the
  // server answers, and the list itself is only refetched after.
  const waiting = useMemo(
    () =>
      unpaid.entries
        .filter((entry) => entry.paidOn === null)
        .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn)),
    [unpaid.entries],
  );
  const owedToMe = useMemo(() => waiting.filter((entry) => entry.kind === 'income'), [waiting]);
  const iOwe = useMemo(() => waiting.filter((entry) => entry.kind === 'expense'), [waiting]);
  const late = useMemo(() => owedToMe.filter((entry) => isOverdue(entry, today)), [owedToMe, today]);
  const owedMinor = owedToMe.reduce((sum, entry) => sum + netOf(entry), 0);
  const lateMinor = late.reduce((sum, entry) => sum + netOf(entry), 0);

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    // Agreed bookings not recorded yet: first, because each is a tap away
    // from being right, and the longest-lived thing on the page otherwise.
    const offered = offers.suggestions.filter((s) => !kind || s.kind === kind);
    if (offered.length > 0) {
      out.push({
        key: 'suggestions',
        title: 'From your bookings',
        data: offered.map((suggestion) => ({ type: 'suggestion' as const, suggestion })),
      });
    }
    const held = queued.filter((q) => !kind || q.input.kind === kind);
    if (held.length > 0) {
      out.push({
        key: 'queued',
        title: 'Saved on this phone',
        data: held.map((q) => ({ type: 'queued' as const, queued: q })),
      });
    }
    // What is not paid yet is on Owed, not under its due day here.
    const byDay = new Map<string, MoneyEntry[]>();
    for (const entry of list.entries) {
      if (entry.paidOn === null) continue;
      const bucket = byDay.get(entry.paidOn);
      if (bucket) bucket.push(entry);
      else byDay.set(entry.paidOn, [entry]);
    }
    for (const [day, entries] of byDay) {
      out.push({
        key: day,
        title: moneyDay(day, today),
        note: `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`,
        data: entries.map((entry) => ({ type: 'entry' as const, entry })),
      });
    }
    return out;
  }, [offers.suggestions, queued, list.entries, kind, today]);

  // Paid asks which day first (board 303).
  const [paying, setPaying] = useState<MoneyEntry | null>(null);
  // Payments undone from the toast: their late answer offers no set-aside.
  const undone = useRef(new Set<string>());

  const markPaid = useCallback(
    (entry: MoneyEntry, day: string) => {
      undone.current.delete(entry.id);
      const name = nameOf(entry);
      update.mutate(
        { id: entry.id, paidOn: day },
        {
          onSuccess: () => {
            // Money that has just arrived is the moment to put some aside.
            if (entry.kind === 'income' && !undone.current.has(entry.id)) {
              setAsidePrompt.offer({ amountMinor: netOf(entry), from: entry.counterparty ?? null });
            }
          },
          onError: (error) => toastError('Couldn’t mark it paid', error, () => markPaid(entry, day)),
        },
      );
      toast({
        text: `${name} marked paid`,
        action: {
          label: 'Undo',
          onPress: () => {
            undone.current.add(entry.id);
            setAsidePrompt.clear();
            update.mutate(
              { id: entry.id, paidOn: null },
              { onError: (error) => toastError('Couldn’t undo that', error) },
            );
          },
        },
      });
    },
    [update],
  );

  const openExport = (url: string) => {
    // Its own words are a phone's, with the whole address in them.
    Linking.openURL(url).catch(() => toastError('Couldn’t open the spreadsheet', null, () => openExport(url)));
  };
  const exportRange = (from: string, to: string) =>
    exporter.mutate(
      { from, to },
      {
        onSuccess: openExport,
        onError: (error) => toastError('Couldn’t export', error, () => exportRange(from, to)),
      },
    );

  const askExport = () => {
    const year = month.slice(0, 4);
    Alert.alert(
      'Export as a spreadsheet',
      'A CSV your accountant or bookkeeper can open in Excel or Google Sheets. It opens in your browser to save.',
      [
        // First, or Android puts it where the button that goes ahead stands.
        { text: 'Cancel', style: 'cancel' },
        { text: monthLabel(month, today), onPress: () => exportRange(range.from, range.to) },
        { text: `All of ${year}`, onPress: () => exportRange(`${year}-01-01`, `${year}-12-31`) },
      ],
    );
  };

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([
      summary.refetch(), list.refetch(), unpaid.refetch(), offers.refetch(), owed.refetch(), saved.refetch(),
    ]);
    setRefreshing(false);
  };
  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />
  );

  // "Set some of it aside?": asked here once a payment has been recorded,
  // when there is a saving to put it in and this screen is the one in front.
  const focused = useIsFocused();
  const offer = useSetAsideOffer();
  const asking = focused && offer !== null && saved.savings.length > 0 ? offer : null;
  useEffect(() => {
    // Nothing to put it in: the question is dropped, not kept for later.
    if (focused && offer !== null && !saved.isLoading && saved.savings.length === 0) setAsidePrompt.clear();
  }, [focused, offer, saved.isLoading, saved.savings.length]);

  const isThisMonth = month === monthOf(today);
  const s = summary.summary;
  const inMinor = s?.incomeMinor ?? 0;
  const outMinor = s?.expenseMinor ?? 0;
  const keptMinor = inMinor - outMinor;
  const moved = inMinor + outMinor;
  const worst = late[0];
  // Failed, with nothing kept from before to show instead.
  const monthFailed = summary.loadFailed && !s;
  const savedFailed = saved.loadFailed && !saved.data;

  const activityHeader = (
    <View>
      {/* The month: what was kept leads, and the rest explains it. */}
      <FormCard>
        <View className="p-4">
          <View className="flex-row items-center gap-2">
            {/* Two lines: "Kept in September 2025" beside both arrows, on a small phone. */}
            <Text
              className="flex-1 text-muted-foreground text-meta font-semibold"
              numberOfLines={2}
              accessibilityRole="header"
            >
              Kept in {monthLabel(month, today)}
            </Text>
            {!isThisMonth ? (
              <TextButton small label="This month" onPress={() => setMonth(monthOf(today))} className="px-1" />
            ) : null}
            <IconButton
              filled
              icon={ChevronLeftIcon}
              label="Previous month"
              onPress={() => setMonth((m) => shiftMonth(m, -1))}
            />
            <IconButton
              filled
              icon={ChevronRightIcon}
              label="Next month"
              disabled={isThisMonth}
              onPress={() => setMonth((m) => shiftMonth(m, 1))}
            />
          </View>
          <View className="mt-1">
            <Amount
              lead
              minor={s ? keptMinor : null}
              failed={monthFailed}
              ink={keptMinor < 0 ? 'text-destructive' : 'text-foreground'}
            />
          </View>
          {/* In against out, as one bar: how much of what came in is still here. */}
          <View
            className="h-2 rounded-full bg-muted overflow-hidden flex-row mt-4"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {moved > 0 ? (
              <>
                <View className="h-full bg-success" style={{ flex: inMinor }} />
                <View className="h-full bg-muted-foreground/40" style={{ flex: outMinor }} />
              </>
            ) : null}
          </View>
          <View className="flex-row gap-3 mt-4">
            <Figure label="In" minor={s ? inMinor : null} failed={monthFailed} ink="text-success" />
            <Figure label="Out" minor={s ? outMinor : null} failed={monthFailed} />
            <Figure label="Set aside" minor={saved.data ? saved.monthMinor : null} failed={savedFailed} />
          </View>
          {s && s.withheldMinor > 0 ? (
            <Text className="text-muted-foreground text-meta mt-4">
              {formatMoney(s.withheldMinor)} of the income was withheld by clients as tax. Keep their 2307s.
            </Text>
          ) : null}
        </View>
      </FormCard>

      {/* The one thing that is late, said once, and the way to the rest. */}
      {worst ? (
        <View className="mt-4">
          <FormCard>
            <ListRow
              first
              lead={<ClockAlertIcon size={20} color={palette.destructive} />}
              title={`${formatMoney(lateMinor)} is ${dueLine(worst.occurredOn, today).text}.`}
              note={late.length === 1 ? nameOf(worst) : `${nameOf(worst)} and ${late.length - 1} more`}
              accessibilityHint="Opens what is owed to you"
              onPress={() => setTab('owed')}
            />
          </FormCard>
        </View>
      ) : null}

      {/* Adding is the point of the page: one filled button, on a line of its
          own, since three with words do not fit across a small phone. Under it
          Show QR, for a quick send: a client in front of you scans the account
          you pick. */}
      <View className="gap-3 mt-4">
        <Button
          icon={PlusIcon}
          label="Add entry"
          onPress={() => router.push(`/money/new?kind=${filter === 'expense' ? 'expense' : 'income'}`)}
        />
        <View className="flex-row gap-3">
          <Button
            tone="quiet"
            icon={QrCodeIcon}
            label="Show QR"
            accessibilityLabel="Show QR: your GCash, Maya or bank code for a client to scan"
            busy={methods.isLoading && 'Loading…'}
            onPress={showQr}
            className="flex-1"
          />
          <Button
            tone="quiet"
            icon={PackagePlusIcon}
            label="New package"
            accessibilityLabel="New package: a total, a deposit and a balance"
            onPress={() => router.push('/money/packages/new')}
            className="flex-1"
          />
        </View>
      </View>

      <View className="flex-row gap-2 mt-5">
        <FilterChip label="All" on={filter === 'all'} onPress={() => setFilter('all')} />
        <FilterChip label="Income" on={filter === 'income'} onPress={() => setFilter('income')} />
        <FilterChip label="Expenses" on={filter === 'expense'} onPress={() => setFilter('expense')} />
      </View>

      {/* In their own place: left out, a booking waiting to be recorded looked
          like none. Not when the entries failed too, which says it for both. */}
      {offers.loadFailed && offers.data === undefined && !(list.loadFailed && list.entries.length === 0) ? (
        <View className="mt-5 gap-2.5">
          <SectionHeading>From your bookings</SectionHeading>
          <FormCard>
            <LoadFailed inline what="your bookings" onRetry={() => void offers.refetch()} />
          </FormCard>
        </View>
      ) : null}
    </View>
  );

  const loading = list.isLoading;
  const failed = list.loadFailed && list.entries.length === 0;
  // What became of the entries, when they are not here. With a booking to
  // record or an entry still on this phone the list is not empty, and a load
  // that failed went unsaid: it stands under those then.
  const listState = loading ? (
    <View className="-mx-5 mt-2">
      <CardListSkeleton count={3} />
    </View>
  ) : failed ? (
    <LoadFailed what="your money entries" onRetry={() => void refresh()} compact />
  ) : null;

  const activity = (
    <SectionList
      sections={sections}
      keyExtractor={(item) =>
        item.type === 'entry'
          ? item.entry.id
          : item.type === 'queued'
            ? `q-${item.queued.input.id}`
            : `s-${item.suggestion.bookingId}`
      }
      stickySectionHeadersEnabled={false}
      ListHeaderComponent={activityHeader}
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: pageBottom }}
      refreshControl={refreshControl}
      renderSectionHeader={({ section }) => (
        <SectionHeading
          className="mt-5 mb-2.5"
          right={section.note ? <Text className="text-muted-foreground text-meta">{section.note}</Text> : undefined}
        >
          {section.title}
        </SectionHeading>
      )}
      renderItem={({ item, index, section }) => {
        const first = index === 0;
        const last = index === section.data.length - 1;
        if (item.type === 'suggestion') {
          const booking = item.suggestion;
          return (
            <SuggestionRow
              suggestion={booking}
              first={first}
              last={last}
              onRecord={() => router.push(`/money/new?booking=${booking.bookingId}`)}
              onDismiss={() => dismiss.mutate(booking.bookingId)}
            />
          );
        }
        if (item.type === 'queued') {
          const q = item.queued;
          // The server's reason, unless it was written for a developer.
          const refused = q.error && isDeveloperText(q.error) ? 'It couldn’t be saved.' : q.error;
          return (
            <MoneyRow
              row={rowOfQueued(q.input)}
              first={first}
              last={last}
              waiting={!q.error}
              refused={refused}
              onPress={
                refused
                  ? () =>
                      confirm.ask({
                        title: 'This entry couldn’t be saved',
                        message: refused,
                        cancelLabel: 'Keep it',
                        confirmLabel: 'Discard',
                        busyLabel: 'Discarding…',
                        onConfirm: () => discardQueuedMoneyEntry(q.input.id),
                      })
                  : undefined
              }
            />
          );
        }
        const entry = item.entry;
        return (
          <MoneyRow
            row={rowOf(entry)}
            first={first}
            last={last}
            onPress={() => router.push(`/money/new?edit=${entry.id}`)}
          />
        );
      }}
      ListEmptyComponent={
        listState ?? (
          <EmptyState
            icon={WalletIcon}
            title={`Nothing in ${monthLabel(month, today)} yet`}
            body="Log a job fee or an expense as it happens — the pamasahe, the meal, the second shooter. It takes a few seconds, and only you can see it."
          />
        )
      }
      ListFooterComponent={
        <>
          {sections.length > 0 ? listState : null}
          <Text className="mt-5 px-2 text-muted-foreground text-meta text-center">
            Totals are what you’ve recorded, counted on the day each was paid. They are for planning — not tax
            advice, and not a BIR book of accounts.
          </Text>
        </>
      }
    />
  );

  // Known is not the same as none: nothing is said about who owes what until
  // the list is here, nor over the line that says it could not be read.
  const owedFailed = unpaid.loadFailed && waiting.length === 0;
  const owedKnown = unpaid.data !== undefined && !owedFailed;
  const packagesFailed = owed.loadFailed && owed.packages.length === 0;
  const nothingOwed =
    owedKnown &&
    owed.data !== undefined &&
    !packagesFailed &&
    owedToMe.length === 0 &&
    iOwe.length === 0 &&
    owed.packages.length === 0;
  const owedPage = (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: pageBottom }}
      refreshControl={refreshControl}
    >
      {/* The one dark card on the screen: the number a freelancer chases. */}
      <View className="rounded-[20px] bg-foreground p-4">
        <Text className="text-background/70 text-meta font-semibold" accessibilityRole="header">
          Owed to you
        </Text>
        <View className="mt-0.5">
          {/* The card is the theme turned round: light in dark mode, where the
              placeholder's own dark fill would be a slab. */}
          <View className={isDark && !owedKnown && !owedFailed ? 'opacity-20' : ''}>
            <Amount
              lead
              minor={owedKnown ? owedMinor : null}
              failed={owedFailed}
              ink="text-background"
              dash="text-background/70"
              onDark={!isDark}
            />
          </View>
        </View>
        {owedKnown ? (
          <Text className="text-background/70 text-meta mt-1.5">
            {owedToMe.length === 0
              ? 'Nobody owes you anything right now.'
              : lateMinor > 0
                ? `${formatMoney(lateMinor)} of it is past its due date`
                : 'None of it is late'}
          </Text>
        ) : null}
      </View>

      {unpaid.isLoading && waiting.length === 0 ? (
        <View className="-mx-5 mt-2">
          <CardListSkeleton count={2} />
        </View>
      ) : owedFailed ? (
        <LoadFailed what="what is owed" onRetry={() => void refresh()} compact />
      ) : null}

      {owedToMe.length > 0 ? (
        <>
          <SectionHeading className="mt-5 mb-2.5">Waiting for payment</SectionHeading>
          {owedToMe.map((entry, at) => (
            <OwedRow
              key={entry.id}
              entry={entry}
              today={today}
              first={at === 0}
              last={at === owedToMe.length - 1}
              onPress={() => router.push(`/money/new?edit=${entry.id}`)}
              onPaid={() => setPaying(entry)}
            />
          ))}
        </>
      ) : null}

      <SectionHeading
        className="mt-5 mb-2.5"
        action={{
          label: 'New',
          accessibilityLabel: 'New package',
          onPress: () => router.push('/money/packages/new'),
        }}
      >
        Packages
      </SectionHeading>
      {owed.packages.length > 0 ? (
        owed.packages.map((pkg: MoneyPackage, at) => (
          <PackageRow
            key={pkg.id}
            pkg={pkg}
            first={at === 0}
            last={at === owed.packages.length - 1}
            onPress={() => router.push(`/money/packages/${pkg.id}`)}
          />
        ))
      ) : owed.isLoading ? (
        <View className="-mx-5 -mt-3">
          <CardListSkeleton count={2} />
        </View>
      ) : (
        <FormCard>
          {packagesFailed ? (
            <LoadFailed what="your packages" onRetry={() => void owed.refetch()} inline />
          ) : (
            <Text className="text-muted-foreground text-meta p-4">
              A package is one job paid in parts: the total, the deposit and the balance. Virgo keeps track of what is
              left and when it is due.
            </Text>
          )}
        </FormCard>
      )}

      {iOwe.length > 0 ? (
        <>
          <SectionHeading className="mt-5 mb-2.5">You still owe</SectionHeading>
          {iOwe.map((entry, at) => (
            <OwedRow
              key={entry.id}
              entry={entry}
              today={today}
              first={at === 0}
              last={at === iOwe.length - 1}
              onPress={() => router.push(`/money/new?edit=${entry.id}`)}
              onPaid={() => setPaying(entry)}
            />
          ))}
        </>
      ) : null}

      {nothingOwed ? (
        <Text className="mt-5 px-2 text-muted-foreground text-meta text-center">
          When you record income that has not been paid yet, it waits here until you mark it paid.
        </Text>
      ) : null}
    </ScrollView>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Money"
        subtitle="Only you can see this"
        right={
          <IconButton
            icon={DownloadIcon}
            label="Export as a spreadsheet"
            busy={exporter.isPending}
            onPress={askExport}
          />
        }
      />
      <PageTabs<Tab>
        tabs={[
          { key: 'activity', label: 'Activity' },
          { key: 'owed', label: 'Owed', badge: owedToMe.length },
          { key: 'savings', label: 'Savings' },
          { key: 'insights', label: 'Insights' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <View className="flex-1">
        {tab === 'activity' ? (
          activity
        ) : tab === 'owed' ? (
          owedPage
        ) : tab === 'savings' ? (
          <SavingsPage month={month} today={today} keptMinor={s ? keptMinor : null} />
        ) : (
          <InsightsPage year={month.slice(0, 4)} month={month} />
        )}
      </View>
      <PaidWhenSheet
        entry={paying}
        onClose={() => setPaying(null)}
        onConfirm={(entry, day) => {
          setPaying(null);
          markPaid(entry, day);
        }}
      />
      <SetAsideSheet offer={asking} savings={saved.savings} onClose={setAsidePrompt.clear} />
      <PayPickSheet
        visible={picking}
        payMethods={payMethods}
        onClose={() => setPicking(false)}
        onClosed={() => {
          const next = afterPick.current;
          afterPick.current = null;
          if (next) router.push(next);
        }}
        onPick={(m) => {
          afterPick.current = `/money/pay-methods/show?id=${m.id}`;
          setPicking(false);
        }}
        onEdit={() => {
          afterPick.current = '/money/pay-methods';
          setPicking(false);
        }}
      />
      {confirm.element}
    </SafeAreaView>
  );
}
