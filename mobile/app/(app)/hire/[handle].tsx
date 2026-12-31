import { View, Text, ScrollView, Alert } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { hireDrafts } from '@/src/lib/hire-draft';
import { useHireEnquiries, usePublicProfile, useSendEnquiry } from '@/src/hooks';
import { UserSearchIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { DetailFallback } from '@/components/DetailFallback';
import { EmptyState } from '@/components/EmptyState';
import {
  ChoiceChip,
  ChoiceChips,
  FormCard,
  FormField,
  FormFooter,
  FormHint,
  FormInput,
  FormLabel,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { PersonFace } from '@/components/PersonFace';
import { goBackOr } from '@/components/ScreenHeader';
import { dateToKey, parseDateKey } from '@/src/lib/calendar';
import { shortDate } from '@/src/lib/dates';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { errorLine } from '@/src/lib/say-error';

/** "a photographer", "an editor". */
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

/**
 * Who the enquiry is going to, at the top of the form and of the "already
 * asked" page alike.
 */
function PersonCard({
  avatarUrl,
  name,
  about,
}: {
  avatarUrl: string | null | undefined;
  name: string;
  /** Their title or roles, then where they are. */
  about: string;
}) {
  return (
    <FormCard>
      <View className="flex-row items-center gap-3 p-4">
        <PersonFace name={name} url={avatarUrl} size={48} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {name}
          </Text>
          {about ? (
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {about}
            </Text>
          ) : null}
        </View>
      </View>
    </FormCard>
  );
}

/**
 * Sending a hire enquiry.
 *
 * Reached from a post's Hire, from Nearby and from a `virgo.ph/@handle` deep
 * link. Sending needs an account, which is why this lives inside the
 * authenticated stack rather than on the public page.
 */
export default function HireScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const send = useSendEnquiry();
  const pageBottom = usePageBottom();

  // The same query, and so the same cache entry, as the profile this is
  // opened from: arriving here from it costs no second fetch.
  const profile = usePublicProfile(handle);
  const hire = useHireEnquiries();
  // Asking again, after already asking about another job, is your call.
  const [askAgain, setAskAgain] = useState(false);

  // What was written last time, if its send did not go through.
  const [draft] = useState(() => hireDrafts.get(handle));
  const [message, setMessage] = useState(draft?.message ?? '');
  const [roleWanted, setRoleWanted] = useState<string | null>(draft?.roleWanted ?? null);
  const [eventDate, setEventDate] = useState(draft?.eventDate ?? '');
  const [budget, setBudget] = useState(draft?.budget ?? '');
  // X, Back and the swipe ask before a written brief is thrown away (board 326).
  const { allowLeave } = useDiscardGuard({ message, roleWanted, eventDate, budget });

  // A failed load is not a missing profile: saying "not found" to somebody
  // on a bad connection sends them away from a person who is right there.
  if (profile.isLoading || (!profile.notFound && profile.loadFailed)) {
    return (
      <DetailFallback
        form
        title="Send an enquiry"
        what="this profile"
        gone="This profile is private, or the handle has changed."
        icon={UserSearchIcon}
        error={profile.error}
        failed={profile.loadFailed}
        onRetry={() => void profile.refetch()}
      />
    );
  }

  if (profile.notFound || !profile.profile) {
    return (
      <InsetFrame edges={['top']}>
        <FormHeader title="Send an enquiry" />
        <View className="flex-1 justify-center pb-12">
          <EmptyState
            icon={UserSearchIcon}
            title="Profile not found"
            body="This profile is private, or the handle has changed."
            action={{ label: 'Go back', onPress: () => goBackOr() }}
          />
        </View>
      </InsetFrame>
    );
  }

  const person = profile.profile;
  const firstName = person.displayName.split(' ')[0];
  const about = [person.title || person.roles.join(', '), person.location].filter(Boolean).join(' · ');
  const tooShort = message.trim().length < 10;
  /*
   * One you sent that they have not answered. The form never knew, so a
   * second tap on Hire — from Nearby, then from their profile — sent the same
   * person the same enquiry twice.
   */
  const waiting = hire.sent.find(
    (e) =>
      e.status === 'new' &&
      !!e.personHandle &&
      e.personHandle.toLowerCase() === String(handle).replace(/^@/, '').toLowerCase(),
  );

  /*
   * Sent on the tap. The enquiry is in your sent list at once and this form
   * gives way to that list; it used to sit with a spinner until the server
   * answered, then put up an alert to say what the list already shows.
   *
   * The brief is kept until the server has it. If the send fails, the enquiry
   * leaves the list again, and the way back to this form has everything that
   * was written still in it.
   *
   * The promise, not mutate's own callbacks: this screen is gone by the time
   * the server answers, and those are dropped with the component.
   */
  const onSubmit = () => {
    const to = String(handle);
    hireDrafts.keep(to, { message, roleWanted, eventDate, budget });
    send
      .mutateAsync({
        handle: to,
        message: message.trim(),
        roleWanted: roleWanted ?? undefined,
        eventDate: eventDate || undefined,
        budget: budget.trim() || undefined,
        to: { name: person.displayName, avatarUrl: person.avatarUrl },
      })
      .then(() => hireDrafts.clear(to))
      .catch((error: unknown) =>
        Alert.alert(
          `Your enquiry to ${firstName} was not sent`,
          `${errorLine(error)} What you wrote has been kept.`,
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open it again', onPress: () => router.push(`/hire/${to}`) },
          ],
        ),
      );
    allowLeave();
    router.replace('/friends/enquiries');
  };

  if (waiting && !askAgain) {
    return (
      <InsetFrame edges={['top']}>
        <FormHeader title="Send an enquiry" />
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: pageBottom, gap: CARD_GAP }}
        >
          <PersonCard avatarUrl={person.avatarUrl} name={person.displayName} about={about} />

          {/* The one dark card on the page: it is the answer to "did it send?". */}
          <View className="rounded-[20px] bg-foreground p-4 gap-1.5">
            <Text className="text-background/70 text-meta font-semibold">
              Sent {shortDate(waiting.createdAt)}
              {waiting.roleWanted ? `, for ${article(waiting.roleWanted)} ${waiting.roleWanted}` : ''}
            </Text>
            <Text accessibilityRole="header" className="text-background text-heading font-bold">
              You’ve already asked {firstName}
            </Text>
            <Text className="text-background/90 text-body">
              They haven’t answered yet. You’ll hear when they do, and a chat opens if they accept.
            </Text>
          </View>

          <View className="rounded-[14px] bg-muted p-4 gap-1">
            <Text className="text-muted-foreground text-meta font-semibold">
              What you sent
            </Text>
            <Text
              className="text-secondary-foreground text-body italic"
              numberOfLines={4}
            >
              {waiting.message}
            </Text>
          </View>

          <View className="gap-2 mt-1">
            <Button label="See your enquiries" onPress={() => router.replace('/friends/enquiries')} />
            <Button tone="quiet" label="Ask about a different job" onPress={() => setAskAgain(true)} />
          </View>
        </ScrollView>
      </InsetFrame>
    );
  }

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="Send an enquiry" />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <PersonCard avatarUrl={person.avatarUrl} name={person.displayName} about={about} />

          {person.roles.length > 0 && (
            <FormField label="What do you need?">
              <ChoiceChips>
                {person.roles.map((role) => {
                  const isOn = roleWanted === role;
                  return (
                    <ChoiceChip
                      key={role}
                      label={role}
                      selected={isOn}
                      // A second tap takes it back: naming a role is optional.
                      onPress={() => setRoleWanted(isOn ? null : role)}
                    />
                  );
                })}
              </ChoiceChips>
            </FormField>
          )}

          <FormCard>
            {/* The picker, not typed text: an impossible date reached the
                server as a 500, and one already gone by was accepted. */}
            <DateTimeField
              row
              first
              label="When"
              mode="date"
              value={eventDate ? parseDateKey(eventDate) : null}
              minimumDate={new Date()}
              emptyLabel="Optional"
              clearable
              onChange={(picked) => setEventDate(picked ? dateToKey(picked) : '')}
            />
          </FormCard>

          <FormField label="Budget" optional>
            <FormInput
              value={budget}
              onChangeText={setBudget}
              placeholder="25,000"
              maxLength={60}
              returnKeyType="done"
              accessibilityLabel="Budget in pesos, optional"
              lead={<Text className="text-muted-foreground text-control font-semibold">₱</Text>}
            />
          </FormField>

          <View className="gap-2">
            <View className="flex-row items-baseline justify-between">
              <FormLabel>The brief</FormLabel>
              {!tooShort ? (
                <Text className="text-muted-foreground text-meta">
                  {message.length.toLocaleString('en-US')} of 2,000
                </Text>
              ) : null}
            </View>
            <FormInput
              value={message}
              onChangeText={setMessage}
              placeholder={`Hi ${firstName}, the job is…`}
              multiline
              minHeight={118}
              maxLength={2000}
              accessibilityLabel="The brief"
            />
            {/* What to put in it, under the box rather than in the example,
                which now reads as the start of your own message. */}
            <FormHint>
              {tooShort
                ? 'What the job is, where, and about how long you need them. A blank enquiry rarely gets a reply.'
                : 'What the job is, where, and about how long you need them.'}
            </FormHint>
          </View>
        </KeyboardScroll>

        <FormFooter
          label={send.isPending ? 'Sending…' : 'Send enquiry'}
          onPress={onSubmit}
          disabled={tooShort}
          busy={send.isPending}
          note="Accepting connects you both and opens a chat"
        />
      </KeyboardFrame>
    </InsetFrame>
  );
}
