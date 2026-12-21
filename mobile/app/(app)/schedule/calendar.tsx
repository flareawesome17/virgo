import { View, Text, ScrollView, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth, useScheduleEventRange, useTheme } from '@/src/hooks';
import { useState, useMemo } from 'react';
import { router } from 'expo-router';
import {
  PlusIcon, CalendarDaysIcon,
  TagIcon, ScissorsIcon, EyeIcon, PackageIcon, PresentationIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { HeaderIconButton, ScreenHeader } from '@/components/ScreenHeader';
import {
  DAY_DOT_SIZE,
  DAYS,
  dayDots,
  eventColor,
  formatTime,
  getMonthWeeks,
  todayKey,
  eventTypeLabel,
} from '@/src/lib/calendar';

cssInterop(PlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CalendarDaysIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(TagIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ScissorsIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(EyeIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(PackageIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(PresentationIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

const EVENT_ICONS: Record<string, LucideIcon> = {
  event: CalendarDaysIcon, editing: ScissorsIcon, review: EyeIcon,
  delivery: PackageIcon, meeting: PresentationIcon, other: TagIcon,
};
// Long month names for this screen's header; the rest of the date helpers
// come from src/lib/calendar.ts. The local copies mishandled month/year
// rollover, emitting keys like 2026-00-29 and 2026-13-01.
const MONTHS_LONG = ['January','February','March','April','May','June','July','August','September','October','November','December'];

export default function CalendarScreen() {
  const { user } = useAuth();
  const { isDark } = useTheme();
  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayKey());

  // The days the grid draws, not the account's 100 oldest events — which
  // left every month from some point on empty for a busy account.
  const gridWeeks = getMonthWeeks(viewYear, viewMonth);
  const { events, loadFailed, refetch } = useScheduleEventRange(
    gridWeeks[0]?.[0]?.key,
    gridWeeks[gridWeeks.length - 1]?.[6]?.key,
  );

  const eventsByDate = useMemo(() => {
    const m: Record<string, typeof events> = {};
    for (const ev of events) { if (!m[ev.event_date]) m[ev.event_date] = []; m[ev.event_date].push(ev); }
    return m;
  }, [events]);

  const monthWeeks = getMonthWeeks(viewYear, viewMonth);
  const selectedEvents = eventsByDate[selectedDate] || [];
  const isSelToday = selectedDate === todayKey();

  const goPrev = () => { if (viewMonth === 0) { setViewYear(viewYear-1); setViewMonth(11); } else setViewMonth(viewMonth-1); };
  const goNext = () => { if (viewMonth === 11) { setViewYear(viewYear+1); setViewMonth(0); } else setViewMonth(viewMonth+1); };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 120 }}>
        <ScreenHeader
          title="Calendar"
          subtitle={`${events.length} events scheduled`}
          right={
            <HeaderIconButton icon={PlusIcon} label="New event" onPress={() => router.push('/schedule/create')} />
          }
        />

        {/* Full Calendar */}
        <View className="mx-5 mt-4 bg-card rounded-2xl p-5" style={{ shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 4 }}>
          <View className="flex-row items-center justify-between mb-5">
            <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={goPrev} className="w-11 h-11 rounded-full bg-muted items-center justify-center active:scale-[0.97]">
              <Text className="text-foreground text-heading font-bold">‹</Text>
            </Pressable>
            <Text className="text-foreground text-heading font-extrabold tracking-tight">{MONTHS_LONG[viewMonth]} {viewYear}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={goNext} className="w-11 h-11 rounded-full bg-muted items-center justify-center active:scale-[0.97]">
              <Text className="text-foreground text-heading font-bold">›</Text>
            </Pressable>
          </View>
          {/* Day labels */}
          <View className="flex-row mb-2">
            {DAYS.map(d => (
              <View key={d} style={{ flex: 1 }} className="items-center py-1">
                <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[1.5px]">{d.slice(0,2)}</Text>
              </View>
            ))}
          </View>
          {/* Grid — one View per week with flex-1 cells. A single wrapping
              container of `width: 100/7 %` rounded past 100%, so the seventh
              cell wrapped and the Sunday column rendered empty. */}
          {monthWeeks.map((week, w) => (
            <View key={w} className="flex-row">
            {week.map((cell) => {
              const key = cell.key;
              const dayEvents = eventsByDate[key] || [];
              const has = dayEvents.length > 0;
              const isSel = key === selectedDate;
              return (
                <Pressable key={key} onPress={() => setSelectedDate(key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${cell.day} ${MONTHS_LONG[cell.month]}, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}`}
                  accessibilityState={{ selected: isSel }}
                  style={{ flex: 1 }} className="items-center pt-1 pb-2">
                  <View className={`w-9 h-9 rounded-xl items-center justify-center mb-1 ${
                    cell.isToday ? 'bg-action' : isSel ? 'bg-primary/10' : ''}`}>
                    <Text className={`text-meta font-bold ${cell.isOutside ? 'text-muted-foreground/60' : cell.isToday ? 'text-action-foreground' : isSel ? 'text-primary' : 'text-foreground'}`}>
                      {cell.day}
                    </Text>
                  </View>
                  {has && (() => {
                    const dots = dayDots(dayEvents);
                    return (
                      <View className="flex-row items-center gap-[3px]" style={{ opacity: cell.isOutside ? 0.35 : 1 }}>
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
                    );
                  })()}
                </Pressable>
              );
            })}
            </View>
          ))}
        </View>

        {/* Selected day detail */}
        <View className="px-5 mt-6">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-foreground text-heading font-bold tracking-tight">
              {isSelToday ? 'Today' : new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
            </Text>
            <Pressable onPress={() => router.push(`/schedule/agenda?date=${selectedDate}`)} accessibilityRole="button" hitSlop={12} className="flex-row items-center gap-1 active:opacity-60">
              <Text className="text-primary text-body font-semibold">Day view</Text>
              <CalendarDaysIcon size={14} className="text-primary" />
            </Pressable>
          </View>
          {/* "This day is clear" only when it is known to be. */}
          {loadFailed && events.length === 0 ? (
            <View className="bg-card rounded-2xl">
              <LoadFailed what="this month's events" onRetry={() => void refetch()} compact />
            </View>
          ) : selectedEvents.length === 0 ? (
            <View className="bg-card rounded-2xl">
              <EmptyState
                icon={CalendarDaysIcon}
                title="No events"
                body="This day is clear — tap + to schedule something"
                action={{
                  label: 'Add event',
                  icon: PlusIcon,
                  onPress: () => router.push(`/schedule/create?date=${selectedDate}`),
                }}
              />
            </View>
          ) : (
            <View className="gap-2">
              {selectedEvents.map(ev => {
                const IconComp = EVENT_ICONS[ev.event_type] || CalendarDaysIcon;
                const color = eventColor(ev.event_type);
                return (
                  <Pressable key={ev.id} onPress={() => router.push(`/schedule/${ev.id}`)}
                    accessibilityRole="button"
                    className="bg-card rounded-2xl p-4 flex-row items-center gap-4 active:scale-[0.97]"
                    style={{ shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
                    <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: `${color}18`, alignItems: 'center', justifyContent: 'center' }}>
                      <IconComp size={18} color={color} />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text className="text-foreground text-body font-bold" numberOfLines={1}>{ev.title}</Text>
                      {ev.description ? <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={1}>{ev.description}</Text> : null}
                      <View className="flex-row items-center gap-3 mt-2">
                        <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: `${color}14` }}>
                          <Text numberOfLines={1} style={{ color, fontSize: 11, fontWeight: '700', textTransform: ev.event_type_other ? 'none' : 'uppercase', letterSpacing: 0.3 }}>{eventTypeLabel(ev)}</Text>
                        </View>
                      </View>
                    </View>
                    {ev.event_time && (
                      <View className="bg-muted rounded-lg px-2.5 py-1.5">
                        <Text className="text-foreground text-body font-bold">{formatTime(ev.event_time)}</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
