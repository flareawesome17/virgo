import { useState } from 'react';
import { Alert, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { MinusIcon, PencilIcon, PlusIcon } from 'lucide-react-native';
import {
  formatMoney,
  savingMonthlyPace,
  savingProgress,
  todayIso,
  type MoneySavingMove,
} from '@/src/api';
import { useDeleteMoneySavingMove, useMoneySaving, useTheme } from '@/src/hooks';
import { Button, IconButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DateTile } from '@/components/DateTile';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { dayInLine } from '@/components/money/MoneyRow';
import { SavingLineSheet } from '@/components/money/SavingLineSheet';
import { SavingBar, SavingMoveSheet, SavingTile } from '@/components/money/SavingBits';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * One saving: what it holds against what it is for, what that asks of each
 * month, and everything that went in and out.
 *
 * Adding is the filled button, because that is what a saving is for; taking
 * out sits before it, quieter. Money taken out was spent on something, so the
 * way to record that as an expense is offered straight after.
 */
export default function MoneySavingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { saving, moves, error, loadFailed, refetch } = useMoneySaving(id);
  const removeMove = useDeleteMoneySavingMove();
  const confirm = useConfirm();
  const [direction, setDirection] = useState<'in' | 'out' | null>(null);
  // The line that was tapped, and the menu for it.
  const [line, setLine] = useState<MoneySavingMove | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const today = todayIso();

  if (!saving) {
    return (
      <DetailFallback
        title="Saving"
        what="this saving"
        gone="It was deleted."
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  const progress = savingProgress(saving);
  const left = saving.goalMinor ? Math.max(saving.goalMinor - saving.balanceMinor, 0) : null;
  const pace = savingMonthlyPace(saving, today);
  const met = left === 0;
  const about = [
    saving.keptIn ? `Kept in ${saving.keptIn}` : null,
    saving.targetDate ? `by ${dayInLine(saving.targetDate)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const askRemove = (move: MoneySavingMove) => {
    const day = dayInLine(move.movedOn);
    // "today", but "on Sat, Dec 19".
    const when = /^[a-z]/.test(day) ? day : `on ${day}`;
    confirm.ask({
      title: 'Delete this line?',
      message: `${move.amountMinor > 0 ? 'Added' : 'Taken out'} ${formatMoney(Math.abs(move.amountMinor))} ${when}. Deleting it changes what this saving holds.`,
      onConfirm: () => removeMove.mutateAsync({ id: saving.id, moveId: move.id }),
    });
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Saving"
        right={
          <IconButton
            icon={PencilIcon}
            label="Edit saving"
            onPress={() => router.push(`/money/savings/new?edit=${saving.id}`)}
          />
        }
      />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 8,
          paddingBottom: pageBottom,
          gap: SECTION_GAP,
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
      >
        <View className="flex-row items-center gap-3">
          <SavingTile saving={saving} size={52} />
          <View className="flex-1 min-w-0">
            <Text
              className="text-foreground text-title font-bold tracking-tight"
              numberOfLines={2}
              accessibilityRole="header"
            >
              {saving.name}
            </Text>
            {about ? <Text className="text-muted-foreground text-meta mt-0.5">{about}</Text> : null}
          </View>
        </View>

        <View style={{ gap: CARD_GAP }}>
          <FormCard>
            <View className="p-4">
              <View className="flex-row items-baseline gap-2 flex-wrap">
                <Text
                  className="text-foreground text-display font-bold tracking-tight"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(saving.balanceMinor)}
                </Text>
                {saving.goalMinor ? (
                  <Text className="text-muted-foreground text-body" style={{ fontVariant: ['tabular-nums'] }}>
                    of {formatMoney(saving.goalMinor)}
                  </Text>
                ) : null}
              </View>
              {progress !== null ? (
                <View className="mt-3">
                  <SavingBar progress={progress} height={8} />
                </View>
              ) : null}
              {saving.goalMinor ? (
                <View className="flex-row gap-4 mt-4 pt-4 border-t border-border/40">
                  <View className="flex-1 min-w-0">
                    <Text className="text-muted-foreground text-meta">To go</Text>
                    <Text
                      className={`text-heading font-bold mt-0.5 ${met ? 'text-success' : 'text-foreground'}`}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {met ? 'Reached' : formatMoney(left ?? 0)}
                    </Text>
                  </View>
                  {pace !== null ? (
                    <View className="flex-1 min-w-0">
                      <Text className="text-muted-foreground text-meta">Needed each month</Text>
                      <Text
                        className="text-foreground text-heading font-bold mt-0.5"
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {formatMoney(pace)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text className="text-muted-foreground text-meta mt-2">
                  A running total. Edit it to add a goal and see how far there is to go.
                </Text>
              )}
            </View>
          </FormCard>

          <View className="flex-row gap-3">
            <Button
              tone="quiet"
              icon={MinusIcon}
              label="Take out"
              onPress={() => setDirection('out')}
              disabled={saving.balanceMinor <= 0}
            />
            <Button icon={PlusIcon} label="Add money" onPress={() => setDirection('in')} className="flex-1" />
          </View>
        </View>

        <View className="gap-2.5">
          <SectionHeading>What went in and out</SectionHeading>
          <FormCard>
            {moves.length === 0 ? (
              <Text className="text-muted-foreground text-meta p-4">
                Nothing yet. When you put money aside for this, add it here so the total stays true.
              </Text>
            ) : (
              moves.map((move, at) => {
                const added = move.amountMinor > 0;
                const amount = formatMoney(Math.abs(move.amountMinor));
                return (
                  <ListRow
                    key={move.id}
                    first={at === 0}
                    lines={2}
                    lead={
                      <DateTile
                        small={MONTH_SHORT[Number(move.movedOn.slice(5, 7)) - 1]}
                        large={move.movedOn.slice(8, 10)}
                      />
                    }
                    title={move.note ?? (added ? 'Added' : 'Taken out')}
                    note={added ? 'Added' : 'Taken out'}
                    trailing={
                      <Text
                        className={`text-body font-semibold ${added ? 'text-success' : 'text-foreground'}`}
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {added ? '+' : '−'}
                        {amount}
                      </Text>
                    }
                    arrow
                    onPress={() => setLine(move)}
                    accessibilityLabel={`${move.note ?? (added ? 'Added' : 'Taken out')}, ${added ? 'added' : 'taken out'} ${amount}, ${dayInLine(move.movedOn)}`}
                    accessibilityHint="Edit or delete it"
                  />
                );
              })
            )}
          </FormCard>
        </View>
      </ScrollView>

      <SavingMoveSheet
        saving={saving}
        direction={direction}
        onClose={() => setDirection(null)}
        onMoved={(moved, amountMinor) => {
          if (moved !== 'out') return;
          // Money that left a saving was spent on something, and an expense is
          // what keeps the month's totals true. Offered, never done for them.
          Alert.alert(
            'Record it as an expense too?',
            `${formatMoney(amountMinor)} came out of ${saving.name}. If you spent it on work, record the expense so your totals stay right.`,
            [
              { text: 'Not now', style: 'cancel' },
              { text: 'Record expense', onPress: () => router.push('/money/new?kind=expense') },
            ],
          );
        }}
      />
      <SavingLineSheet saving={saving} line={line} onClose={() => setLine(null)} onDelete={askRemove} />
      {confirm.element}
    </SafeAreaView>
  );
}
