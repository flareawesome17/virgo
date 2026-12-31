import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BellIcon, BellOffIcon, CheckCircleIcon, CircleIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import type { Reminder } from '@/src/api';
import { dateAndTime } from '@/src/lib/dates';
import { PALETTES } from '@/theme';

/**
 * A reminder in a list: on the Schedule tab, in Reminders and on its event.
 * What it is, when it goes off, whether it is pushed, and a tick for done.
 *
 * The time is red once it has gone by, and the name struck through when it is
 * done. The tick stands beside the row's button: inside it VoiceOver could not
 * reach it.
 */
export function ReminderRow({
  reminder,
  onToggle,
  overdue = false,
  first = false,
}: {
  reminder: Reminder;
  onToggle: () => void;
  overdue?: boolean;
  /** The first row of a card has no line above it. */
  first?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const Bell = reminder.is_alarm_enabled ? BellIcon : BellOffIcon;
  const done = !!reminder.is_completed;
  const when = dateAndTime(reminder.reminder_time);
  return (
    <View className={`flex-row items-center pr-1 ${first ? '' : 'border-t border-border/40'}`}>
      <Pressable
        onPress={() => router.push(`/schedule/reminders/${reminder.id}`)}
        accessibilityRole="button"
        accessibilityLabel={[
          reminder.title,
          when,
          done ? 'done' : overdue ? 'overdue' : null,
          reminder.has_push_notification ? 'notification' : null,
          reminder.is_alarm_enabled ? null : 'alarm off',
        ]
          .filter(Boolean)
          .join(', ')}
        className="flex-1 min-w-0 min-h-[52px] flex-row items-center gap-3 pl-4 py-2.5 active:opacity-60"
      >
        <Bell size={20} color={palette.secondaryForeground} />
        <View className="flex-1 min-w-0">
          <Text
            className={`text-body font-semibold ${done ? 'text-muted-foreground line-through' : 'text-foreground'}`}
            numberOfLines={1}
          >
            {reminder.title}
          </Text>
          <Text className={`text-meta ${overdue && !done ? 'text-destructive' : 'text-muted-foreground'}`}>
            {when}
            {reminder.has_push_notification ? ' · Notification' : ''}
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={onToggle}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={`${reminder.title}, done`}
        className="w-11 h-11 items-center justify-center active:opacity-60"
      >
        {done ? (
          <CheckCircleIcon size={20} color={palette.success} />
        ) : (
          <CircleIcon size={20} color={palette.mutedForeground} />
        )}
      </Pressable>
    </View>
  );
}
