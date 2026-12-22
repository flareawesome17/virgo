import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CalendarPlusIcon, ChevronRightIcon } from 'lucide-react-native';
import { Panel, PanelTitle } from '@/components/home/HomePanel';
import { useEventWorkspace } from '@/components/home/useHomeDay';
import { dayLabel } from '@/components/home/WaitingOnYou';
import { RemoteImage } from '@/components/RemoteImage';
import { useWorkspaceCoverAlbum } from '@/components/WorkspaceCover';
import { useTheme } from '@/src/hooks';
import type { ScheduleEvent } from '@/src/api';
import { eventColor, eventTypeLabel, formatTime } from '@/src/lib/calendar';
import { weekOf, weekOpensOn, type HomeDay, type WeekDay } from '@/src/lib/home-day';
import { goToTab } from '@/src/lib/navigation';
import { PALETTES } from '@/theme';

const openSchedule = () => goToTab('/(app)/(tabs)/schedule');

/** What a day lists under the tiles before it sends you to the Schedule. */
const LISTED = 3;

/**
 * Seven days as seven tiles, each wearing a photograph from the job on it, and
 * the day you touch written out below.
 */
export function YourWeek({ events, day: today, now }: { events: ScheduleEvent[]; day: HomeDay<ScheduleEvent>; now: Date }) {
  const week = weekOf(events, now);
  const [picked, setPicked] = useState<string | null>(null);
  // The day you picked, until it is behind you.
  const key = picked && week.some((day) => day.key === picked) ? picked : weekOpensOn(week, today, now);
  const day = week.find((d) => d.key === key) ?? week[0];
  // What is on after these seven days, unless the cover has said it already.
  const after = events
    .filter((event) => event.event_date.slice(0, 10) > week[6].key)
    .sort((a, b) => a.event_date.localeCompare(b.event_date))[0];
  const beyond = after && !(today.kind === 'free' && today.next?.id === after.id) ? after : null;

  return (
    <Panel>
      <PanelTitle title="Your week" link={{ label: 'Schedule', onPress: openSchedule }} />
      <View className="flex-row gap-1.5 px-4 pt-3 pb-1.5" accessibilityRole="tablist">
        {week.map((d) => (
          <DayTile key={d.key} day={d} selected={d.key === key} onPress={() => setPicked(d.key)} />
        ))}
      </View>
      {day.events.length === 0 ? (
        <FreeDay day={day} now={now} />
      ) : (
        day.events.slice(0, LISTED).map((event, i) => <EventLine key={event.id} event={event} now={now} divided={i > 0} />)
      )}
      {day.events.length > LISTED ? (
        <Pressable
          onPress={openSchedule}
          accessibilityRole="button"
          className="mx-4 min-h-12 items-center justify-center border-t border-border/40 active:opacity-60"
        >
          <Text className="text-primary text-body font-semibold">{day.events.length - LISTED} more that day</Text>
        </Pressable>
      ) : null}
      {beyond ? (
        <Pressable
          onPress={() => router.push(`/schedule/${beyond.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`After this week: ${beyond.title}, ${dayLabel(beyond.event_date, now)}`}
          className="mx-4 min-h-12 flex-row items-center gap-3 border-t border-border/40 active:opacity-60"
        >
          <Text numberOfLines={1} className="flex-1 text-secondary-foreground text-meta">
            Then {beyond.title}
          </Text>
          <Text className="text-muted-foreground text-meta">{dayLabel(beyond.event_date, now)}</Text>
        </Pressable>
      ) : null}
    </Panel>
  );
}

function DayTile({ day, selected, onPress }: { day: WeekDay<ScheduleEvent>; selected: boolean; onPress: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  // The shoot, when a day has a call and a shoot.
  const event = day.events.find((e) => e.event_type === 'event') ?? day.events[0] ?? null;
  const workspace = useEventWorkspace(event);
  const photo = useWorkspaceCoverAlbum(workspace ?? undefined)?.cover_url ?? null;
  const busy = day.events.length;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={`${day.spoken}. ${busy === 0 ? 'Free' : day.events.map((e) => e.title).join(', ')}`}
      className="flex-1 items-center gap-1.5 active:opacity-70"
    >
      <Text
        maxFontSizeMultiplier={1.15}
        numberOfLines={1}
        className={`text-meta leading-4 ${selected ? 'text-foreground font-semibold' : 'text-muted-foreground'}`}
        style={{ fontSize: 12 }}
      >
        {day.label}
      </Text>
      <View
        className="self-stretch h-[60px] rounded-[13px] overflow-hidden items-center justify-center bg-muted"
        style={event && !photo ? { backgroundColor: `${eventColor(event.event_type)}${isDark ? '59' : '33'}` } : undefined}
      >
        {photo ? (
          <>
            <RemoteImage source={{ uri: photo }} contentFit="cover" style={StyleSheet.absoluteFill} />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(13, 11, 10, 0.42)' }]} />
          </>
        ) : null}
        <Text
          maxFontSizeMultiplier={1.3}
          className={`text-heading font-bold ${busy ? 'text-foreground' : 'text-muted-foreground'}`}
          style={photo ? { color: '#FFFFFF' } : undefined}
        >
          {day.day}
        </Text>
        {selected ? (
          // A ring with a gap, inside the tile so the row keeps its width.
          <>
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { borderWidth: 4, borderColor: palette.card, borderRadius: 13 }]}
            />
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { borderWidth: 2, borderColor: palette.foreground, borderRadius: 13 }]}
            />
          </>
        ) : null}
      </View>
    </Pressable>
  );
}

function EventLine({ event, now, divided }: { event: ScheduleEvent; now: Date; divided: boolean }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const workspace = useEventWorkspace(event);
  const time = formatTime(event.event_time);
  const [hour, half] = time.split(' ');
  return (
    <Pressable
      onPress={() => router.push(`/schedule/${event.id}`)}
      accessibilityRole="button"
      accessibilityLabel={[time || 'All day', event.title, dayLabel(event.event_date, now)].join('. ')}
      className={`mx-4 min-h-16 flex-row items-center gap-3 py-2 active:opacity-60 ${
        divided ? 'border-t border-border/40' : ''
      }`}
    >
      <View style={{ minWidth: 46 }}>
        <Text className="text-foreground text-body leading-5 font-semibold" style={{ fontVariant: ['tabular-nums'] }}>
          {time ? hour : 'All'}
        </Text>
        <Text className="text-muted-foreground text-meta">{time ? half : 'day'}</Text>
      </View>
      <View className="flex-1 min-w-0">
        <Text numberOfLines={1} className="text-foreground text-body leading-5 font-semibold">
          {event.title}
        </Text>
        <Text numberOfLines={1} className="text-muted-foreground text-meta">
          {[dayLabel(event.event_date, now), workspace?.name ?? eventTypeLabel(event)].join(' · ')}
        </Text>
      </View>
      <ChevronRightIcon size={18} color={palette.mutedForeground} />
    </Pressable>
  );
}

function FreeDay({ day, now }: { day: WeekDay; now: Date }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const name = dayLabel(day.key, now);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/schedule/create', params: { date: day.key } })}
      accessibilityRole="button"
      accessibilityLabel={`${name} is free. Add a shoot`}
      className="mx-4 min-h-14 flex-row items-center gap-3 py-2 active:opacity-60"
    >
      <Text className="flex-1 text-muted-foreground text-body">{name} is free</Text>
      <CalendarPlusIcon size={17} color={palette.primary} />
      <Text className="text-primary text-body font-semibold">Add a shoot</Text>
    </Pressable>
  );
}
