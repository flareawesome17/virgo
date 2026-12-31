import { View, Text, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import {
  useDeleteScheduleEvent,
  useRespondToEventInvitation,
  useReminders,
  useScheduleEvent,
  useTheme,
  useUpdateReminder,
  useWorkspace,
} from '@/src/hooks';
import { IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { LargeDateTile } from '@/components/DateTile';
import { DetailFallback } from '@/components/DetailFallback';
import { EventAttendeesSection } from '@/components/EventInvites';
import { FormCard, FormSection } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { ReminderRow } from '@/components/ReminderRow';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { Pill } from '@/components/WorkspaceBits';
import { useLocalSearchParams, router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/api';
import { useState } from 'react';
import {
  AlarmClockIcon, ClockIcon, FolderIcon, LogOutIcon, MapPinIcon, PencilIcon,
} from 'lucide-react-native';
import {
  combineDateAndTime,
  eventColor,
  eventTypeLabel,
  formatTime,
  parseDateKey,
} from '@/src/lib/calendar';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** Where Back goes when a notification opened this with nothing behind it. */
const SCHEDULE = '/(app)/(tabs)/schedule';

/** "in 40 min", "in 14 h" — only inside the next day, and only with a time. */
function startsIn(date: string, time: string | null, now = new Date()): string | null {
  if (!time) return null;
  const minutes = Math.round((combineDateAndTime(date, time).getTime() - now.getTime()) / 60000);
  if (minutes <= 0 || minutes >= 24 * 60) return null;
  if (minutes < 60) return `in ${minutes} min`;
  return `in ${Math.round(minutes / 60)} h`;
}

/**
 * One event.
 *
 * The day leads, as a tile, beside what it is. Then the facts in one card, a
 * row each: when, where, which workspace. Then the notes at reading size, who
 * is coming, and the reminders.
 *
 * It opened on a band tinted with the event type's colour, an icon tile, and
 * three shadowed cards with 10pt capitals for labels. The colour said the
 * type three times and the date, which is the reason anybody opens an event,
 * was 14pt text in the second card.
 */
export default function EventDetailScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);

  // A 404 here now means "not yours or not there" — the API does not
  // distinguish the two, deliberately, so record ids cannot be enumerated.
  const {
    data: event,
    refetch: refetchEvent,
    error: eventError,
    isError: eventFailed,
    isPaused: eventPaused,
  } = useScheduleEvent(eventId);

  const { data: workspace } = useWorkspace(event?.workspace_id ?? undefined);

  const {
    reminders,
    data: remindersData,
    loadFailed: remindersFailed,
    refetch: refetchReminders,
  } = useReminders(
    { schedule_event_id: eventId, orderBy: 'reminder_time', direction: 'asc' },
    { enabled: !!eventId },
  );

  const updateReminder = useUpdateReminder();
  // A failed tick said nothing here, and the box sprang back (board 334).
  const toggleReminder = (id: string, is_completed: boolean) =>
    updateReminder.mutate(
      { id, is_completed },
      {
        onError: (error) =>
          toastError('Couldn’t update it', error, () => toggleReminder(id, is_completed)),
      },
    );

  const deleteEventMutation = useDeleteScheduleEvent();
  const respond = useRespondToEventInvitation();

  /**
   * Confirm first.
   *
   * This deleted on the first tap, with no undo and no trace. On a phone that
   * is one mis-aimed thumb between a booking and losing it — along with every
   * invitation attached to it, which is the part the organiser cannot rebuild
   * by remembering harder.
   *
   * Names the event and says who else loses it, because "Are you sure?" on its
   * own is a question nobody reads.
   */
  const confirmDelete = () =>
    confirm.ask({
      title: 'Delete this event?',
      message: `"${event?.title ?? 'This event'}" will be removed from your schedule and from the calendar of everyone who accepted. This cannot be undone.`,
      onConfirm: () => deleteEventMutation.mutateAsync(eventId),
      onDone: () => goBackOr(SCHEDULE),
    });

  const queryClient = useQueryClient();
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      refetchEvent(),
      refetchReminders(),
      // Who is going is the section's own request, and a pull left it as it was.
      queryClient.refetchQueries({ queryKey: queryKeys.scheduleEvents.attendees(eventId), type: 'active' }),
    ]);
    setRefreshing(false);
  };

  if (!event) {
    return (
      <DetailFallback
        title="Event"
        what="this event"
        gone="It was deleted, or you are no longer invited."
        fallback={SCHEDULE}
        error={eventError}
        failed={eventFailed || eventPaused}
        onRetry={() => void refetchEvent()}
      />
    );
  }

  // Undefined on a just-created event, which is always yours.
  const isOwner = event.is_owner !== false;
  /*
   * A guest who accepted couldn’t back out: the event sat on their calendar
   * with no way off it short of asking the organiser to remove them. The API
   * already takes a decline after an accept; this is the button for it.
   */
  const cantMakeIt = () =>
    confirm.ask({
      title: "Can't make it?",
      message: 'The organiser is told, and the event leaves your schedule.',
      confirmLabel: "Can't make it",
      busyLabel: 'Leaving…',
      onConfirm: () => respond.mutateAsync({ eventId: event.id, accept: false }),
      onDone: () => goBackOr(SCHEDULE),
    });

  const day = parseDateKey(event.event_date.slice(0, 10));
  const countdown = startsIn(event.event_date, event.event_time);
  const location = event.location?.trim() || null;
  // The place as typed, handed to whichever maps app the phone opens links
  // with. It is a search, not a pin: an event has no coordinates.
  const openMap = () => {
    if (!location) return;
    Linking.openURL(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`,
    ).catch(() =>
      toast({ text: 'Couldn’t open Maps', icon: 'failed', action: { label: 'Try again', onPress: openMap } }),
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* Edit is open to anyone on the event: if this screen loaded at all you
          either own it or accepted an invitation to it, which is exactly who
          the API lets write. It reuses the create form, which carries the
          fields a PATCH accepts. */}
      <ScreenHeader
        title="Event"
        onBack={() => goBackOr(SCHEDULE)}
        right={
          <IconButton
            icon={PencilIcon}
            label="Edit event"
            onPress={() => router.push({ pathname: '/schedule/create', params: { eventId } })}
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />}
      >
        {/* What and when: the date tile, at its largest. */}
        <View className="flex-row items-start gap-4">
          <LargeDateTile day={day} />
          <View className="flex-1 min-w-0 gap-1.5">
            <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
              {event.title}
            </Text>
            <View className="flex-row flex-wrap items-center gap-2">
              {/* The type's colour, once, as a dot. */}
              <View className="flex-row items-center gap-1.5">
                <View className="w-2 h-2 rounded-full" style={{ backgroundColor: eventColor(event.event_type) }} />
                <Text className="text-secondary-foreground text-body">{eventTypeLabel(event)}</Text>
              </View>
              {!isOwner && <Pill tone="muted">Guest</Pill>}
              {countdown && <Pill>Starts {countdown}</Pill>}
            </View>
          </View>
        </View>

        {/* The facts, a row each. */}
        <FormCard>
          <ListRow
            first
            icon={ClockIcon}
            title={event.event_time ? formatTime(event.event_time) : 'All day'}
            note={shortDate(event.event_date.slice(0, 10))}
          />
          {location && (
            <ListRow
              icon={MapPinIcon}
              title={location}
              // All of the address, however long: it is what you drive to.
              lines={0}
              trailing={<Text className="text-primary text-body font-semibold">Map</Text>}
              onPress={openMap}
              accessibilityLabel={`${location}. Open in Maps`}
            />
          )}
          {workspace && (
            <ListRow
              icon={FolderIcon}
              title={workspace.name}
              onPress={() => router.push(`/workspaces/${workspace.id}`)}
              accessibilityLabel={`Open ${workspace.name}`}
            />
          )}
        </FormCard>

        {/* Notes, to be read: on the page, at reading size. */}
        {event.description ? (
          <FormSection title="Notes">
            <Text className="text-foreground text-body">{event.description}</Text>
          </FormSection>
        ) : null}

        {/* Attendees — only the organiser can change who is invited. A guest
            sees who organised it and who else is going, which they were
            already allowed to read and were never shown. */}
        {isOwner ? (
          <EventAttendeesSection eventId={eventId} />
        ) : (
          <EventAttendeesSection
            eventId={eventId}
            readOnly
            organiser={
              event.organiser_name
                ? { name: event.organiser_name, avatarUrl: event.organiser_avatar_url ?? null }
                : null
            }
          />
        )}

        <View className="gap-2.5">
          <SectionHeading
            action={{
              label: 'Add',
              accessibilityLabel: 'Add a reminder',
              onPress: () => router.push(`/schedule/reminders/create?eventId=${eventId}`),
            }}
          >
            Reminders
          </SectionHeading>
          <FormCard>
            {remindersData === undefined ? (
              // Not "No reminders set": that is only known once they are here.
              remindersFailed ? (
                <LoadFailed what="the reminders" onRetry={() => void refetchReminders()} inline />
              ) : (
                <View
                  accessible
                  accessibilityLabel="Loading"
                  accessibilityRole="progressbar"
                  className="min-h-[60px] flex-row items-center gap-3 px-4"
                >
                  <Skeleton className="rounded-full" style={{ width: 20, height: 20 }} />
                  <View className="flex-1 gap-2">
                    <Skeleton style={{ width: '58%', height: 14 }} />
                    <Skeleton style={{ width: '36%', height: 11 }} />
                  </View>
                </View>
              )
            ) : reminders.length === 0 ? (
              // One row, not a block: most events have none.
              <View className="min-h-[60px] flex-row items-center gap-3 px-4 py-2.5">
                <AlarmClockIcon size={20} color={palette.secondaryForeground} />
                <Text className="flex-1 text-muted-foreground text-body">No reminders set</Text>
              </View>
            ) : (
              reminders.map((rem, i) => (
                <ReminderRow
                  key={rem.id}
                  reminder={rem}
                  overdue={Date.parse(rem.reminder_time) < Date.now()}
                  first={i === 0}
                  onToggle={() => toggleReminder(rem.id, !rem.is_completed)}
                />
              ))
            )}
          </FormCard>
        </View>

        {/* Leaving or deleting, alone at the foot. Delete stays with whoever
            created it: it cannot be undone, and it takes the event off
            everybody's calendar. */}
        {isOwner ? (
          <TextButton
            tone="danger"
            label="Delete event"
            busy={deleteEventMutation.isPending && 'Deleting…'}
            onPress={confirmDelete}
          />
        ) : (
          <View className="gap-2">
            <Text className="text-muted-foreground text-meta text-center">
              This is not your event. The organiser and everyone going will be
              told what you change.
            </Text>
            <TextButton
              tone="danger"
              icon={LogOutIcon}
              label="Can't make it"
              busy={respond.isPending && 'Leaving…'}
              onPress={cantMakeIt}
            />
          </View>
        )}
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}
