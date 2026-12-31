import { View, Text, Pressable } from 'react-native';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import {
  CalendarDaysIcon,
  ChevronRightIcon,
  EyeIcon,
  PackageIcon,
  PresentationIcon,
  ScissorsIcon,
  TagIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  useEventAttendees,
  useEventInvitations,
  useFriends,
  useInviteToEvent,
  useRespondToEventInvitation,
  useUninviteFromEvent,
} from '@/src/hooks';
import {
  eventColor,
  eventTypeLabel,
  formatTime,
} from '@/src/lib/calendar';
import { dayLabel } from '@/src/lib/dates';
import type { AttendeeStatus } from '@/src/api';
import { Button, IconButton } from '@/components/Button';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { DeclinedUndo, useDecline } from '@/components/connect/Declining';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PickRow } from '@/components/PickRow';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { toast, toastError } from '@/src/lib/toast';
import { softFill } from '@/theme';

cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** Same mapping the schedule screens use, so an invitation looks like the
 *  event it will become once accepted. */
const EVENT_ICONS: Record<string, LucideIcon> = {
  event: CalendarDaysIcon,
  editing: ScissorsIcon,
  review: EyeIcon,
  delivery: PackageIcon,
  meeting: PresentationIcon,
  other: TagIcon,
};

const STATUS_LABEL: Record<AttendeeStatus, string> = {
  pending: 'Invited',
  accepted: 'Going',
  declined: 'Not going',
};

const STATUS_TONE: Record<AttendeeStatus, string> = {
  pending: 'text-muted-foreground',
  accepted: 'text-success',
  declined: 'text-destructive',
};

/** Somebody's face at the front of a row. */
const FACE = 34;

/** The shape of a card of people, while it is not known who is in it. */
function PeopleSkeleton() {
  return (
    <FormCard>
      <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar">
        {[0, 1].map((i) => (
          <View key={i} className={`min-h-[56px] flex-row items-center gap-3 px-4 ${i > 0 ? 'border-t border-border/40' : ''}`}>
            <Skeleton className="rounded-full" style={{ width: FACE, height: FACE }} />
            <Skeleton style={{ width: '45%', height: 14 }} />
          </View>
        ))}
      </View>
    </FormCard>
  );
}

/**
 * Picks people to invite.
 *
 * Only accepted friends are offered, which is also the server's rule. Showing
 * the constraint here means the user chooses from what is possible rather than
 * discovering it as a rejection after the fact.
 */
export function InvitePeoplePicker({
  selected,
  onChange,
  /** Already invited; shown as such rather than offered again. */
  disabledIds = [],
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  disabledIds?: string[];
}) {
  const { friends, isLoading, loadFailed, refetch } = useFriends({
    status: 'accepted',
    limit: 100,
  });
  const invitable = friends.filter((f) => f.friend_user_id);

  if (isLoading) return <PeopleSkeleton />;

  if (loadFailed) {
    // The empty branch tells you to go add friends. Wrong advice when the
    // request failed — it sends someone off to fix a problem they don't have.
    return (
      <FormCard>
        <LoadFailed what="your connections" onRetry={() => refetch()} inline />
      </FormCard>
    );
  }

  if (invitable.length === 0) {
    return (
      // Not a link: leaving would close the event form and lose it. It used to
      // push a second set of tabs over the form, and named a "Network tab"
      // that no longer exists.
      <FormCard>
        <EmptyState
          compact
          icon={UsersIcon}
          title="No connections yet"
          body="Invite people you are connected with. Connect with people in Messages › People, then come back."
        />
      </FormCard>
    );
  }

  const toggle = (id: string) =>
    onChange(
      selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id],
    );

  return (
    <FormCard>
      {invitable.map((friend, i) => {
        const id = friend.friend_user_id!;
        const lead = <PersonFace name={friend.friend_name} url={friend.friend_avatar_url} size={FACE} />;

        // Nothing left to choose about somebody already invited.
        return disabledIds.includes(id) ? (
          <ListRow key={friend.id} first={i === 0} lead={lead} title={friend.friend_name} value="Invited" disabled />
        ) : (
          <PickRow
            key={friend.id}
            many
            first={i === 0}
            lead={lead}
            title={friend.friend_name}
            on={selected.includes(id)}
            onPress={() => toggle(id)}
          />
        );
      })}
    </FormCard>
  );
}

/**
 * The guest list on an event you organise.
 *
 * Rendered only for the organiser: an attendee can see who else is coming from
 * the same endpoint, but has nothing here to change.
 */
export function EventAttendeesSection({
  eventId,
  readOnly = false,
  organiser,
}: {
  eventId: string;
  /** A guest's view: who organised it and who is going, nothing to change. */
  readOnly?: boolean;
  organiser?: { name: string; avatarUrl: string | null } | null;
}) {
  const { attendees, data, loadFailed, refetch } = useEventAttendees(eventId);
  const invite = useInviteToEvent();
  const uninvite = useUninviteFromEvent();
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  const send = () => {
    if (picked.length === 0) return;
    invite.mutate(
      { eventId, userIds: picked },
      {
        onSuccess: () => {
          setPicked([]);
          setPicking(false);
        },
        onError: (err) => toastError('Couldn’t send the invitations', err, send),
      },
    );
  };

  const remove = (userId: string, name: string) =>
    confirm.ask({
      title: `Remove ${name} from the event?`,
      message: 'Their invitation is withdrawn.',
      confirmLabel: 'Remove',
      busyLabel: 'Removing…',
      tone: 'danger',
      onConfirm: () => uninvite.mutateAsync({ eventId, userId }),
    });

  let guests: ReactNode = null;
  if (attendees.length > 0) {
    guests = (
      <FormCard>
        {attendees.map((person, i) => (
          <View
            key={person.id}
            className={`min-h-[56px] flex-row items-center gap-3 px-4 py-2.5 ${i > 0 ? 'border-t border-border/40' : ''}`}
          >
            <PersonFace name={person.name} url={person.avatar_url} size={FACE} />
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {person.name}
              </Text>
              <Text className={`text-meta font-semibold ${STATUS_TONE[person.status]}`}>
                {STATUS_LABEL[person.status]}
              </Text>
            </View>
            {!readOnly && (
              <IconButton
                icon={XIcon}
                tone="muted"
                label={`Remove ${person.name}`}
                onPress={() => remove(person.user_id, person.name)}
                className="-mr-3"
              />
            )}
          </View>
        ))}
      </FormCard>
    );
  } else if (data === undefined) {
    // Not "Nobody invited yet": that is only known once the list is here.
    guests = loadFailed ? (
      <FormCard>
        <LoadFailed what="who’s coming" onRetry={() => void refetch()} inline />
      </FormCard>
    ) : (
      <PeopleSkeleton />
    );
  } else if (!readOnly && !picking) {
    guests = (
      <FormCard>
        <EmptyState compact icon={UsersIcon} title="Nobody invited yet" />
      </FormCard>
    );
  }

  return (
    <View className="gap-2.5">
      <SectionHeading
        action={
          readOnly
            ? undefined
            : {
                label: picking ? 'Close' : 'Invite',
                accessibilityLabel: picking ? 'Close the list of people to invite' : 'Invite people',
                onPress: () => setPicking((open) => !open),
              }
        }
      >
        Who’s coming
      </SectionHeading>

      <View className="gap-4">
        {organiser && (
          <FormCard>
            <ListRow
              first
              lead={<PersonFace name={organiser.name} url={organiser.avatarUrl} size={FACE} />}
              title={organiser.name}
              note="Organiser"
            />
          </FormCard>
        )}

        {guests}

        {picking && (
          <View className="gap-3">
            <InvitePeoplePicker
              selected={picked}
              onChange={setPicked}
              disabledIds={attendees.map((a) => a.user_id)}
            />
            <Button
              label={`Send ${picked.length > 0 ? `${picked.length} ` : ''}invitation${picked.length === 1 ? '' : 's'}`}
              busy={invite.isPending && 'Sending…'}
              disabled={picked.length === 0}
              onPress={send}
            />
          </View>
        )}
      </View>
      {confirm.element}
    </View>
  );
}

/**
 * Who is coming, in one line, for an agenda row.
 *
 * Names rather than a count: "did Ana say yes" is the question, and a number
 * does not answer it. Renders nothing when nobody has been invited, so an
 * ordinary solo event looks exactly as it did.
 */
export function AttendeeSummary({ eventId }: { eventId: string }) {
  const { attendees } = useEventAttendees(eventId);
  if (attendees.length === 0) return null;

  const going = attendees.filter((a) => a.status === 'accepted');
  const waiting = attendees.filter((a) => a.status === 'pending').length;

  return (
    <View className="flex-row items-center gap-1.5 mt-1">
      {going.slice(0, 3).map((person, i) => (
        <View key={person.id} style={{ marginLeft: i === 0 ? 0 : -8 }}>
          <PersonFace name={person.name} url={person.avatar_url} size={16} />
        </View>
      ))}
      <Text className="text-muted-foreground text-meta" numberOfLines={1}>
        {going.length === 0
          ? `${waiting} awaiting a reply`
          : going.length === 1
            ? `${going[0].name.split(' ')[0]} is going`
            : `${going.length} going`}
        {going.length > 0 && waiting > 0 ? ` · ${waiting} pending` : ''}
      </Text>
    </View>
  );
}

/**
 * Event invitations waiting on an answer.
 *
 * A full-width stacked list rather than a horizontal carousel. An invitation
 * is a decision with a deadline attached, and a card you have to swipe
 * sideways to find is the wrong shape for that — the date, the organiser and
 * the two buttons all need to be legible without scrolling.
 *
 * Renders nothing when there are none, so the usual day is unchanged.
 */
export function EventInvitationsCard() {
  const { invitations, loadFailed, refetch } = useEventInvitations();

  // Nothing is the usual day, but a failed load is not nothing: it rendered
  // exactly like having no invitations, and an invitation with a date on it
  // went unseen.
  if (invitations.length === 0 && loadFailed) {
    return (
      <View className="px-5 mt-5">
        <FormCard>
          <LoadFailed what="event invitations" onRetry={() => void refetch()} inline />
        </FormCard>
      </View>
    );
  }
  if (invitations.length === 0) return null;

  return (
    <View className="px-5 mt-5 gap-2.5">
      <SectionHeading
        right={
          <View
            accessible
            accessibilityLabel={`${invitations.length} waiting`}
            className="min-w-[20px] min-h-[20px] px-1.5 rounded-full bg-action items-center justify-center"
          >
            <Text maxFontSizeMultiplier={1.3} className="text-action-foreground text-eyebrow font-bold">
              {invitations.length}
            </Text>
          </View>
        }
      >
        Invitations
      </SectionHeading>

      <View className="gap-4">
        {invitations.map((invitation) => {
          const color = eventColor(invitation.event_type);
          const Icon = EVENT_ICONS[invitation.event_type] ?? CalendarDaysIcon;
          const when = [
            dayLabel(invitation.event_date),
            invitation.event_time ? formatTime(invitation.event_time) : 'All day',
            invitation.location,
          ].filter(Boolean);

          return (
            <FormCard key={invitation.id}>
              {/* A colour rail rather than a full tinted card: it reads as
                  "needs attention" without shouting over the agenda below. */}
              <View className="flex-row">
                <View style={{ width: 4, backgroundColor: color }} />

                <View className="flex-1 p-4 gap-3">
                  {/* All of it opens the invitation: the whole description and
                      who is going were nowhere to be read (board 335). */}
                  <Pressable
                    onPress={() => router.push(`/schedule/invitation/${invitation.event_id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${[invitation.title, eventTypeLabel(invitation), ...when].join(', ')}, from ${invitation.inviter_name}. Open the invitation`}
                    className="gap-3 active:opacity-60"
                  >
                    <View className="flex-row items-start gap-3">
                      <View
                        className="w-10 h-10 rounded-xl items-center justify-center"
                        style={{ backgroundColor: softFill(color) }}
                      >
                        <Icon size={20} color={color} />
                      </View>

                      <View className="flex-1 min-w-0">
                        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                          {invitation.title}
                        </Text>
                        <Text className="text-muted-foreground text-meta">
                          {[eventTypeLabel(invitation), ...when].join(' · ')}
                        </Text>
                      </View>
                    </View>

                    {invitation.description ? (
                      <Text className="text-muted-foreground text-meta" numberOfLines={2}>
                        {invitation.description}
                      </Text>
                    ) : null}

                    <View className="flex-row items-center gap-2 pt-3 border-t border-border/40">
                      <PersonFace name={invitation.inviter_name} url={null} size={22} />
                      <Text className="text-muted-foreground text-meta flex-1" numberOfLines={1}>
                        {invitation.inviter_name} invited you
                        {invitation.going_count ? ` · ${invitation.going_count} going` : ''}
                      </Text>
                      <Text className="text-primary text-meta font-semibold">Details</Text>
                      <ChevronRightIcon size={16} className="text-primary" />
                    </View>
                  </Pressable>

                  <InvitationAnswer eventId={invitation.event_id} title={invitation.title} />
                </View>
              </View>
            </FormCard>
          );
        })}
      </View>
    </View>
  );
}

/** Said when an invitation is accepted, from its card or from its own page. */
export const GOING = 'You’re going. It’s on your calendar.';

/** One invitation's answer, on its card. */
function InvitationAnswer({ eventId, title }: { eventId: string; title: string }) {
  const respond = useRespondToEventInvitation();
  // Awaited, not callbacks handed to `mutate`: the card leaves the list on the
  // answer, and those go with it.
  const answer = async (accept: boolean): Promise<void> => {
    try {
      await respond.mutateAsync({ eventId, accept });
      if (accept) toast(GOING);
    } catch (err) {
      toastError('Couldn’t send your answer', err, () => void answer(accept));
    }
  };
  const declining = useDecline(`event:${eventId}`, () => answer(false));
  return declining.state ? (
    <DeclinedUndo what={title} state={declining.state} onUndo={declining.undo} />
  ) : (
    <AnswerButtons
      what={title}
      answering={respond.isPending ? 'accept' : null}
      onDecline={declining.start}
      onAccept={() => void answer(true)}
    />
  );
}
