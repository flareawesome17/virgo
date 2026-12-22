import { View, Text, Pressable, Alert } from 'react-native';
import { router } from 'expo-router';
import { RemoteImage } from '@/components/RemoteImage';
import { useState } from 'react';
import {
  CalendarDaysIcon,
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  MailIcon,
  PackageIcon,
  PresentationIcon,
  ScissorsIcon,
  TagIcon,
  UserPlusIcon,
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
  useTheme,
  useUninviteFromEvent,
} from '@/src/hooks';
import {
  eventColor,
  eventTypeLabel,
  formatTime,
  labelForDateKey,
} from '@/src/lib/calendar';
import type { AttendeeStatus } from '@/src/api';
import { LoadFailed } from '@/components/LoadFailed';
import { alertError } from '@/src/lib/toast';
import { PALETTES, type Palette } from '@/theme';

cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UserPlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(UsersIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(XIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MailIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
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

const STATUS_TONE: Record<AttendeeStatus, keyof Palette> = {
  pending: 'mutedForeground',
  accepted: 'success',
  declined: 'destructive',
};

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase();
}

/** A face or its fallback. Shared by the picker and the roster. */
function PersonAvatar({
  name,
  avatarUrl,
  size = 34,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: number;
}) {
  if (avatarUrl) {
    return (
      <RemoteImage
        source={{ uri: avatarUrl }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  return (
    <View
      className="bg-primary/10"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text className="text-primary font-bold" style={{ fontSize: size * 0.35 }}>
        {initials(name)}
      </Text>
    </View>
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { friends, isLoading, loadFailed, refetch } = useFriends({
    status: 'accepted',
    limit: 100,
  });
  const invitable = friends.filter((f) => f.friend_user_id);

  if (isLoading) {
    return <Text className="text-muted-foreground text-meta">Loading…</Text>;
  }

  if (loadFailed) {
    // The empty branch tells you to go add friends. Wrong advice when the
    // request failed — it sends someone off to fix a problem they don't have.
    return <LoadFailed what="your collaborators" onRetry={() => refetch()} compact />;
  }

  if (invitable.length === 0) {
    return (
      // Not a link: leaving would close the event form and lose it. It used to
      // push a second set of tabs over the form, and named a "Network tab"
      // that no longer exists.
      <View className="bg-card rounded-2xl px-4 py-4">
        <Text className="text-muted-foreground text-meta">
          Invite people you are connected with. Connect with people from Connect › People, then come back.
        </Text>
      </View>
    );
  }

  const toggle = (id: string) =>
    onChange(
      selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id],
    );

  return (
    <View
      className="bg-card rounded-2xl overflow-hidden"
      style={{
        shadowColor: '#000',
        shadowOpacity: 0.03,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
        elevation: 2,
      }}
    >
      {invitable.map((friend, i) => {
        const id = friend.friend_user_id!;
        const already = disabledIds.includes(id);
        const isSelected = selected.includes(id);

        return (
          <Pressable
            key={friend.id}
            disabled={already}
            onPress={() => toggle(id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isSelected, disabled: already }}
            className="flex-row items-center gap-3 px-4 py-3 active:opacity-60"
            style={{
              opacity: already ? 0.45 : 1,
              ...(i < invitable.length - 1
                ? { borderBottomWidth: 1, borderBottomColor: palette.muted }
                : {}),
            }}
          >
            <PersonAvatar
              name={friend.friend_name}
              avatarUrl={friend.friend_avatar_url}
            />
            <Text className="text-foreground text-body font-semibold flex-1" numberOfLines={1}>
              {friend.friend_name}
            </Text>
            {already ? (
              <Text className="text-muted-foreground text-meta">Invited</Text>
            ) : (
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  borderWidth: 1.5,
                  borderColor: isSelected ? palette.action : palette.input,
                  backgroundColor: isSelected ? palette.action : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {/* className, not style={{color}}: cssInterop routes it to the
                    icon's color prop, and the style form does not typecheck. */}
                {isSelected && <CheckIcon size={12} className="text-action-foreground" />}
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { attendees } = useEventAttendees(eventId);
  const invite = useInviteToEvent();
  const uninvite = useUninviteFromEvent();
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
        onError: (err: any) =>
          alertError('Couldn’t send the invitations', err),
      },
    );
  };

  const remove = (userId: string, name: string) =>
    Alert.alert('Remove from event', `Withdraw ${name}’s invitation?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          uninvite.mutate(
            { eventId, userId },
            {
              onError: (err: Error) =>
                alertError("Couldn't remove them", err),
            },
          ),
      },
    ]);

  return (
    <View className="px-5 mt-5">
      <View className="flex-row items-center justify-between mb-3">
        <Text accessibilityRole="header" className="text-foreground text-control font-bold tracking-tight">
          Who’s coming
        </Text>
        {!readOnly && (
          <Pressable
            onPress={() => setPicking((open) => !open)}
            accessibilityRole="button"
            className="flex-row items-center gap-1 min-h-[44px] px-2 -mr-2 active:opacity-60"
          >
            <UserPlusIcon size={14} className="text-primary" />
            <Text className="text-primary text-body font-semibold">
              {picking ? 'Close' : 'Invite'}
            </Text>
          </Pressable>
        )}
      </View>

      {organiser && (
        <View className="bg-card rounded-2xl flex-row items-center gap-3 px-4 py-3 mb-2">
          <PersonAvatar name={organiser.name} avatarUrl={organiser.avatarUrl} />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
              {organiser.name}
            </Text>
            <Text className="text-muted-foreground text-meta mt-0.5">Organiser</Text>
          </View>
        </View>
      )}

      {attendees.length === 0 && !picking && readOnly ? null : attendees.length === 0 && !picking ? (
        <View className="bg-card rounded-2xl p-6 items-center gap-2">
          <UsersIcon size={18} className="text-muted-foreground" />
          <Text className="text-muted-foreground text-meta">Nobody invited yet</Text>
        </View>
      ) : attendees.length > 0 ? (
        <View
          className="bg-card rounded-2xl overflow-hidden"
          style={{
            shadowColor: '#000',
            shadowOpacity: 0.04,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }}
        >
          {attendees.map((person, i) => (
            <View
              key={person.id}
              className="flex-row items-center gap-3 px-4 py-3"
              style={
                i < attendees.length - 1
                  ? {
                      borderBottomWidth: 1,
                      borderBottomColor: palette.muted,
                    }
                  : undefined
              }
            >
              <PersonAvatar name={person.name} avatarUrl={person.avatar_url} />
              <View className="flex-1 min-w-0">
                <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                  {person.name}
                </Text>
                <Text style={{ color: palette[STATUS_TONE[person.status]], fontSize: 13, fontWeight: '600', marginTop: 1 }}>
                  {STATUS_LABEL[person.status]}
                </Text>
              </View>
              {!readOnly && (
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${person.name}`}
                  onPress={() => remove(person.user_id, person.name)}
                  className="w-11 h-11 -mr-2 items-center justify-center active:opacity-60"
                >
                  <XIcon size={16} className="text-muted-foreground" />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {picking && (
        <View className="mt-3">
          <InvitePeoplePicker
            selected={picked}
            onChange={setPicked}
            disabledIds={attendees.map((a) => a.user_id)}
          />
          <Pressable
            onPress={send}
            disabled={picked.length === 0 || invite.isPending}
            accessibilityRole="button"
            className={`mt-3 rounded-2xl py-3 items-center active:scale-[0.97] ${
              picked.length > 0 ? 'bg-action' : 'bg-muted'
            }`}
          >
            <Text
              className={`text-meta font-bold ${
                picked.length > 0 ? 'text-action-foreground' : 'text-muted-foreground'
              }`}
            >
              {invite.isPending
                ? 'Sending…'
                : `Send ${picked.length > 0 ? `${picked.length} ` : ''}invitation${picked.length === 1 ? '' : 's'}`}
            </Text>
          </Pressable>
        </View>
      )}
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
          <PersonAvatar name={person.name} avatarUrl={person.avatar_url} size={16} />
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { invitations, loadFailed, refetch } = useEventInvitations();
  const respond = useRespondToEventInvitation();
  /** Which one is mid-flight, so only its buttons go quiet. */
  const [answering, setAnswering] = useState<string | null>(null);

  // Nothing is the usual day, but a failed load is not nothing: it rendered
  // exactly like having no invitations, and an invitation with a date on it
  // went unseen.
  if (invitations.length === 0 && loadFailed) {
    return (
      <Pressable
        onPress={() => void refetch()}
        accessibilityRole="button"
        className="mx-5 mt-4 rounded-2xl bg-card px-4 py-3 active:opacity-60"
      >
        <Text className="text-muted-foreground text-meta">
          Couldn’t check for event invitations. <Text className="text-primary font-bold">Retry</Text>
        </Text>
      </Pressable>
    );
  }
  if (invitations.length === 0) return null;

  const answer = (eventId: string, accept: boolean) => {
    setAnswering(eventId);
    respond.mutate(
      { eventId, accept },
      {
        onError: (err: any) =>
          alertError('Couldn’t send your answer', err),
        onSettled: () => setAnswering(null),
      },
    );
  };

  return (
    <View className="px-5 mt-6">
      <View className="flex-row items-center gap-2 mb-3">
        <MailIcon size={15} className="text-primary" />
        <Text className="text-foreground text-control font-bold tracking-tight">
          Invitations
        </Text>
        <View className="bg-action rounded-full px-2 py-0.5 min-w-[20px] items-center">
          <Text className="text-action-foreground text-eyebrow font-bold">
            {invitations.length}
          </Text>
        </View>
      </View>

      <View className="gap-3">
        {invitations.map((invitation) => {
          const color = eventColor(invitation.event_type);
          const Icon = EVENT_ICONS[invitation.event_type] ?? CalendarDaysIcon;
          const busy = answering === invitation.event_id;

          return (
            <View
              key={invitation.id}
              className="bg-card rounded-2xl overflow-hidden"
              style={{
                shadowColor: '#000',
                shadowOpacity: 0.06,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: 4 },
                elevation: 4,
              }}
            >
              {/* A colour rail rather than a full tinted card: it reads as
                  "needs attention" without shouting over the agenda below. */}
              <View style={{ flexDirection: 'row' }}>
                <View style={{ width: 4, backgroundColor: color }} />

                <View className="flex-1 p-4">
                  {/* All of it opens the invitation: the whole description and
                      who is going were nowhere to be read (board 335). */}
                  <Pressable
                    onPress={() => router.push(`/schedule/invitation/${invitation.event_id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${invitation.title}, from ${invitation.inviter_name}. Open the invitation`}
                    className="active:opacity-60"
                  >
                  <View className="flex-row items-start gap-3">
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 12,
                        backgroundColor: `${color}18`,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Icon size={17} color={color} />
                    </View>

                    <View className="flex-1 min-w-0">
                      <Text
                        className="text-foreground text-body font-bold"
                        numberOfLines={1}
                      >
                        {invitation.title}
                      </Text>
                      <Text className="text-muted-foreground text-meta mt-1">
                        {labelForDateKey(invitation.event_date)}
                        {invitation.event_time
                          ? ` · ${formatTime(invitation.event_time)}`
                          : ' · All day'}
                        {invitation.location ? ` · ${invitation.location}` : ''}
                      </Text>
                    </View>

                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 6,
                        backgroundColor: `${color}18`,
                      }}
                    >
                      <Text className="text-meta font-semibold" style={{ color }}>
                        {eventTypeLabel(invitation)}
                      </Text>
                    </View>
                  </View>

                  {invitation.description ? (
                    <Text
                      className="text-muted-foreground text-meta mt-2.5 leading-5"
                      numberOfLines={2}
                    >
                      {invitation.description}
                    </Text>
                  ) : null}

                  <View
                    className="flex-row items-center gap-2 mt-3 pt-3"
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: palette.muted,
                    }}
                  >
                    <PersonAvatar name={invitation.inviter_name} size={22} />
                    <Text
                      className="text-muted-foreground text-meta flex-1"
                      numberOfLines={1}
                    >
                      {invitation.inviter_name} invited you
                      {invitation.going_count ? ` · ${invitation.going_count} going` : ''}
                    </Text>
                    <Text className="text-primary text-meta font-semibold">Details</Text>
                    <ChevronRightIcon size={15} className="text-primary" />
                  </View>
                  </Pressable>

                  <View className="flex-row gap-2 mt-3">
                    <Pressable
                      onPress={() => answer(invitation.event_id, false)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`Decline ${invitation.title}`}
                      className="flex-1 rounded-xl py-3 items-center justify-center active:scale-[0.97]"
                      style={{
                        borderWidth: 1,
                        borderColor: palette.border,
                        opacity: busy ? 0.5 : 1,
                      }}
                    >
                      <Text className="text-foreground text-meta font-bold">
                        Decline
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => answer(invitation.event_id, true)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`Accept ${invitation.title}`}
                      className="flex-[1.4] bg-action rounded-xl py-3 flex-row items-center justify-center gap-1.5 active:scale-[0.97]"
                      style={{ opacity: busy ? 0.5 : 1 }}
                    >
                      <CheckIcon size={14} className="text-action-foreground" />
                      <Text className="text-action-foreground text-meta font-bold">
                        {busy ? 'Sending…' : 'Accept'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}
