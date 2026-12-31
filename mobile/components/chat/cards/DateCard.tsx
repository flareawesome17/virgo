import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { CalendarCheckIcon, CalendarXIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { router } from 'expo-router';
import {
  myPlanAnswer,
  planBadge,
  planTally,
  planWhenLine,
  type DatePlanCardContext,
} from '@/src/api';
import { Button } from '@/components/Button';
import { DateTile } from '@/components/DateTile';
import { useAnswerDate } from '@/src/hooks/useChatCards';
import { PALETTES } from '@/theme';
import { useTheme } from '@/src/hooks';
import { ChatAvatar } from '../ChatAvatar';
import { answerError, firstNameFor, joinNames, type ChatPeople } from './card-words';
import { CardFrame, CardGone, holdActions } from './CardFrame';
import type { CardProps } from './types';

for (const Icon of [CalendarCheckIcon, CalendarXIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const WIDTH = 288;
/** How many faces of who is going, before the count says the rest. */
const FACES = 4;

type Plan = NonNullable<DatePlanCardContext['plan']>;

/**
 * "3 going · Bea can't", and for the organiser "· 1 hasn't said". Two or
 * fewer who can't are named; more are counted.
 */
function tallyWords(plan: Plan, people: ChatPeople, organiser: boolean): { going: string | null; rest: string } {
  const { going, cant, waiting } = planTally(plan);
  const parts: string[] = [];
  if (cant.length > 0) {
    parts.push(
      cant.length <= 2 ? `${joinNames(cant.map((id) => firstNameFor(people, id)))} can't` : `${cant.length} can't`,
    );
  }
  if (organiser && waiting.length > 0) {
    parts.push(`${waiting.length} ${waiting.length === 1 ? "hasn't" : "haven't"} said`);
  }
  if (going.length > 0) return { going: `${going.length} going`, rest: parts.join(' · ') };
  if (plan.answers.length === 0) {
    return { going: null, rest: organiser ? 'Only on your Schedule' : 'No invites with it' };
  }
  return { going: null, rest: parts.join(' · ') || 'Nobody has answered yet' };
}

/**
 * A date planned in the chat: the day as a badge, what and when, and who is
 * coming. Somebody invited answers on the card — Going puts it on their
 * Schedule — and can change their mind. The organiser, and anyone the
 * organiser is not connected with (who was not invited), see the count.
 *
 * For the organiser and anyone going, the event itself is one press away
 * (board 388): it was on their Schedule, to be found by its day.
 */
export function DateCard({
  message,
  mine,
  senderName,
  meta,
  cardRef,
  onHold,
  pills,
  myId,
  people,
  autoLoadMedia,
  notify,
}: CardProps) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const answer = useAnswerDate(message.conversation_id);
  const plan = ((message.context ?? null) as DatePlanCardContext | null)?.plan;

  if (!plan) {
    const words = 'This date was removed.';
    return (
      <CardFrame ref={cardRef} mine={mine} senderName={senderName} meta={meta} width={WIDTH} onHold={onHold} pills={pills}>
        <View accessible accessibilityLabel={`Date. ${words} ${meta}`} {...holdActions(onHold)}>
          <CardGone words={words} />
        </View>
      </CardFrame>
    );
  }

  const badge = planBadge(plan.date);
  const when = planWhenLine(plan);
  const organiser = !!myId && plan.organiserId === myId;
  const mineAnswer = organiser ? null : myPlanAnswer(plan, myId);
  const { going } = planTally(plan);
  const tally = tallyWords(plan, people, organiser);
  const busyGoing = answer.isPending ? answer.variables?.going : undefined;

  const reply = (goingNow: boolean) => {
    if (answer.isPending) return;
    answer.mutate(
      { messageId: message.id, going: goingNow },
      { onError: (err) => notify(answerError(err)) },
    );
  };

  const summary = [
    'Date',
    plan.title,
    when,
    mineAnswer === 'accepted'
      ? "You're going"
      : mineAnswer === 'declined'
        ? "You can't go"
        : mineAnswer === 'pending'
          ? 'You are invited'
          : [tally.going, tally.rest].filter(Boolean).join(', '),
    meta,
  ].join('. ');

  return (
    <CardFrame ref={cardRef} mine={mine} senderName={senderName} meta={meta} width={WIDTH} onHold={onHold} pills={pills}>
      <View accessible accessibilityLabel={summary} {...holdActions(onHold)} className="flex-row items-center gap-3">
        <DateTile small={badge?.month ?? ''} large={badge?.day ?? ''} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-bold" numberOfLines={2}>
            {plan.title}
          </Text>
          <Text className="text-secondary-foreground text-meta" numberOfLines={2}>
            {when}
          </Text>
        </View>
      </View>

      {mineAnswer === 'pending' ? (
        <View className="mt-3 gap-2.5">
          {/* No on the left and yes on the right, as every pair in the app. */}
          <View className="flex-row gap-2">
            <Button
              tone="quiet"
              label="Can't go"
              accessibilityLabel={`Can't go to ${plan.title}`}
              busy={busyGoing === false && 'Saving…'}
              disabled={answer.isPending}
              onPress={() => reply(false)}
              onLongPress={onHold}
              className="flex-1"
            />
            <Button
              label="Going"
              accessibilityLabel={`Going to ${plan.title}`}
              busy={busyGoing === true && 'Saving…'}
              disabled={answer.isPending}
              onPress={() => reply(true)}
              onLongPress={onHold}
              className="flex-1"
            />
          </View>
          <Text className="text-muted-foreground text-meta">Going puts it on your Schedule</Text>
        </View>
      ) : mineAnswer === 'accepted' || mineAnswer === 'declined' ? (
        <View className="mt-3 pt-3 border-t border-border/40 flex-row items-center gap-2">
          {mineAnswer === 'accepted' ? (
            <CalendarCheckIcon size={16} className="text-success" />
          ) : (
            <CalendarXIcon size={16} className="text-muted-foreground" />
          )}
          <Text className="flex-1 text-foreground text-body font-semibold">
            {mineAnswer === 'accepted' ? "You're going" : "You can't go"}
          </Text>
          {answer.isPending ? (
            <ActivityIndicator size="small" color={palette.primary} />
          ) : (
            <Pressable
              onPress={() => reply(mineAnswer !== 'accepted')}
              onLongPress={onHold}
              delayLongPress={300}
              // One line of small text, 18 high: 44 to touch.
              hitSlop={13}
              accessibilityRole="button"
              accessibilityLabel={mineAnswer === 'accepted' ? "Change to can't go" : 'Change to going'}
              className="active:opacity-60"
            >
              <Text className="text-primary text-meta font-semibold">Change</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <View className="mt-3 pt-3 border-t border-border/40 flex-row items-center gap-2">
          {going.length > 0 ? (
            <View className="flex-row">
              {going.slice(0, FACES).map((id, i) => {
                const person = people.byId.get(id);
                return (
                  <View
                    key={id}
                    className="rounded-full border-2 border-card"
                    style={{ marginLeft: i === 0 ? 0 : -6 }}
                  >
                    <ChatAvatar
                      name={person?.name ?? '?'}
                      url={autoLoadMedia ? person?.avatar_url : null}
                      size={24}
                    />
                  </View>
                );
              })}
            </View>
          ) : null}
          <Text className="flex-1 text-secondary-foreground text-meta">
            {tally.going ? <Text className="text-foreground font-bold">{tally.going}</Text> : null}
            {tally.going && tally.rest ? ' · ' : null}
            {tally.rest}
          </Text>
        </View>
      )}

      {organiser || mineAnswer === 'accepted' ? (
        <Button
          tone="quiet"
          label="Open in Schedule"
          accessibilityLabel={`Open ${plan.title} in Schedule`}
          onPress={() => router.push(`/schedule/${plan.eventId}`)}
          onLongPress={onHold}
          className="mt-3"
        />
      ) : null}
    </CardFrame>
  );
}
