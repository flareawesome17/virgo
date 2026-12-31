import { View, Text, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth, useReminders, useScheduleEventRange } from '@/src/hooks';
import { useLocalSearchParams, router } from 'expo-router';
import { BellIcon, BellOffIcon, PlusIcon } from 'lucide-react-native';
import {
  dateToKey,
  eventColor,
  eventTypeLabel,
  formatTime,
  isSameDayKey,
  parseDateKey,
} from '@/src/lib/calendar';
import { IconButton } from '@/components/Button';
import { FormCard, FormSection } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { Skeleton } from '@/components/Skeleton';
import { clockTime, dayLabel } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { plural } from '@/src/lib/workspaces';

/** Where Back goes when this was opened from outside the app. */
const SCHEDULE = '/(app)/(tabs)/schedule';

/** Where the timeline starts when nothing is earlier. */
const DAY_STARTS = 6;

/** The column the hours stand in: "12 PM" and "All day" on one line, at a large text size too. */
const HOUR_COLUMN = 'w-[56px] items-end pt-1';

function HourLabel({ children, now }: { children: string; now?: boolean }) {
  return (
    <Text
      numberOfLines={1}
      maxFontSizeMultiplier={1.3}
      className={`text-meta font-semibold ${now ? 'text-primary' : 'text-muted-foreground'}`}
    >
      {children}
    </Text>
  );
}

export default function AgendaScreen() {
  const { date } = useLocalSearchParams<{ date: string }>();
  const { user } = useAuth();
  const pageBottom = usePageBottom();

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

  /** One hour's events in a card, a row each, drawn as Schedule draws them. */
  const renderEvents = (list: typeof events) => (
    <FormCard>
      {list.map((ev, i) => {
        const about = [eventTypeLabel(ev), ev.description?.trim()].filter(Boolean).join(' · ');
        // The hour is written beside the card; half past needs saying here.
        const past = ev.event_time && !/^\d+:00/.test(ev.event_time) ? formatTime(ev.event_time) : null;
        return (
          <Pressable
            key={ev.id}
            onPress={() => router.push(`/schedule/${ev.id}`)}
            accessibilityRole="button"
            accessibilityLabel={[ev.title, ev.event_time ? formatTime(ev.event_time) : 'All day', about].join(', ')}
            className={`min-h-[60px] flex-row items-center px-4 py-2.5 active:opacity-60 ${i > 0 ? 'border-t border-border/40' : ''}`}
          >
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>{ev.title}</Text>
              <View className="flex-row items-center gap-1.5">
                <View className="w-2 h-2 rounded-full" style={{ backgroundColor: eventColor(ev.event_type) }} />
                <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
                  {[past, about].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </FormCard>
  );

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title={date ? dayLabel(date) : 'Agenda'}
        subtitle={
          loading
            ? 'Loading…'
            : failed
              ? undefined
              : events.length + dayReminders.length === 0
                ? 'Nothing planned'
                : [events.length ? plural(events.length, 'event', 'events') : null, dayReminders.length ? plural(dayReminders.length, 'reminder', 'reminders') : null].filter(Boolean).join(' · ')
        }
        onBack={() => goBackOr(SCHEDULE)}
        right={
          // Without a date (a bare deep link) this sent "date=undefined", an
          // Invalid Date in the new event's pickers.
          <IconButton
            icon={PlusIcon}
            label="New event"
            onPress={() => router.push(date ? `/schedule/create?date=${date}` : '/schedule/create')}
          />
        }
      />

      {failed ? (
        <LoadFailed what="this day" onRetry={retry} />
      ) : (
        <ScrollView
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: PAGE_MARGIN,
            paddingTop: 8,
            paddingBottom: pageBottom,
            gap: SECTION_GAP,
          }}
        >
          {loading ? (
            <View className="gap-3" accessible accessibilityLabel="Loading" accessibilityRole="progressbar">
              {[0, 1, 2, 3].map((i) => (
                <View key={i} className="flex-row gap-3" style={{ opacity: 1 - i * 0.2 }}>
                  <Skeleton style={{ width: 56, height: 16 }} />
                  <View className="flex-1">
                    <Skeleton className="rounded-[20px]" style={{ height: 60 }} />
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <>
              {/* All day */}
              {allDay.length > 0 && (
                <View className="flex-row gap-3">
                  <View className={HOUR_COLUMN}>
                    <HourLabel>All day</HourLabel>
                  </View>
                  <View className="flex-1 ml-3">{renderEvents(allDay)}</View>
                </View>
              )}

              {/* Timeline */}
              <View>
                {HOURS.map((hour) => {
                  const hourEvents = eventsByHour[hour] || [];
                  const now = new Date();
                  const isNow = !!date && isSameDayKey(date, now) && now.getHours() === hour;

                  return (
                    <View key={hour} className="flex-row gap-3 min-h-[48px]">
                      <View className={HOUR_COLUMN}>
                        <HourLabel now={isNow}>{`${hour % 12 || 12} ${hour >= 12 ? 'PM' : 'AM'}`}</HourLabel>
                        {isNow && <View className="w-1.5 h-1.5 rounded-full bg-primary mt-0.5" />}
                      </View>
                      {/* Events column */}
                      <View className={`flex-1 pl-3 pb-3 ${hour < 23 ? 'border-l border-border/40' : ''}`}>
                        {hourEvents.length > 0 ? renderEvents(hourEvents) : null}
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* Reminders for this day */}
              {dayReminders.length > 0 && (
                <FormSection title="Reminders">
                  <FormCard>
                    {dayReminders.map((rem, i) => {
                      const state = rem.is_completed ? 'Done' : Date.parse(rem.reminder_time) < Date.now() ? 'Overdue' : null;
                      // In words, with the time: an 8pt PUSH badge said less
                      // than nothing (board 336).
                      const about = [
                        clockTime(rem.reminder_time),
                        rem.is_alarm_enabled ? 'Alarm' : null,
                        rem.has_push_notification ? 'Notification' : null,
                      ].filter(Boolean).join(' · ');
                      return (
                        <ListRow
                          key={rem.id}
                          first={i === 0}
                          icon={rem.is_alarm_enabled ? BellIcon : BellOffIcon}
                          title={rem.title}
                          note={about}
                          arrow={false}
                          trailing={
                            state ? (
                              <View className="flex-row items-center gap-1.5">
                                <View className={`w-2 h-2 rounded-full ${rem.is_completed ? 'bg-success' : 'bg-destructive'}`} />
                                <Text className={`text-meta ${rem.is_completed ? 'text-secondary-foreground' : 'text-destructive'}`}>
                                  {state}
                                </Text>
                              </View>
                            ) : undefined
                          }
                          onPress={() => router.push(`/schedule/reminders/${rem.id}`)}
                          accessibilityLabel={[rem.title, about, state].filter(Boolean).join(', ')}
                        />
                      );
                    })}
                  </FormCard>
                </FormSection>
              )}
            </>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
