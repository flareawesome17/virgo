import { useMemo, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { BellIcon, PlusIcon } from 'lucide-react-native';
import { useAuth, useReminders, useTheme, useUpdateReminder } from '@/src/hooks';
import { IconButton } from '@/components/Button';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { LoadFailed } from '@/components/LoadFailed';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { ReminderRow } from '@/components/ReminderRow';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';
import { toastError } from '@/src/lib/toast';

/**
 * Every reminder, not only the next four.
 *
 * Schedule showed the four soonest and had no way to the rest. One whose time
 * had passed without being ticked dropped off it altogether — still waiting,
 * and impossible to tick off. Here they are: overdue first, then what is
 * coming, then what was done lately.
 */
export default function AllRemindersScreen() {
  const pageBottom = usePageBottom();
  const { user } = useAuth();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [refreshing, setRefreshing] = useState(false);

  // Open ones, oldest first, so the overdue are not cut off by the limit.
  const open = useReminders(
    { is_completed: false, orderBy: 'reminder_time', direction: 'asc', limit: 100 },
    { enabled: !!user?.id },
  );
  const done = useReminders(
    { is_completed: true, orderBy: 'reminder_time', direction: 'desc', limit: 30 },
    { enabled: !!user?.id },
  );
  const update = useUpdateReminder();

  const sections = useMemo(() => {
    const now = Date.now();
    const overdue = open.reminders.filter((r) => Date.parse(r.reminder_time) < now);
    const upcoming = open.reminders.filter((r) => Date.parse(r.reminder_time) >= now);
    return [
      { key: 'overdue', title: `Overdue · ${overdue.length}`, data: overdue },
      { key: 'upcoming', title: 'Coming up', data: upcoming },
      { key: 'done', title: 'Done lately', data: done.reminders },
    ].filter((s) => s.data.length > 0);
  }, [open.reminders, done.reminders]);

  const setDone = (id: string, is_completed: boolean) =>
    update.mutate(
      { id, is_completed },
      {
        onError: (error) =>
          toastError('Couldn’t update it', error, () => setDone(id, is_completed)),
      },
    );

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([open.refetch(), done.refetch()]);
    setRefreshing(false);
  };

  // Until both have answered: "No reminders" is a claim about both.
  const loading = open.isLoading || done.isLoading;
  // Not here, and not coming: said in its own place, or for the whole screen
  // when it is all there was to show ("No reminders" would be a guess).
  const doneMissing = done.loadFailed && done.data === undefined;
  const failed = (open.loadFailed && open.reminders.length === 0) || (doneMissing && sections.length === 0);
  const add = () => router.push('/schedule/reminders/create');

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Reminders"
        onBack={() => goBackOr('/(app)/(tabs)/schedule')}
        right={<IconButton icon={PlusIcon} label="New reminder" onPress={add} />}
      />
      {failed ? (
        <LoadFailed
          what="your reminders"
          onRetry={() => {
            void open.refetch();
            if (doneMissing) void done.refetch();
          }}
        />
      ) : sections.length === 0 && loading ? (
        <CardListSkeleton />
      ) : sections.length === 0 ? (
        <View className="flex-1 justify-center">
          <EmptyState
            icon={BellIcon}
            title="No reminders"
            body="Set one for an invoice, a card backup or anything else that belongs to no event."
            action={{ label: 'New reminder', onPress: add }}
          />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(r) => r.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 8, paddingBottom: pageBottom }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
          renderSectionHeader={({ section }) => (
            <SectionHeading className={section.key === sections[0].key ? 'mb-2.5' : 'mt-5 mb-2.5'}>
              {section.title}
            </SectionHeading>
          )}
          ListFooterComponent={
            doneMissing ? (
              <View className="mt-5 gap-2.5">
                <SectionHeading>Done lately</SectionHeading>
                <FormCard>
                  <LoadFailed inline what="what was done lately" onRetry={() => void done.refetch()} />
                </FormCard>
              </View>
            ) : null
          }
          renderItem={({ item, index, section }) => (
            // Each row draws its own part of the card, so a long list still recycles.
            <View
              className={`bg-card border-x border-border/40 ${index === 0 ? 'rounded-t-[20px] border-t' : ''} ${
                index === section.data.length - 1 ? 'rounded-b-[20px] border-b' : ''
              }`}
            >
              <ReminderRow
                reminder={item}
                overdue={section.key === 'overdue'}
                first={index === 0}
                onToggle={() => setDone(item.id, !item.is_completed)}
              />
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}
