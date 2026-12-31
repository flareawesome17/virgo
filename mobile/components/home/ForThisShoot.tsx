import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { CheckCircleIcon, CircleIcon, SunsetIcon, UsersIcon, type LucideIcon } from 'lucide-react-native';
import { TextButton } from '@/components/Button';
import { Panel } from '@/components/home/HomePanel';
import { firstName, useCrew } from '@/components/home/useHomeDay';
import { SectionHeading } from '@/components/SectionHeading';
import { useEventSunset, useReminders, useTheme, useUpdateReminder } from '@/src/hooks';
import type { Reminder, ScheduleEvent } from '@/src/api';
import { formatTime } from '@/src/lib/calendar';
import { startOf } from '@/src/lib/home-day';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** A shoot's list before it sends you to the event for the rest. */
const LISTED = 6;

/**
 * What you check with the car already running: how long the light lasts, who
 * is coming, and your own list to tick off.
 */
export function ForThisShoot({ event, now }: { event: ScheduleEvent; now: Date }) {
  const crew = useCrew(event);
  const sunset = useEventSunset(event.event_type === 'event' ? event.id : undefined);
  const { reminders } = useReminders({ schedule_event_id: event.id, limit: 50 });
  const open = () => router.push(`/schedule/${event.id}`);

  // What is left comes first, as it stood when you came to this screen: a tick
  // must not make the row under your finger jump, so ticking re-sorts nothing.
  const [doneBefore, setDoneBefore] = useState<ReadonlySet<string> | null>(null);
  if (!doneBefore && reminders.length > 0) {
    setDoneBefore(new Set(reminders.filter((r) => r.is_completed).map((r) => r.id)));
  }
  useFocusEffect(useCallback(() => () => setDoneBefore(null), []));

  // Only while there is light left to plan around: an evening reception does
  // not need to be told the sun has gone.
  const start = startOf(event);
  const light =
    sunset && start && at(sunset.time, start) > start && at(sunset.time, start) > now ? sunset : null;
  if (!light && crew.length === 0 && reminders.length === 0) return null;

  const names = crew.map((person) => firstName(person.name));
  const who = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  const wasDone = (reminder: Reminder) => Number(doneBefore?.has(reminder.id) ?? reminder.is_completed);
  const listed = [...reminders].sort((a, b) => wasDone(a) - wasDone(b)).slice(0, LISTED);

  return (
    <Panel className="pt-4 pb-2">
      <SectionHeading
        className="px-5"
        action={{ label: 'Open', onPress: open, accessibilityLabel: `Open ${event.title}` }}
      >
        For this shoot
      </SectionHeading>
      {light || who ? (
        <View className="flex-row gap-3 px-5 pt-3 pb-1.5">
          {light ? (
            <Fact
              icon={SunsetIcon}
              value={formatTime(light.time)}
              label={light.assumed ? `Sunset in ${light.place}` : 'Sunset'}
            />
          ) : null}
          {who ? <Fact icon={UsersIcon} value={who} label="Coming" /> : null}
        </View>
      ) : null}
      {listed.map((reminder) => (
        <Tick key={reminder.id} reminder={reminder} />
      ))}
      {reminders.length > LISTED ? (
        <TextButton label={`${reminders.length - LISTED} more on the list`} onPress={open} className="self-start mx-5" />
      ) : null}
    </Panel>
  );
}

/** "17:29" on the day something starts. */
function at(time: string, day: Date): Date {
  const [h, m] = time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
}

function Fact({ icon: Icon, value, label }: { icon: LucideIcon; value: string; label: string }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      className="flex-1 min-w-0 flex-row items-center gap-3 rounded-[14px] bg-muted px-4 py-2.5"
    >
      <Icon size={20} color={palette.primary} />
      <View className="flex-1 min-w-0">
        <Text numberOfLines={1} className="text-foreground text-body font-semibold">
          {value}
        </Text>
        <Text numberOfLines={1} className="text-muted-foreground text-meta">
          {label}
        </Text>
      </View>
    </View>
  );
}

function Tick({ reminder }: { reminder: Reminder }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const update = useUpdateReminder();
  const done = reminder.is_completed;
  const toggle = () =>
    update.mutate(
      { id: reminder.id, is_completed: !done },
      { onError: (error) => toastError('Couldn’t change that', error, toggle) },
    );
  return (
    <Pressable
      onPress={toggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={reminder.title}
      className="mx-5 min-h-12 flex-row items-center gap-3 py-2 active:opacity-60"
    >
      {/* The tick every list of reminders has. */}
      {done ? (
        <CheckCircleIcon size={20} color={palette.success} />
      ) : (
        <CircleIcon size={20} color={palette.mutedForeground} />
      )}
      <Text
        className={`flex-1 text-body ${done ? 'text-muted-foreground line-through' : 'text-foreground'}`}
        numberOfLines={2}
      >
        {reminder.title}
      </Text>
    </Pressable>
  );
}
