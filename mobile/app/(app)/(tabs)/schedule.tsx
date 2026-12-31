import { View, Text, RefreshControl, Pressable } from 'react-native';
import Animated from 'react-native-reanimated';
import { useAuth, useReminders, useScheduleEventRange, useTheme, useUpdateReminder } from '@/src/hooks';
import { useChromeScroll, useTabTop } from '@/src/providers/ChromeProvider';
import { useState, useMemo, type ReactNode } from 'react';
import { router } from 'expo-router';
import {
  AlarmClockIcon,
  BellIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  AttendeeSummary,
  Button,
  EventInvitationsCard,
  IconButton,
  LoadFailed,
  SectionHeading,
  Skeleton,
  TabScreen,
  TextButton,
  useTabBottomInset,
} from '@/components';
import { DateTile, timeParts } from '@/components/DateTile';
import { FormCard } from '@/components/Form';
import { ReminderRow } from '@/components/ReminderRow';
import type { ScheduleEvent } from '@/src/api';
import {
  DAY_DOT_SIZE,
  DAYS,
  MONTHS,
  dayDots,
  eventColor,
  formatTime,
  getMonthWeeks,
  parseDateKey,
  todayKey, isEventUpcoming, eventTypeLabel, dateToKey } from '@/src/lib/calendar';
import { dayLabel } from '@/src/lib/dates';
import { PALETTES } from '@/theme';
import { toastError } from '@/src/lib/toast';
import { useMinuteClock } from '@/src/lib/minute-clock';

cssInterop(BellIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** What an event is, where, and whose: the line under its title, and read out with it. */
function aboutEvent(event: ScheduleEvent): string {
  return [eventTypeLabel(event), event.location?.trim(), event.is_owner === false ? 'Guest' : null]
    .filter(Boolean)
    .join(' · ');
}

// Date helpers and the event colour table live in src/lib/calendar.ts — both
// were duplicated across these screens. The date copies mishandled month/year
// rollover; the colour table had drifted into five copies.

/** An event in a card: its hour or its day, what it is, and what it is about. */
function EventRow({
  event,
  first,
  tile,
  under,
  end,
  accessibilityLabel,
}: {
  event: ScheduleEvent;
  first: boolean;
  tile: ReactNode;
  under?: ReactNode;
  end?: ReactNode;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={() => router.push(`/schedule/${event.id}`)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className={`min-h-[60px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${first ? '' : 'border-t border-border/40'}`}
    >
      {tile}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
          {event.title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <View className="w-2 h-2 rounded-full" style={{ backgroundColor: eventColor(event.event_type) }} />
          <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
            {aboutEvent(event)}
          </Text>
        </View>
        {under}
      </View>
      {end}
    </Pressable>
  );
}

/** Rows on their way, in the shape they will have. */
function LoadingRows({ count = 1 }: { count?: number }) {
  return (
    <FormCard>
      <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar">
        {Array.from({ length: count }, (_, i) => (
          <View key={i} className={`min-h-[60px] flex-row items-center gap-3 px-4 ${i > 0 ? 'border-t border-border/40' : ''}`}>
            <Skeleton className="rounded-xl" style={{ width: 52, height: 44 }} />
            <View className="flex-1 gap-2">
              <Skeleton style={{ width: '58%', height: 14 }} />
              <Skeleton style={{ width: '36%', height: 11 }} />
            </View>
          </View>
        ))}
      </View>
    </FormCard>
  );
}

/** One part of the page that did not arrive. The rest of it stays. */
function FailedRow({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <FormCard>
      <LoadFailed what={what} onRetry={onRetry} inline />
    </FormCard>
  );
}

/**
 * Nothing in a part of the page: one row, not a block, because an empty day
 * is the usual day. All of it is the button, when there is something to add.
 */
function NothingRow({
  icon: Icon,
  words,
  add,
}: {
  icon: LucideIcon;
  words: string;
  add?: { label: string; accessibilityLabel: string; onPress: () => void };
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <FormCard>
      <Pressable
        onPress={add?.onPress}
        disabled={!add}
        accessibilityRole={add ? 'button' : 'text'}
        accessibilityLabel={add ? `${words}. ${add.accessibilityLabel}` : words}
        className="min-h-[60px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60"
      >
        <Icon size={20} color={palette.secondaryForeground} />
        <Text className="flex-1 text-muted-foreground text-body">{words}</Text>
        {add ? <Text className="text-primary text-body font-semibold">{add.label}</Text> : null}
      </Pressable>
    </FormCard>
  );
}

export default function ScheduleScreen() {
  const onScroll = useChromeScroll();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const bottomInset = useTabBottomInset();
  const { user } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);

  /*
   * The clock this screen reads. It was taken once, when the tab first drew,
   * so a reminder whose time came while the tab sat open never moved to
   * Overdue, and today's ring stayed on yesterday past midnight (board 305).
   * Now the screen draws again when the minute turns over or the app comes
   * back to the front.
   */
  useMinuteClock();
  const today = new Date();
  const todayStr = todayKey();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayKey);

  /*
   * The month on screen, and the weeks ahead — not the account's 100 oldest.
   *
   * Both came from one list of the 100 earliest events, so an account with a
   * past behind it saw no events this month or later at all, and Upcoming
   * sat empty. The grid asks for exactly the days it draws; Upcoming for the
   * next 60 days.
   */
  const monthWeeks = getMonthWeeks(viewYear, viewMonth);
  const gridFrom = monthWeeks[0]?.[0]?.key;
  const gridTo = monthWeeks[monthWeeks.length - 1]?.[6]?.key;
  const month = useScheduleEventRange(gridFrom, gridTo);
  const { events, data: monthData } = month;
  // The chosen day stays while you look through other months, and then the
  // grid no longer holds it: it said "Nothing on this day" over a full one.
  const dayInGrid = !!gridFrom && !!gridTo && selectedDate >= gridFrom && selectedDate <= gridTo;
  const dayAlone = useScheduleEventRange(
    dayInGrid ? undefined : selectedDate,
    dayInGrid ? undefined : selectedDate,
  );
  const chosen = dayInGrid ? month : dayAlone;
  // From today, whichever day that now is.
  const soonWindow = useMemo(() => {
    const end = parseDateKey(todayStr);
    end.setDate(end.getDate() + 60);
    return { from: todayStr, to: dateToKey(end) };
  }, [todayStr]);
  const { events: soonEvents, data: soonData, refetch: refetchSoon, loadFailed: soonFailed } = useScheduleEventRange(
    soonWindow.from,
    soonWindow.to,
  );

  // Not done, oldest first: the overdue as well as what is coming. Counted
  // from today only, one whose time had passed unticked dropped off Schedule
  // for good. The same query as Reminders › See all, so it is one fetch.
  const { reminders, data: remindersData, refetch: refetchReminders, loadFailed: remindersFailed } = useReminders(
    { is_completed: false, orderBy: 'reminder_time', direction: 'asc', limit: 100 },
    { enabled: !!user?.id },
  );

  // The tick had no handler, so reminders couldn’t be completed from here.
  const updateReminder = useUpdateReminder();
  const toggleReminder = (id: string, is_completed: boolean) =>
    updateReminder.mutate(
      { id, is_completed },
      {
        onError: (error) =>
          toastError('Couldn’t update it', error, () => toggleReminder(id, is_completed)),
      },
    );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      month.refetch(),
      ...(dayInGrid ? [] : [dayAlone.refetch()]),
      refetchSoon(),
      refetchReminders(),
    ]);
    setRefreshing(false);
  };

  const eventsByDate = useMemo(() => {
    const m: Record<string, typeof events> = {};
    for (const ev of events) {
      if (!m[ev.event_date]) m[ev.event_date] = [];
      m[ev.event_date].push(ev);
    }
    return m;
  }, [events]);

  const selectedEvents = dayInGrid ? (eventsByDate[selectedDate] ?? []) : dayAlone.events;
  // Compared against the moment, not the date: a 9am event was still listed as
  // upcoming that same evening.
  const upcomingEvents = soonEvents
    .filter((e) => isEventUpcoming(e.event_date, e.event_time) && e.event_date !== selectedDate)
    .slice(0, 3);
  const now = Date.now();
  const overdueReminders = reminders.filter((r) => !r.is_completed && Date.parse(r.reminder_time) < now);
  const activeReminders = reminders.filter((r) => !r.is_completed && Date.parse(r.reminder_time) >= now);

  const goPrevMonth = () => {
    if (viewMonth === 0) { setViewYear(viewYear - 1); setViewMonth(11); }
    else setViewMonth(viewMonth - 1);
  };
  // Offered once you have moved off today — another month, or another day.
  const awayFromToday =
    viewMonth !== today.getMonth() || viewYear !== today.getFullYear() || selectedDate !== todayKey();
  const goToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setSelectedDate(todayKey());
  };
  const goNextMonth = () => {
    if (viewMonth === 11) { setViewYear(viewYear + 1); setViewMonth(0); }
    else setViewMonth(viewMonth + 1);
  };

  return (
    <TabScreen title="Schedule" create="event">
      <Animated.ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}
        ref={topRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />}>

        {/* The month, on the page itself. It sat in a tinted panel with white
            discs for arrows, which made the calendar the heaviest thing on a
            screen whose point is the day under it. */}
        <View className="px-5 pt-2">
          {/* The month, a way home when you have wandered off it, and the
              arrows together on the right where the thumb is. */}
          <SectionHeading
            right={
              <View className="flex-row items-center">
                {awayFromToday && (
                  <Button size="sm" tone="quiet" label="Today" accessibilityLabel="Go to today" onPress={goToday} />
                )}
                <IconButton icon={ChevronLeftIcon} label="Previous month" onPress={goPrevMonth} />
                <IconButton icon={ChevronRightIcon} label="Next month" onPress={goNextMonth} className="-mr-3" />
              </View>
            }
          >
            {`${MONTHS[viewMonth]} ${viewYear}`}
          </SectionHeading>
          {/* Day labels — flex-1 so the columns line up exactly with the grid */}
          <View className="flex-row mt-1 mb-1">
            {DAYS.map((d, i) => (
              <View key={`${d}-${i}`} style={{ flex: 1 }} className="items-center py-1">
                <Text className="text-muted-foreground text-meta font-semibold">{d.slice(0, 1)}</Text>
              </View>
            ))}
          </View>
          {/* Day cells — one View per week. A single wrapping container with
              percentage widths dropped the 7th cell onto the next row. */}
          {monthWeeks.map((week, w) => (
            <View key={w} className="flex-row">
            {week.map((cell) => {
              const dayEvents = eventsByDate[cell.key] ?? [];
              const isSel = cell.key === selectedDate;
              const dots = dayEvents.length > 0 ? dayDots(dayEvents) : null;
              return (
                <Pressable
                  key={cell.key}
                  // Outside days are selectable and page the view to their
                  // month — standard calendar behaviour.
                  onPress={() => {
                    setSelectedDate(cell.key);
                    if (cell.month !== viewMonth || cell.year !== viewYear) {
                      setViewMonth(cell.month);
                      setViewYear(cell.year);
                    }
                  }}
                  accessibilityRole="button"
                  // No count until the month is here: "0 events" would be a guess.
                  accessibilityLabel={
                    monthData
                      ? `${dayLabel(cell.key)}, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}`
                      : dayLabel(cell.key)
                  }
                  accessibilityState={{ selected: isSel }}
                  style={{ flex: 1 }}
                  className="items-center min-h-[46px] pt-0.5 active:opacity-60"
                >
                  {/* Today is the one filled day. A day you picked gets a
                      ring, so the two can never be mistaken for each other. */}
                  <View
                    className={`w-9 h-9 rounded-full items-center justify-center ${
                      cell.isToday ? 'bg-action' : isSel ? 'border-2 border-foreground' : ''
                    }`}
                  >
                    <Text
                      maxFontSizeMultiplier={1.3}
                      className={`text-body ${
                        cell.isToday
                          ? 'text-action-foreground font-bold'
                          : cell.isOutside
                            ? 'text-muted-foreground'
                            : isSel
                              ? 'text-foreground font-bold'
                              : 'text-foreground font-semibold'
                      }`}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {cell.day}
                    </Text>
                  </View>
                  {dots && (
                    <View className="flex-row items-center gap-[3px] mt-0.5" style={{ opacity: cell.isOutside ? 0.35 : 1 }}>
                      {dots.colors.map((color, i) => (
                        <View
                          key={i}
                          style={{
                            width: DAY_DOT_SIZE,
                            height: DAY_DOT_SIZE,
                            borderRadius: DAY_DOT_SIZE / 2,
                            backgroundColor: color,
                          }}
                        />
                      ))}
                      {dots.overflow > 0 && (
                        <Text className="text-muted-foreground text-eyebrow font-bold">+{dots.overflow}</Text>
                      )}
                    </View>
                  )}
                </Pressable>
              );
            })}
            </View>
          ))}
        </View>

        {/* Invitations — renders nothing when there are none, so the usual
            day is unchanged. Above the agenda because it needs a decision. */}
        <EventInvitationsCard />

        {/* The chosen day. Its rows lead with the hour, because the day is
            already in the title.

            Each part below says for itself that it is loading or did not
            load. "Nothing on this day" is a claim, and it was made from
            requests that had not come back, or never would. */}
        <View className="px-5 mt-5 gap-2.5">
          <SectionHeading
            action={{ label: 'Agenda', onPress: () => router.push(`/schedule/agenda?date=${selectedDate}`) }}
          >
            {dayLabel(selectedDate)}
          </SectionHeading>
          {chosen.data === undefined ? (
            chosen.loadFailed ? (
              <FailedRow what="this day" onRetry={() => void chosen.refetch()} />
            ) : (
              <LoadingRows />
            )
          ) : selectedEvents.length === 0 ? (
            <NothingRow
              icon={CalendarDaysIcon}
              words="Nothing on this day"
              add={{
                label: 'Add event',
                accessibilityLabel: 'Add an event',
                onPress: () => router.push(`/schedule/create?date=${selectedDate}`),
              }}
            />
          ) : (
            <FormCard>
              {selectedEvents.map((ev, i) => {
                const reminded = reminders.some((r) => r.schedule_event_id === ev.id);
                const time = ev.event_time ? timeParts(ev.event_time) : null;
                return (
                  <EventRow
                    key={ev.id}
                    event={ev}
                    first={i === 0}
                    accessibilityLabel={[
                      ev.title,
                      ev.event_time ? formatTime(ev.event_time) : 'All day',
                      aboutEvent(ev),
                      reminded ? 'Reminder set' : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    tile={<DateTile small={time ? time.half : 'DAY'} large={time ? time.clock : 'All'} largeFirst wide />}
                    // Renders nothing unless somebody was invited.
                    under={ev.is_owner !== false ? <AttendeeSummary eventId={ev.id} /> : null}
                    end={reminded ? <BellIcon size={16} className="text-secondary-foreground" /> : null}
                  />
                );
              })}
            </FormCard>
          )}
        </View>

        {/* What follows, in Home's rows, led by the date. The chosen
            day is left out: it is the list above, and it showed in both. */}
        <View className="px-5 mt-5 gap-2.5">
          {/* No Calendar link: the month above is the calendar, and a second
              one with its own rules was one too many (board 336). */}
          <SectionHeading>Coming up</SectionHeading>
          {soonData === undefined ? (
            soonFailed ? (
              <FailedRow what="what is coming up" onRetry={() => void refetchSoon()} />
            ) : (
              <LoadingRows count={3} />
            )
          ) : upcomingEvents.length === 0 ? (
            <NothingRow icon={CalendarDaysIcon} words="Nothing else in the next 60 days" />
          ) : (
            <FormCard>
              {upcomingEvents.map((ev, i) => {
                const d = parseDateKey(ev.event_date.slice(0, 10));
                return (
                  <EventRow
                    key={ev.id}
                    event={ev}
                    first={i === 0}
                    accessibilityLabel={[
                      ev.title,
                      dayLabel(ev.event_date.slice(0, 10)),
                      ev.event_time ? formatTime(ev.event_time) : 'All day',
                      aboutEvent(ev),
                    ].join(', ')}
                    tile={
                      <DateTile
                        small={d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()}
                        large={d.getDate()}
                        wide
                      />
                    }
                    end={
                      ev.event_time ? (
                        <Text className="text-secondary-foreground text-meta font-semibold">{formatTime(ev.event_time)}</Text>
                      ) : null
                    }
                  />
                );
              })}
            </FormCard>
          )}
        </View>

        {/* Reminders. Their own, not only from inside an event: a reminder
            to back up a card or send an invoice belongs to no event. */}
        <View className="px-5 mt-5 gap-2.5">
          <SectionHeading
            right={
              // Pulled in, so the heading's line is no taller than the others.
              <View className="flex-row items-center gap-2 -my-3">
                {/* Only four show here; the rest were unreachable. */}
                {(activeReminders.length > 4 || overdueReminders.length > 0) && (
                  <TextButton
                    small
                    label="See all"
                    accessibilityLabel="See all reminders"
                    onPress={() => router.push('/schedule/reminders')}
                  />
                )}
                <IconButton
                  icon={PlusIcon}
                  label="New reminder"
                  onPress={() => router.push('/schedule/reminders/create')}
                  className="-mr-3"
                />
              </View>
            }
          >
            Reminders
          </SectionHeading>
          {overdueReminders.length > 0 && (
            <Pressable
              onPress={() => router.push('/schedule/reminders')}
              accessibilityRole="button"
              className="flex-row items-center gap-3 rounded-[14px] bg-destructive/10 px-4 py-2.5 min-h-[44px] active:opacity-60"
            >
              <BellIcon size={20} className="text-destructive" />
              <Text className="text-destructive text-body font-semibold flex-1">
                {overdueReminders.length} overdue — tick {overdueReminders.length === 1 ? 'it' : 'them'} off or move {overdueReminders.length === 1 ? 'it' : 'them'}
              </Text>
            </Pressable>
          )}
          {remindersData === undefined ? (
            remindersFailed ? (
              <FailedRow what="your reminders" onRetry={() => void refetchReminders()} />
            ) : (
              <LoadingRows count={2} />
            )
          ) : activeReminders.length === 0 ? (
            <NothingRow
              icon={AlarmClockIcon}
              // Under the overdue strip, "No reminders set" contradicted it.
              words={overdueReminders.length > 0 ? 'Nothing else coming up' : 'No reminders set'}
              add={{
                label: 'Add reminder',
                accessibilityLabel: 'Add a reminder',
                onPress: () => router.push('/schedule/reminders/create'),
              }}
            />
          ) : (
            <FormCard>
              {activeReminders.slice(0, 4).map((rem, i) => (
                <ReminderRow
                  key={rem.id}
                  reminder={rem}
                  first={i === 0}
                  onToggle={() => toggleReminder(rem.id, !rem.is_completed)}
                />
              ))}
            </FormCard>
          )}
        </View>
      </Animated.ScrollView>
    </TabScreen>
  );
}
