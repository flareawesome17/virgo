import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useNavigation } from 'expo-router';
import { useState } from 'react';
import { useAnswerEnquiry, useHireEnquiries, useTheme } from '@/src/hooks';
import type { HireEnquiry } from '@/src/api';
import {
  BriefcaseIcon, CalendarIcon, EllipsisIcon, MessageCircleIcon, BanknoteIcon, ChevronRightIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { IconButton, TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { Pill } from '@/components/WorkspaceBits';
import { AnswerButtons } from '@/components/connect/AnswerButtons';
import { DeclinedUndo, useDecline } from '@/components/connect/Declining';
import { shortDate } from '@/src/lib/dates';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

for (const Icon of [BriefcaseIcon, CalendarIcon, BanknoteIcon, ChevronRightIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Hire enquiries, both directions.
 *
 * Accepting is the moment two strangers become collaborators, so it says so —
 * and drops you into the chat rather than leaving you to find it.
 */
export default function EnquiriesScreen() {
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { received, sent, isLoading, loadFailed, refetch } = useHireEnquiries();
  const [refreshing, setRefreshing] = useState(false);
  /** The received enquiry whose More menu is open. */
  const [safetyFor, setSafetyFor] = useState<HireEnquiry | null>(null);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Hire enquiries" />

      {isLoading && received.length === 0 && sent.length === 0 ? (
        <CardListSkeleton count={3} />
      ) : loadFailed && received.length === 0 && sent.length === 0 ? (
        <LoadFailed what="your enquiries" onRetry={() => refetch()} />
      ) : received.length === 0 && sent.length === 0 ? (
        <View className="flex-1 justify-center">
          <EmptyState
            icon={BriefcaseIcon}
            title="No enquiries yet"
            body="Publish your profile so people who find you on virgo.ph can send you work. Enquiries you send land here too."
            action={{
              label: 'Set up my public profile',
              onPress: () => router.push('/settings/public-profile'),
            }}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: PAGE_MARGIN,
            paddingTop: CARD_GAP,
            paddingBottom: pageBottom,
            gap: SECTION_GAP,
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
          }
        >
          {received.length > 0 && (
            <View className="gap-2.5">
              <SectionHeading>Sent to you</SectionHeading>
              <View className="gap-4">
                {received.map((enquiry) => (
                  <EnquiryCard
                    key={enquiry.id}
                    enquiry={enquiry}
                    onMore={() => setSafetyFor(enquiry)}
                  />
                ))}
              </View>
            </View>
          )}

          {sent.length > 0 && (
            <View className="gap-2.5">
              <SectionHeading>You sent</SectionHeading>
              <View className="gap-4">
                {sent.map((enquiry) => (
                  <EnquiryCard key={enquiry.id} enquiry={enquiry} />
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      )}

      {/* By enquiry: it names the sender and carries no account id. A block
          declines it if it was still waiting, and the refreshed list drops it. */}
      <PersonSafetySheet
        visible={!!safetyFor}
        onClose={() => setSafetyFor(null)}
        name={safetyFor?.personName ?? ''}
        target={safetyFor ? { enquiryId: safetyFor.id } : null}
        source="enquiries"
      />
    </SafeAreaView>
  );
}

function EnquiryCard({
  enquiry,
  onMore,
}: {
  enquiry: HireEnquiry;
  /** Report or block the sender. Offered on received enquiries only. */
  onMore?: () => void;
}) {
  const answer = useAnswerEnquiry();
  const [accepting, setAccepting] = useState(false);

  const isIncoming = enquiry.direction === 'received';
  const waiting = enquiry.status === 'new';

  const navigation = useNavigation();
  // Awaited, not callbacks handed to `mutate`: a Decline is sent five seconds
  // later, and this page may have been left by then.
  const respond = async (accept: boolean) => {
    if (accept) setAccepting(true);
    try {
      const result = await answer.mutateAsync({ id: enquiry.id, accept });
      if (accept && result.conversationId && navigation.isFocused()) {
        router.push(`/chat/${result.conversationId}`);
      }
    } catch (error) {
      toastError(
        accept ? "Couldn't accept the enquiry" : "Couldn't decline the enquiry",
        error,
        () => void respond(accept),
      );
    } finally {
      if (accept) setAccepting(false);
    }
  };
  // Decline waits with Undo, as it does on the People tab.
  const declining = useDecline(`enquiry:${enquiry.id}`, () => respond(false));
  // Their name opens their profile, where there is one to open.
  const openSender = enquiry.personHandle ? () => router.push(`/u/${enquiry.personHandle}`) : undefined;

  const details = [
    enquiry.roleWanted ? { icon: BriefcaseIcon, text: enquiry.roleWanted } : null,
    enquiry.eventDate ? { icon: CalendarIcon, text: shortDate(enquiry.eventDate) } : null,
    enquiry.budget ? { icon: BanknoteIcon, text: enquiry.budget } : null,
  ].filter(Boolean) as { icon: typeof BriefcaseIcon; text: string }[];

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <View className="flex-row items-start gap-3">
          <Pressable
            onPress={openSender}
            disabled={!openSender}
            accessibilityRole={openSender ? 'button' : undefined}
            accessibilityLabel={openSender ? `See ${enquiry.personName}'s profile` : undefined}
            className="flex-1 min-w-0 min-h-[44px] flex-row items-start gap-3 active:opacity-60"
          >
            <PersonFace url={enquiry.personAvatarUrl} name={enquiry.personName} size={44} />
            <View className="flex-1 min-w-0">
              <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
                {enquiry.personName}
              </Text>
              <Text className="text-muted-foreground text-meta">
                {isIncoming ? 'Wants to hire you' : 'Your enquiry'}
              </Text>
              {openSender ? (
                <View className="flex-row items-center gap-0.5">
                  <Text className="text-primary text-meta font-semibold">See profile</Text>
                  <ChevronRightIcon size={14} className="text-primary" />
                </View>
              ) : null}
            </View>
          </Pressable>
          <View className="flex-row items-start">
            <View className="pt-0.5">
              {/* Waiting on you, or on them: as a booking's label has it. */}
              <Pill
                tone={
                  enquiry.status === 'accepted' ? 'success'
                    : waiting && isIncoming ? 'warning' : 'muted'
                }
              >
                {enquiry.status === 'new' ? 'Waiting'
                  : enquiry.status === 'accepted' ? 'Accepted' : 'Declined'}
              </Pill>
            </View>
            {/* Only on what you received: an enquiry is a stranger's message in
                your inbox, and this is the way to say so or shut it out. */}
            {isIncoming && onMore && (
              <IconButton
                icon={EllipsisIcon}
                tone="muted"
                label={`More options for ${enquiry.personName}`}
                accessibilityHint="Opens report and block options"
                onPress={onMore}
                className="-mt-3 -mr-3"
              />
            )}
          </View>
        </View>

        {details.length > 0 && (
          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
            {details.map(({ icon: Icon, text }) => (
              <View key={text} className="flex-row items-center gap-1">
                <Icon size={14} className="text-muted-foreground" />
                <Text className="text-muted-foreground text-meta">{text}</Text>
              </View>
            ))}
          </View>
        )}

        <View className="bg-background rounded-[14px] px-3.5 py-3">
          <Text className="text-foreground text-meta">{enquiry.message}</Text>
        </View>

        {isIncoming && waiting && declining.state && (
          <DeclinedUndo
            what={`${enquiry.personName}'s enquiry`}
            // It stays in this list, marked Declined.
            line="Declined. It’s sent in a moment."
            state={declining.state}
            onUndo={declining.undo}
          />
        )}
        {isIncoming && waiting && !declining.state && (
          <AnswerButtons
            what={`${enquiry.personName}'s enquiry`}
            answering={accepting ? 'accept' : null}
            onDecline={declining.start}
            onAccept={() => void respond(true)}
          />
        )}

        {enquiry.status === 'accepted' && enquiry.conversationId && (
          <TextButton
            small
            icon={MessageCircleIcon}
            label="Open chat"
            accessibilityLabel={`Open the chat with ${enquiry.personName}`}
            onPress={() => router.push(`/chat/${enquiry.conversationId}`)}
            className="self-start -my-2"
          />
        )}

        {/* Declining is silent to the sender, so their own list is the only place
            it is ever reported. */}
        {!isIncoming && waiting && (
          <Text className="text-muted-foreground text-meta">
            Waiting for {enquiry.personName.split(' ')[0]} to answer.
          </Text>
        )}
      </View>
    </FormCard>
  );
}
