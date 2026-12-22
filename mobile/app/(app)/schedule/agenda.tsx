import { View, Text, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth, useReminders, useScheduleEventRange, useTheme } from '@/src/hooks';
import { useLocalSearchParams, router } from 'expo-router';
import { PlusIcon, BellIcon, AlarmClockIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  dateToKey,
  eventColor,
  eventTypeLabel,
  isSameDayKey,
  labelForDateKey,
  parseDateKey,
} from '@/src/lib/calendar';
import { HeaderIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';
import { LoadFailed } from '@/components/LoadFailed';
import { plural } from '@/src/lib/workspaces';

cssInterop(BellIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(AlarmClockIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

function formatTime(timeStr: string | null): string {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':');
  const hour = parseInt(h), ampm = hour >= 12 ? 'PM' : 'AM', h12 = hour % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}
/*
 * The day's own label and "today", from the date key as a LOCAL date. These
 * parsed `YYYY-MM-DD` with new Date(), which is UTC midnight — the day before
 * anywhere west of UTC.
 */
const dateLabel = (key: string) => {
  const label = labelForDateKey(key);
  return label === 'Today' || label === 'Tomorrow'
    ? label
    : parseDateKey(key).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
};

/** Where the timeline starts when nothing is earlier. */
const DAY_STARTS = 6;

export default function AgendaScreen() {
  const { date } = useLocalSearchParams<{ date: string }>();
  const { user } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  // A single-day agenda is the range endpoint with from == to; it already
  // orders by event_date then event_time, which is what this screen wants.
  const eventsQuery = useScheduleEventRange(date, date);
  const { events } = eventsQuery;

  // This day's reminders, from its local midnight. It read the 100 oldest
  // reminders and grouped them by UTC date, so in the Philippines anything
  // before 8 AM landed on the day before, and a busy account saw none at all.
  const remindersQuery = useReminders(
    {
      due_from: date ? parseDateKey(date).toISOString() : undefined,
      orderBy: 'reminder_time',
      direction: 'asc',
      limit: 100,
    },
    { enabled: !!user?.id && !!date },
  );
  const { reminders } = remindersQuery;
  // "0 events · 0 reminders" while loading, and the same after a failure: an
  // empty day said with confidence (board 336).
  const loading = eventsQuery.isLoading || remindersQuery.isLoading;
  const failed = (eventsQuery.loadFailed && !eventsQuery.data) || (remindersQuery.loadFailed && !remindersQuery.data);
  const retry = () => {
    void eventsQuery.refetch();
    void remindersQuery.refetch();
  };
  const dayReminders = reminders.filter((r) => dateToKey(new Date(r.reminder_time)) === date);

  // Untimed events are all-day, and get a row of their own. They went into an
  // hour -1 that was never drawn, and so did anything before 6 AM — a 5 AM
  // call time vanished while the header still counted it.
  const allDay = events.filter((ev) => !ev.event_time);
  const eventsByHour: Record<number, typeof events> = {};
  for (const ev of events) {
    if (!ev.event_time) continue;
    const hour = parseInt(ev.event_time.split(':')[0], 10);
    if (!eventsByHour[hour]) eventsByHour[hour] = [];
    eventsByHour[hour].push(ev);
  }
  const earliest = Math.min(DAY_STARTS, ...Object.keys(eventsByHour).map(Number));
  const HOURS = Array.from({ length: 24 - earliest }, (_, i) => i + earliest);

  const renderEvent = (ev: (typeof events)[number]) => {
    const color = eventColor(ev.event_type);
    return (
      <Pressable key={ev.id} onPress={() => router.push(`/schedule/${ev.id}`)}
        accessibilityRole="button"
        className="bg-card rounded-2xl p-3 flex-row items-center gap-3 active:scale-[0.97]"
        style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
        <View style={{ width: 3, height: 34, borderRadius: 2, backgroundColor: color }} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-bold" numberOfLines={1}>{ev.title}</Text>
          {ev.description ? <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>{ev.description}</Text> : null}
        </View>
        <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: `${color}14` }}>
          <Text numberOfLines={1} className="text-meta font-semibold" style={{ color }}>{eventTypeLabel(ev)}</Text>
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 120 }}>
        <ScreenHeader
          title={date ? dateLabel(date) : 'Agenda'}
          subtitle={
            loading
              ? 'Loading…'
              : failed
                ? undefined
                : events.length + dayReminders.length === 0
                  ? 'Nothing planned'
                  : [events.length ? plural(events.length, 'event', 'events') : null, dayReminders.length ? plural(dayReminders.length, 'reminder', 'reminders') : null].filter(Boolean).join(' · ')
          }
          right={
            // Without a date (a bare deep link) this sent "date=undefined", an
            // Invalid Date in the new event's pickers.
            <HeaderIconButton
              icon={PlusIcon}
              label="New event"
              onPress={() => router.push(date ? `/schedule/create?date=${date}` : '/schedule/create')}
            />
          }
        />

        {failed ? (
          <View className="mt-16">
            <LoadFailed what="this day" onRetry={retry} compact />
          </View>
        ) : loading ? (
          <View className="px-5 mt-5 gap-3" accessibilityLabel="Loading">
            {[0, 1, 2, 3].map((i) => (
              <View key={i} className="flex-row gap-3">
                <View className="w-[52px] h-4 rounded bg-muted" />
                <View className="flex-1 h-14 rounded-2xl bg-muted" style={{ opacity: 1 - i * 0.2 }} />
              </View>
            ))}
          </View>
        ) : (
        <>
        {/* All day */}
        {allDay.length > 0 && (
          <View className="px-5 mt-5 flex-row gap-3">
            <View className="w-[52px] items-end pt-1">
              <Text className="text-meta font-bold text-muted-foreground">All day</Text>
            </View>
            <View className="flex-1 ml-3 gap-2">{allDay.map(renderEvent)}</View>
          </View>
        )}

        {/* Timeline */}
        <View className="px-5 mt-5">
          {HOURS.map((hour) => {
            const hourEvents = eventsByHour[hour] || [];
            const ampm = hour >= 12 ? 'PM' : 'AM';
            const h12 = hour % 12 || 12;
            const label = `${h12}:00 ${ampm}`;
            const now = new Date();
            const isNow = date && isSameDayKey(date, now) && now.getHours() === hour;

            return (
              <View key={hour} className="flex-row gap-3 min-h-[48px]">
                {/* Time label */}
                <View className="w-[52px] items-end pt-1">
                  <Text className={`text-meta font-bold ${isNow ? 'text-primary' : 'text-muted-foreground'}`}>{label}</Text>
                  {isNow && <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: palette.primary, marginTop: 2 }} />}
                </View>
                {/* Events column */}
                <View className="flex-1 pb-3" style={hour < 23 ? { borderLeftWidth: 1, borderLeftColor: palette.muted } : undefined}>
                  {hourEvents.length > 0 ? (
                    <View className="ml-3 gap-2">{hourEvents.map(renderEvent)}</View>
                  ) : (
                    <View className="ml-3 h-6" />
                  )}
                </View>
              </View>
            );
          })}
        </View>

        {/* Reminders for this day */}
        {dayReminders.length > 0 && (
          <View className="px-5 mt-6">
            <Text className="text-foreground text-control font-bold tracking-tight mb-3">Reminders</Text>
            <View className="bg-card rounded-2xl overflow-hidden" style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
              {dayReminders.map((rem, i) => (
                <Pressable key={rem.id} onPress={() => router.push(`/schedule/reminders/${rem.id}`)}
                  accessibilityRole="button"
                  className="flex-row items-center gap-3 px-4 py-3 active:opacity-60"
                  style={i < dayReminders.length - 1 ? { borderBottomWidth: 1, borderBottomColor: palette.muted } : undefined}>
                  <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: rem.is_alarm_enabled ? palette.primary + '18' : palette.mutedForeground + '20', alignItems: 'center', justifyContent: 'center' }}>
                    {rem.is_alarm_enabled ? <AlarmClockIcon size={15} className="text-primary" /> : <BellIcon size={15} className="text-muted-foreground" />}
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className="text-foreground text-body font-semibold" numberOfLines={1}>{rem.title}</Text>
                    {/* In words, with the time: an 8pt PUSH badge said less than
                        nothing (board 336). */}
                    <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>
                      {[
                        formatTime(new Date(rem.reminder_time).toTimeString().slice(0, 5)),
                        rem.is_alarm_enabled ? 'Alarm' : null,
                        rem.has_push_notification ? 'Notification' : null,
                      ].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
