import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { CalendarDaysIcon, CheckIcon, ClockIcon, MapPinIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useEventInvitations, useRespondToEventInvitation, useTheme } from '@/src/hooks';
import { eventColor, eventTypeLabel, formatTime, labelForDateKey, parseDateKey } from '@/src/lib/calendar';
import { ScreenHeader } from '@/components/ScreenHeader';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonAvatar } from '@/components/WorkspaceBits';
import { alertError, toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

cssInterop(CalendarDaysIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ClockIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(MapPinIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** How many faces lead the guest line; the rest are counted. */
const FACES = 5;

/**
 * "Carla, Ben, Ella and 1 other are going", from the yeses the server names
 * and how many there are in all. It may name fewer than it counts.
 */
function goingLine(count: number, names: string[]): string {
  if (count <= 0) return 'Nobody has said yes yet.';
  const shown = names.slice(0, 3);
  const rest = count - shown.length;
  if (shown.length === 0) return `${count} ${count === 1 ? 'person is' : 'people are'} going`;
  if (rest <= 0) {
    if (shown.length === 1) return `${shown[0]} is going`;
    return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]} are going`;
  }
  return `${shown.join(', ')} and ${rest} ${rest === 1 ? 'other' : 'others'} are going`;
}

/**
 * One invitation, opened (board 335).
 *
 * The card on Schedule could only be accepted or declined, with two lines of
 * the description and nothing about who else was going: the very things an
 * answer turns on. Drawn from the invitation itself, which the server sends
 * with the event's details and its yeses, so it works before you've answered
 * (the event isn't yours to read until then).
 */
export default function InvitationScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { invitations, isLoading, loadFailed, refetch } = useEventInvitations();
  const respond = useRespondToEventInvitation();
  const [answering, setAnswering] = useState<boolean | null>(null);
  const invitation = invitations.find((i) => i.event_id === eventId);

  if (!invitation) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-background">
        <ScreenHeader title="Invitation" />
        {isLoading || answering !== null ? (
          <ActivityIndicator className="mt-16" color={palette.primary} />
        ) : loadFailed ? (
          <LoadFailed what="this invitation" onRetry={() => void refetch()} />
        ) : (
          <View className="flex-1 items-center justify-center px-10 gap-2 pb-24">
            <Text className="text-foreground text-heading font-bold text-center">Nothing to answer here</Text>
            <Text className="text-muted-foreground text-meta text-center">
              It was answered already, or the organiser took it back.
            </Text>
          </View>
        )}
      </SafeAreaView>
    );
  }

  const color = eventColor(invitation.event_type);
  const going = invitation.going ?? [];
  const goingCount = invitation.going_count ?? going.length;
  const busy = answering !== null;
  const day = parseDateKey(invitation.event_date).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const near = labelForDateKey(invitation.event_date);

  const answer = (accept: boolean) => {
    setAnswering(accept);
    respond.mutate(
      { eventId: invitation.event_id, accept },
      {
        onSuccess: () => {
          if (accept) {
            toast('You’re going. It’s on your calendar.');
            router.replace(`/schedule/${invitation.event_id}`);
          } else {
            toast('Declined. We’ve told them.');
            router.back();
          }
        },
        onError: (err) => {
          setAnswering(null);
          alertError('Couldn’t send your answer', err);
        },
      },
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Invitation" />
      <ScrollView className="flex-1" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <View
          className="self-start rounded-md px-2 py-0.5 mt-2"
          style={{ backgroundColor: `${color}18` }}
        >
          <Text className="text-meta font-semibold" style={{ color }}>
            {eventTypeLabel(invitation)}
          </Text>
        </View>
        <Text className="text-foreground text-title font-bold mt-2.5" accessibilityRole="header">
          {invitation.title}
        </Text>

        <View className="mt-5 gap-3.5">
          <View className="flex-row items-center gap-3">
            <CalendarDaysIcon size={18} className="text-muted-foreground" />
            <Text className="text-foreground text-body flex-1">
              {near === 'Today' || near === 'Tomorrow' ? `${near}, ${day}` : day}
            </Text>
          </View>
          <View className="flex-row items-center gap-3">
            <ClockIcon size={18} className="text-muted-foreground" />
            <Text className="text-foreground text-body flex-1">
              {invitation.event_time ? formatTime(invitation.event_time) : 'All day'}
            </Text>
          </View>
          {invitation.location ? (
            <View className="flex-row items-center gap-3">
              <MapPinIcon size={18} className="text-muted-foreground" />
              <Text className="text-foreground text-body flex-1">{invitation.location}</Text>
            </View>
          ) : null}
        </View>

        {invitation.description ? (
          <Text className="text-foreground text-body leading-[22px] mt-5">{invitation.description}</Text>
        ) : null}

        <View className="mt-6 pt-5 border-t border-border/50 gap-5">
          <View className="flex-row items-center gap-3">
            <PersonAvatar name={invitation.inviter_name} size={36} />
            <View className="flex-1 min-w-0">
              <Text className="text-muted-foreground text-meta">Invited by</Text>
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {invitation.inviter_name}
              </Text>
            </View>
          </View>

          <View>
            <Text className="text-muted-foreground text-meta mb-2">Going</Text>
            {going.length > 0 ? (
              <View className="flex-row mb-2.5">
                {going.slice(0, FACES).map((guest, i) => (
                  <View key={`${guest.name}-${i}`} style={{ marginLeft: i === 0 ? 0 : -8 }}>
                    <PersonAvatar name={guest.name} url={guest.avatar_url} size={34} ring={palette.background} />
                  </View>
                ))}
                {goingCount > FACES ? (
                  <View
                    className="bg-muted items-center justify-center"
                    style={{ width: 34, height: 34, borderRadius: 17, marginLeft: -8, borderWidth: 2, borderColor: palette.background }}
                  >
                    <Text className="text-muted-foreground text-[12px] font-bold">+{goingCount - FACES}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            <Text className="text-foreground text-body">
              {goingLine(goingCount, going.map((g) => g.name.trim().split(/\s+/)[0] || g.name))}
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* The answer, at the bottom where a thumb is: the reason for being here. */}
      <SafeAreaView edges={['bottom']} className="border-t border-border/50 bg-background">
        <View className="flex-row gap-3 px-5 pt-3 pb-2">
          <Pressable
            onPress={() => answer(false)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy: answering === false }}
            className="flex-1 min-h-12 rounded-2xl items-center justify-center border border-border active:opacity-60"
            style={{ opacity: busy && answering !== false ? 0.5 : 1 }}
          >
            <Text className="text-foreground text-control font-bold">
              {answering === false ? 'Sending…' : 'Decline'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => answer(true)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy: answering === true }}
            className="flex-[1.4] min-h-12 rounded-2xl bg-action flex-row items-center justify-center gap-2 active:opacity-60"
            style={{ opacity: busy && answering !== true ? 0.5 : 1 }}
          >
            <CheckIcon size={17} className="text-action-foreground" />
            <Text className="text-action-foreground text-control font-bold">
              {answering === true ? 'Sending…' : 'Accept'}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </SafeAreaView>
  );
}
