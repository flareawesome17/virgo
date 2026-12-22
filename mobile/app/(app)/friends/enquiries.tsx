import {
  View, Text, ScrollView, Pressable, RefreshControl, Alert, ActivityIndicator,
} from 'react-native';
import { RemoteImage } from '@/components/RemoteImage';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useState } from 'react';
import { useAnswerEnquiry, useHireEnquiries, useTheme } from '@/src/hooks';
import type { HireEnquiry } from '@/src/api';
import {
  BriefcaseIcon, CalendarIcon, CheckIcon,
  EllipsisIcon, MessageCircleIcon, BanknoteIcon, XIcon, ChevronRightIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { PLACEHOLDER_IMAGE } from '@/src/lib/placeholder';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';
import { profileActionMessage } from '@/src/lib/profile-media';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PALETTES } from '@/theme';
import { DeclinedUndo, useDelayedDecline } from '@/components/connect/PeopleView';

for (const Icon of [
  BriefcaseIcon, CalendarIcon, CheckIcon,
  EllipsisIcon, MessageCircleIcon, BanknoteIcon, XIcon, ChevronRightIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** "Sat 14 Nov" — a job date is a day, and the year is usually noise. */
function readableDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
}

/**
 * Hire enquiries, both directions.
 *
 * Accepting is the moment two strangers become collaborators, so it says so —
 * and drops you into the chat rather than leaving you to find it.
 */
export default function EnquiriesScreen() {
  const insets = useSafeAreaInsets();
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
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={palette.primary} />
        </View>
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
          contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40, gap: 20 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
          }
        >
          {received.length > 0 && (
            <View className="gap-2.5">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px]">
                Sent to you
              </Text>
              {received.map((enquiry) => (
                <EnquiryCard
                  key={enquiry.id}
                  enquiry={enquiry}
                  onMore={() => setSafetyFor(enquiry)}
                />
              ))}
            </View>
          )}

          {sent.length > 0 && (
            <View className="gap-2.5">
              <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px]">
                You sent
              </Text>
              {sent.map((enquiry) => (
                <EnquiryCard key={enquiry.id} enquiry={enquiry} />
              ))}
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [acting, setActing] = useState<'accept' | 'decline' | null>(null);

  const isIncoming = enquiry.direction === 'received';
  const waiting = enquiry.status === 'new';

  const respond = (accept: boolean) => {
    setActing(accept ? 'accept' : 'decline');
    answer.mutate(
      { id: enquiry.id, accept },
      {
        onSuccess: (result) => {
          if (accept && result.conversationId) {
            router.push(`/chat/${result.conversationId}`);
          }
        },
        // The server's own text is written for the API; this says what
        // happened in words for the person holding the phone.
        onError: (error) =>
          Alert.alert(
            accept ? "Couldn't accept the enquiry" : "Couldn't decline the enquiry",
            profileActionMessage(error, 'enquiry'),
          ),
        onSettled: () => {
          setActing(null);
          if (!accept) declining.settle();
        },
      },
    );
  };
  // Decline waits with Undo, as it does on the People tab (board 325).
  const declining = useDelayedDecline(() => respond(false));
  // Their name opens their profile, where there is one to open.
  const openSender = enquiry.personHandle ? () => router.push(`/u/${enquiry.personHandle}`) : undefined;

  const statusColor =
    enquiry.status === 'accepted' ? palette.success
      : enquiry.status === 'declined' ? palette.mutedForeground
        : palette.primary;

  return (
    <View className="bg-card rounded-2xl p-4 gap-3">
      <View className="flex-row items-start gap-3">
        <Pressable
          onPress={openSender}
          disabled={!openSender}
          accessibilityRole={openSender ? 'button' : undefined}
          accessibilityLabel={openSender ? `See ${enquiry.personName}'s profile` : undefined}
          className="flex-1 min-w-0 flex-row items-start gap-3 active:opacity-60"
        >
        <RemoteImage
          source={{ uri: enquiry.personAvatarUrl ?? PLACEHOLDER_IMAGE }}
          style={{ width: 40, height: 40, borderRadius: 20 }}
        />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {enquiry.personName}
            <Text className="text-muted-foreground font-normal">
              {isIncoming ? ' wants to hire you' : ' · your enquiry'}
            </Text>
          </Text>
          {openSender ? (
            <View className="flex-row items-center gap-0.5 mt-0.5">
              <Text className="text-primary text-meta font-semibold">See profile</Text>
              <ChevronRightIcon size={14} className="text-primary" />
            </View>
          ) : null}
          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 mt-1">
            {enquiry.roleWanted && (
              <View className="flex-row items-center gap-1">
                <BriefcaseIcon size={11} className="text-muted-foreground" />
                <Text className="text-muted-foreground text-meta">{enquiry.roleWanted}</Text>
              </View>
            )}
            {enquiry.eventDate && (
              <View className="flex-row items-center gap-1">
                <CalendarIcon size={11} className="text-muted-foreground" />
                <Text className="text-muted-foreground text-meta">
                  {readableDate(enquiry.eventDate)}
                </Text>
              </View>
            )}
            {enquiry.budget && (
              <View className="flex-row items-center gap-1">
                <BanknoteIcon size={11} className="text-muted-foreground" />
                <Text className="text-muted-foreground text-meta">{enquiry.budget}</Text>
              </View>
            )}
          </View>
        </View>
        </Pressable>
        <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: `${statusColor}20` }}>
          <Text className="text-meta font-semibold" style={{ color: statusColor }}>
            {enquiry.status === 'new' ? 'Waiting'
              : enquiry.status === 'accepted' ? 'Accepted' : 'Declined'}
          </Text>
        </View>
        {/* Only on what you received: an enquiry is a stranger's message in
            your inbox, and this is the way to say so or shut it out. */}
        {isIncoming && onMore && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`More options for ${enquiry.personName}`}
            onPress={onMore}
            className="w-11 h-11 -mt-2 -mr-2 items-center justify-center active:opacity-60"
          >
            <EllipsisIcon size={16} className="text-muted-foreground" />
          </Pressable>
        )}
      </View>

      <View className="bg-background rounded-xl p-3">
        <Text className="text-foreground text-meta leading-5">{enquiry.message}</Text>
      </View>

      {isIncoming && waiting && declining.waiting && (
        <DeclinedUndo name={enquiry.personName} onUndo={declining.undo} />
      )}
      {/* Decline on the left and Accept on the right, as on the People tab. */}
      {isIncoming && waiting && !declining.waiting && (
        <View className="flex-row items-center gap-2">
          <Pressable
            className="flex-1 rounded-xl min-h-[44px] flex-row items-center justify-center gap-1.5 bg-muted active:opacity-60"
            disabled={answer.isPending}
            onPress={declining.start}
            accessibilityRole="button"
            accessibilityLabel={`Decline ${enquiry.personName}'s enquiry`}
          >
            {acting === 'decline'
              ? <ActivityIndicator size="small" color={palette.mutedForeground} />
              : <XIcon size={14} className="text-muted-foreground" />}
            <Text className="text-foreground text-body font-bold">Decline</Text>
          </Pressable>
          <Pressable
            className="flex-1 rounded-xl min-h-[44px] flex-row items-center justify-center gap-1.5 bg-action active:opacity-60"
            style={{ opacity: answer.isPending ? 0.6 : 1 }}
            disabled={answer.isPending}
            onPress={() => respond(true)}
            accessibilityRole="button"
            accessibilityLabel={`Accept ${enquiry.personName}'s enquiry`}
          >
            {acting === 'accept'
              ? <ActivityIndicator size="small" color={palette.actionForeground} />
              : <CheckIcon size={14} color={palette.actionForeground} />}
            <Text className="text-action-foreground text-body font-bold">Accept</Text>
          </Pressable>
        </View>
      )}

      {enquiry.status === 'accepted' && enquiry.conversationId && (
        <Pressable
          className="self-start min-h-[44px] -my-1.5 px-1 flex-row items-center gap-1.5 active:opacity-60"
          onPress={() => router.push(`/chat/${enquiry.conversationId}`)}
          accessibilityRole="button"
          accessibilityLabel={`Open the chat with ${enquiry.personName}`}
        >
          <MessageCircleIcon size={15} className="text-primary" />
          <Text className="text-primary text-meta font-bold">Open chat</Text>
        </Pressable>
      )}

      {/* Declining is silent to the sender, so their own list is the only place
          it is ever reported. */}
      {!isIncoming && waiting && (
        <Text className="text-muted-foreground text-meta">
          Waiting for {enquiry.personName.split(' ')[0]} to answer.
        </Text>
      )}
    </View>
  );
}
