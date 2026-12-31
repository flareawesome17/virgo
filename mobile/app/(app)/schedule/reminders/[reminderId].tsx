import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { AlarmClockIcon, BellIcon, CalendarDaysIcon, ClockIcon, PencilIcon } from 'lucide-react-native';
import type { UpdateReminderInput } from '@/src/api';
import {
  useDeleteReminder,
  useReminder,
  useScheduleEvent,
  useTheme,
  useUpdateReminder,
} from '@/src/hooks';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { LargeDateTile } from '@/components/DateTile';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard, FormSection, FormSwitchRow } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { clockTime, shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** Where Back goes when a notification opened this with nothing behind it. */
const SCHEDULE = '/(app)/(tabs)/schedule';

/**
 * One reminder, laid out as an event is: the day as a tile beside what it is,
 * the hour in a card, the notes at reading size, then its event and its
 * alerts, a row each.
 */
export default function ReminderDetailScreen() {
  const { reminderId } = useLocalSearchParams<{ reminderId: string }>();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);

  const {
    data: reminder,
    refetch: refetchReminder,
    error: reminderError,
    isError: reminderFailed,
    isPaused: reminderPaused,
  } = useReminder(reminderId);

  const { data: event } = useScheduleEvent(
    reminder?.schedule_event_id ?? undefined,
  );

  // The id is injected here so call sites stay as plain partial updates.
  const updateReminderMutation = useUpdateReminder();
  const updateReminder = (updates: UpdateReminderInput) =>
    updateReminderMutation.mutate(
      { id: reminderId, ...updates },
      {
        // It used to fail silently and leave the switch where you put it.
        onError: (error) =>
          toastError('Couldn’t change it', error, () => updateReminder(updates)),
      },
    );

  const deleteReminderMutation = useDeleteReminder();
  // Asked first: it went on the first tap, with no undo, and failed silently.
  const deleteReminder = () =>
    confirm.ask({
      title: 'Delete this reminder?',
      message: `“${reminder?.title ?? 'This reminder'}” and its alarm will be removed. This cannot be undone.`,
      onConfirm: () => deleteReminderMutation.mutateAsync(reminderId),
      onDone: () => goBackOr(SCHEDULE),
    });

  const onRefresh = async () => {
    setRefreshing(true);
    await refetchReminder();
    setRefreshing(false);
  };

  if (!reminder) {
    return (
      <DetailFallback
        title="Reminder"
        what="this reminder"
        gone="It was deleted, perhaps along with its event."
        icon={BellIcon}
        fallback={SCHEDULE}
        error={reminderError}
        failed={reminderFailed || reminderPaused}
        onRetry={() => void refetchReminder()}
      />
    );
  }

  const day = new Date(reminder.reminder_time);
  const isPast = day < new Date();

  // Done shows on the tap, before the server has it. The button stays as it
  // was until then: it changed under the finger, and a second tap took it back.
  const saving = updateReminderMutation.isPending
    ? updateReminderMutation.variables.is_completed
    : undefined;
  const offersUndo = saving === undefined ? reminder.is_completed : !saving;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title="Reminder"
        onBack={() => goBackOr(SCHEDULE)}
        right={
          // It couldn’t be changed at all; a wrong time meant deleting it.
          <IconButton
            icon={PencilIcon}
            label="Edit reminder"
            onPress={() => router.push(`/schedule/reminders/create?edit=${reminder.id}`)}
          />
        }
      />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 8,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.primary}
          />
        }
      >
        {/* What and when: the event page's date tile. */}
        <View className="flex-row items-start gap-4">
          <LargeDateTile day={day} />
          <View className="flex-1 min-w-0 gap-1.5">
            <Text
              accessibilityRole="header"
              className={`text-title font-bold tracking-tight ${reminder.is_completed ? 'text-muted-foreground' : 'text-foreground'}`}
            >
              {reminder.title}
            </Text>
            {reminder.is_completed || isPast ? (
              <View className="flex-row items-center gap-1.5">
                <View className={`w-2 h-2 rounded-full ${reminder.is_completed ? 'bg-success' : 'bg-destructive'}`} />
                <Text className={`text-meta ${reminder.is_completed ? 'text-secondary-foreground' : 'text-destructive'}`}>
                  {reminder.is_completed ? 'Done' : 'Overdue'}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <FormCard>
          <ListRow first icon={ClockIcon} title={clockTime(day)} note={shortDate(day)} />
        </FormCard>

        {/* Notes, to be read: on the page, at reading size. */}
        {reminder.description ? (
          <FormSection title="Notes">
            <Text className="text-foreground text-body">{reminder.description}</Text>
          </FormSection>
        ) : null}

        {event ? (
          <FormSection title="Linked event">
            <FormCard>
              <ListRow
                first
                icon={CalendarDaysIcon}
                title={event.title}
                onPress={() => router.push(`/schedule/${event.id}`)}
              />
            </FormCard>
          </FormSection>
        ) : null}

        <FormSection title="Alerts">
          <FormCard>
            <FormSwitchRow
              first
              icon={AlarmClockIcon}
              label="Alarm"
              hint={reminder.is_alarm_enabled ? 'Sound alert will play' : 'No sound alert'}
              value={reminder.is_alarm_enabled}
              onValueChange={(next) => updateReminder({ is_alarm_enabled: next })}
            />
            <FormSwitchRow
              icon={BellIcon}
              label="Push notification"
              hint={reminder.has_push_notification ? 'Will send a notification' : 'No notification'}
              value={reminder.has_push_notification}
              onValueChange={(next) => updateReminder({ has_push_notification: next })}
            />
          </FormCard>
        </FormSection>

        <View className="gap-2">
          <Button
            size="lg"
            tone={offersUndo ? 'quiet' : 'main'}
            label={offersUndo ? 'Mark as not done' : 'Mark as done'}
            busy={saving !== undefined && 'Saving…'}
            onPress={() => updateReminder({ is_completed: !reminder.is_completed })}
          />
          <TextButton
            tone="danger"
            label="Delete reminder"
            busy={deleteReminderMutation.isPending && 'Deleting…'}
            onPress={deleteReminder}
          />
        </View>
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}
