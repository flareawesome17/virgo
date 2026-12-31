import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useState } from 'react';
import { CalendarDaysIcon, ClockIcon, MailOpenIcon, MapPinIcon, type LucideIcon } from 'lucide-react-native';
import { useEventInvitations, useRespondToEventInvitation, useTheme } from '@/src/hooks';
import type { EventInvitation } from '@/src/api';
import { eventColor, eventTypeLabel, formatTime } from '@/src/lib/calendar';
import { dayLabel, shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { DeclinedUndo, useDecline } from '@/components/connect/Declining';
import { GOING } from '@/components/EventInvites';
import { DetailFallback } from '@/components/DetailFallback';
import { EmptyState } from '@/components/EmptyState';
import { PersonFace } from '@/components/PersonFace';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { PersonAvatar } from '@/components/WorkspaceBits';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** Where Back goes when a notification opened this with nothing behind it. */
const SCHEDULE = '/(app)/(tabs)/schedule';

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

/** The day, the hour, the place: a line each. */
function Fact({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  const { isDark } = useTheme();
  return (
    <View className="flex-row items-center gap-3">
      <Icon size={20} color={(isDark ? PALETTES.dark : PALETTES.light).secondaryForeground} />
      <Text className="text-foreground text-body flex-1">{children}</Text>
    </View>
  );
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
  const insets = useSafeAreaInsets();
  const { invitations, isLoading, error, loadFailed, refetch } = useEventInvitations();
  const respond = useRespondToEventInvitation();
  // The answer on its way, with the invitation it is for: that leaves the list
  // on the tap, and the page it is read on went with it.
  const [sent, setSent] = useState<{ accept: boolean; invitation: EventInvitation } | null>(null);
  const invitation = invitations.find((i) => i.event_id === eventId) ?? sent?.invitation;
  const navigation = useNavigation();

  // Awaited, not callbacks handed to `mutate`: a Decline goes five seconds
  // later, and this page may have been left by then.
  const answer = async (accept: boolean): Promise<void> => {
    if (!invitation) return;
    setSent({ accept, invitation });
    try {
      await respond.mutateAsync({ eventId: invitation.event_id, accept });
      if (accept) toast(GOING);
      if (!navigation.isFocused()) return;
      if (accept) router.replace(`/schedule/${invitation.event_id}`);
      else goBackOr(SCHEDULE);
    } catch (err) {
      setSent(null);
      toastError('Couldn’t send your answer', err, () => void answer(accept));
    }
  };
  // The card on Schedule holds it by the same key: declined in one, it reads
  // so in the other.
  const declining = useDecline(`event:${eventId}`, () => answer(false));

  if (!invitation && (isLoading || loadFailed)) {
    return (
      <DetailFallback
        title="Invitation"
        what="this invitation"
        gone="It was answered already, or the organiser took it back."
        icon={MailOpenIcon}
        fallback={SCHEDULE}
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  // The list is here and this is not in it: no error says so.
  if (!invitation) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-background">
        <ScreenHeader title="Invitation" onBack={() => goBackOr(SCHEDULE)} />
        <View className="flex-1 justify-center pb-12">
          <EmptyState
            icon={MailOpenIcon}
            title="Nothing to answer here"
            body="It was answered already, or the organiser took it back."
            action={{ label: 'Go back', onPress: () => goBackOr(SCHEDULE) }}
          />
        </View>
      </SafeAreaView>
    );
  }

  const going = invitation.going ?? [];
  const goingCount = invitation.going_count ?? going.length;
  const day = shortDate(invitation.event_date);
  const near = dayLabel(invitation.event_date);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Invitation" onBack={() => goBackOr(SCHEDULE)} />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 8, paddingBottom: 32, gap: SECTION_GAP }}
      >
        <View className="gap-1.5">
          {/* The type's colour, once, as a dot: as on the event it becomes. */}
          <View className="flex-row items-center gap-1.5">
            <View className="w-2 h-2 rounded-full" style={{ backgroundColor: eventColor(invitation.event_type) }} />
            <Text className="flex-1 text-secondary-foreground text-body">{eventTypeLabel(invitation)}</Text>
          </View>
          <Text className="text-foreground text-title font-bold tracking-tight" accessibilityRole="header">
            {invitation.title}
          </Text>
        </View>

        <View className="gap-3">
          <Fact icon={CalendarDaysIcon}>{near === day ? day : `${near}, ${day}`}</Fact>
          <Fact icon={ClockIcon}>{invitation.event_time ? formatTime(invitation.event_time) : 'All day'}</Fact>
          {invitation.location ? <Fact icon={MapPinIcon}>{invitation.location}</Fact> : null}
        </View>

        {invitation.description ? (
          <Text className="text-foreground text-body">{invitation.description}</Text>
        ) : null}

        <View className="pt-5 border-t border-border/40 gap-5">
          <View className="flex-row items-center gap-3">
            <PersonFace name={invitation.inviter_name} url={null} size={36} />
            <View className="flex-1 min-w-0">
              <Text className="text-muted-foreground text-meta">Invited by</Text>
              <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                {invitation.inviter_name}
              </Text>
            </View>
          </View>

          <View className="gap-2">
            <SectionHeading quiet>Going</SectionHeading>
            {going.length > 0 ? (
              // The line under them says who they are.
              <View
                className="flex-row"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {going.slice(0, FACES).map((guest, i) => (
                  <View key={`${guest.name}-${i}`} style={{ marginLeft: i === 0 ? 0 : -8 }}>
                    <PersonAvatar name={guest.name} url={guest.avatar_url} size={34} ring={palette.background} />
                  </View>
                ))}
                {goingCount > FACES ? (
                  <View
                    className="bg-muted rounded-full border-2 border-background items-center justify-center"
                    style={{ width: 34, height: 34, marginLeft: -8 }}
                  >
                    <Text
                      // Sized to its circle, which does not grow with the system's text.
                      allowFontScaling={false}
                      className="text-muted-foreground text-meta font-bold"
                    >
                      +{goingCount - FACES}
                    </Text>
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
      <View
        className="px-5 pt-3 bg-background border-t border-border/40"
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
      >
        {declining.state ? (
          <DeclinedUndo
            what={invitation.title}
            line="Declined. We’ll tell them in a moment."
            state={declining.state}
            onUndo={declining.undo}
          />
        ) : (
          <AnswerButtons
            size="lg"
            what={invitation.title}
            answering={sent ? (sent.accept ? 'accept' : 'decline') : null}
            onDecline={declining.start}
            onAccept={() => void answer(true)}
          />
        )}
      </View>
    </SafeAreaView>
  );
}
