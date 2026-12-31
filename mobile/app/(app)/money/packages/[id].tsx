import { useState } from 'react';
import { Alert, RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CalendarPlusIcon,
  MinusIcon,
  PencilIcon,
  QrCodeIcon,
  WalletIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  formatMoney,
  payMethodName,
  todayIso,
  type MoneyEntry,
} from '@/src/api';
import {
  useAuth,
  useDeleteMoneyPackage,
  useMoneyPackage,
  useMoneyPayMethods,
  useShareMoneyPackage,
  useTheme,
  useUnshareMoneyPackage,
  useUpdateMoneyEntry,
} from '@/src/hooks';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { dayInLine, moneyDay, MoneyRow, rowOf } from '@/components/money/MoneyRow';
import { packageProgress } from '@/components/money/PackageRow';
import { goBackOr, ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CARD_GAP, PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * One package: what is in, what is left and when it is due, every payment
 * toward it, what the job cost and so what it earned, and the statement —
 * shared with the client by a link, showing how to pay you. The statement
 * never shows the costs.
 */
export default function MoneyPackageScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { pkg, entries, error, loadFailed, refetch } = useMoneyPackage(id);
  const { payMethods, data: savedMethods, refetch: refetchMethods } = useMoneyPayMethods();
  const { profile } = useAuth();
  const share = useShareMoneyPackage();
  const unshare = useUnshareMoneyPackage();
  const remove = useDeleteMoneyPackage();
  const update = useUpdateMoneyEntry();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);

  if (!pkg) {
    return (
      <DetailFallback
        title="Package"
        what="this package"
        gone="It was deleted."
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  // Known to be none, as opposed to not loaded yet, or not loaded at all.
  const noMethods = savedMethods !== undefined && savedMethods.length === 0;
  const progress = packageProgress(pkg);
  const payments = entries.filter((e) => e.kind === 'income');
  const costs = entries.filter((e) => e.kind === 'expense');
  // What Show QR asks for: the next payment due, less tax they withhold, else the balance.
  const nextDue = payments
    .filter((e) => e.paidOn === null)
    .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))[0];
  const collectMinor = nextDue ? nextDue.amountMinor - nextDue.withheldMinor : pkg.balanceMinor;
  const costsMinor = pkg.costsMinor ?? 0;
  const profitMinor = pkg.profitMinor ?? pkg.receivedMinor - costsMinor;
  const about = [pkg.clientName, pkg.eventDate ? moneyDay(pkg.eventDate) : null].filter(Boolean).join(' · ');
  const unscheduled = pkg.unscheduledMinor > 0 && !pkg.paidInFull;

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([refetch(), refetchMethods()]);
    setRefreshing(false);
  };

  const sendStatement = () => {
    const go = () =>
      share.mutate(pkg.id, {
        onSuccess: ({ url }) => {
          const from = profile?.displayName?.trim();
          void Share.share({
            message: `${pkg.title} — statement${from ? ` from ${from}` : ''}: what's paid, what's left, and how to pay.\n${url}`,
          });
        },
        onError: (err) => toastError('Couldn’t share it', err, go),
      });
    if (noMethods && !pkg.paidInFull) {
      Alert.alert(
        'Add how they can pay you?',
        'The statement can show your GCash, Maya or bank details and QR code, so the client can pay straight from it.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Share without', onPress: go },
          { text: 'Add a way to pay', onPress: () => router.push('/money/pay-methods/edit') },
        ],
      );
      return;
    }
    go();
  };

  const stopSharing = () =>
    confirm.ask({
      title: 'Stop sharing this statement?',
      message: 'The link stops working for whoever has it. If you share again, it will be a new link.',
      confirmLabel: 'Stop sharing',
      busyLabel: 'Stopping…',
      cancelLabel: 'Keep sharing',
      onConfirm: () => unshare.mutateAsync(pkg.id),
    });

  const confirmDelete = () =>
    confirm.ask({
      title: 'Delete this package?',
      message:
        'Payments still due are deleted with it. Payments you have received, and its costs, stay in your Money.',
      onConfirm: () => remove.mutateAsync(pkg.id),
      onDone: () => goBackOr('/money'),
    });

  const markPaid = (entry: MoneyEntry) =>
    update.mutate(
      { id: entry.id, paidOn: todayIso() },
      { onError: (err) => toastError('Couldn’t mark it paid', err, () => markPaid(entry)) },
    );

  const addUnscheduled = (
    <EndRow
      icon={CalendarPlusIcon}
      title={`${formatMoney(pkg.unscheduledMinor)} not scheduled yet`}
      note="Add it as a payment, with when it is due"
      first={payments.length > 0}
      onPress={() => router.push(`/money/new?package=${pkg.id}`)}
    />
  );
  const addCost = (
    <EndRow
      icon={MinusIcon}
      title="Add a cost"
      note={costs.length > 0 ? 'Crew, transport, the venue' : 'Crew, transport, the venue — to see what the job earned'}
      first
      onPress={() => router.push(`/money/new?package=${pkg.id}&kind=expense`)}
    />
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Package"
        right={
          <IconButton
            icon={PencilIcon}
            label="Edit package"
            onPress={() => router.push(`/money/packages/new?edit=${pkg.id}`)}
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
        <View>
          <Text
            className="text-foreground text-title font-bold tracking-tight"
            numberOfLines={2}
            accessibilityRole="header"
          >
            {pkg.title}
          </Text>
          {about ? <Text className="text-muted-foreground text-meta mt-0.5">{about}</Text> : null}
        </View>

        <View style={{ gap: CARD_GAP }}>
          {/* Where it stands. */}
          <FormCard>
            <View className="p-4">
              {pkg.paidInFull ? (
                <Text className="text-success text-title font-bold tracking-tight">Paid in full</Text>
              ) : (
                <Text
                  className="text-foreground text-display font-bold tracking-tight"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(pkg.balanceMinor)}{' '}
                  <Text className="text-muted-foreground text-control font-semibold">left</Text>
                </Text>
              )}
              <View className="h-2 rounded-full bg-muted mt-3 overflow-hidden">
                <View
                  className={`h-full rounded-full ${pkg.paidInFull ? 'bg-success' : 'bg-secondary-foreground'}`}
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </View>
              <Text className="text-muted-foreground text-meta mt-2" style={{ fontVariant: ['tabular-nums'] }}>
                {formatMoney(pkg.receivedMinor)} paid of {formatMoney(pkg.totalMinor)}
              </Text>
              {!pkg.paidInFull && pkg.nextDueOn ? (
                <Text className={`text-body font-semibold mt-3 ${pkg.overdue ? 'text-destructive' : 'text-foreground'}`}>
                  {pkg.overdue ? 'A payment is overdue — it was due' : 'Next payment due'} {dayInLine(pkg.nextDueOn)}
                </Text>
              ) : null}
              {costsMinor > 0 ? (
                <View className="mt-4 pt-3 border-t border-border/40 gap-1.5">
                  <View className="flex-row justify-between">
                    <Text className="text-muted-foreground text-meta">Costs</Text>
                    <Text className="text-foreground text-body font-semibold" style={{ fontVariant: ['tabular-nums'] }}>
                      {formatMoney(costsMinor)}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-foreground text-body font-semibold">Earned so far</Text>
                    <Text
                      className={`text-body font-bold ${profitMinor < 0 ? 'text-destructive' : 'text-success'}`}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {formatMoney(profitMinor)}
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>
          </FormCard>

          {/* No icons on these two: with them, "Share statement" is cut short on a small phone. */}
          <View className="flex-row gap-3">
            <Button
              tone="quiet"
              label={pkg.shareUrl ? 'Send statement' : 'Share statement'}
              onPress={sendStatement}
              busy={share.isPending && 'Sharing…'}
              className="flex-1"
            />
            <Button
              label="Record payment"
              onPress={() => router.push(`/money/new?package=${pkg.id}`)}
              className="flex-1"
            />
          </View>

          {pkg.shareUrl ? (
            <View className="flex-row items-center gap-3 -my-2">
              <Text className="text-muted-foreground text-meta flex-1">
                Shared — anyone with the link can see this statement.
              </Text>
              <TextButton small tone="danger" icon={null} label="Stop sharing" onPress={stopSharing} />
            </View>
          ) : null}

          {/* Collecting in person: the QR full size, led by what is due. Until
              the ways to pay are known it opens Show QR, which says how it stands. */}
          {!pkg.paidInFull ? (
            <Button
              tone="quiet"
              icon={QrCodeIcon}
              label={noMethods ? 'Add a QR to collect in person' : `Show QR to collect ${formatMoney(collectMinor)}`}
              onPress={() =>
                noMethods
                  ? router.push('/money/pay-methods/edit')
                  : router.push(`/money/pay-methods/show?package=${pkg.id}`)
              }
            />
          ) : null}
        </View>

        {/* Every payment toward it, in the order they fall. */}
        <View className="gap-2.5">
          <SectionHeading>Payments</SectionHeading>
          {payments.length === 0 ? (
            <FormCard>
              <Text className="text-muted-foreground text-meta p-4">No payments yet. Each one you record shows here.</Text>
              {unscheduled ? addUnscheduled : null}
            </FormCard>
          ) : (
            <View>
              {payments.map((entry, i) => (
                <MoneyRow
                  key={entry.id}
                  row={rowOf(entry)}
                  first={i === 0}
                  last={i === payments.length - 1 && !unscheduled}
                  onPress={() => router.push(`/money/new?edit=${entry.id}`)}
                  onMarkPaid={entry.paidOn === null ? () => markPaid(entry) : undefined}
                />
              ))}
              {unscheduled ? <View className={CARD_FOOT}>{addUnscheduled}</View> : null}
            </View>
          )}
        </View>

        {/* What the job cost: kept here, never on the client's statement. */}
        <View className="gap-2.5">
          <SectionHeading>Costs</SectionHeading>
          {costs.length === 0 ? (
            <FormCard>{addCost}</FormCard>
          ) : (
            <View>
              {costs.map((entry, i) => (
                <MoneyRow
                  key={entry.id}
                  row={rowOf(entry)}
                  first={i === 0}
                  last={false}
                  onPress={() => router.push(`/money/new?edit=${entry.id}`)}
                  onMarkPaid={entry.paidOn === null ? () => markPaid(entry) : undefined}
                />
              ))}
              <View className={CARD_FOOT}>{addCost}</View>
            </View>
          )}
        </View>

        {/* What the statement offers the client to pay with. */}
        <FormCard>
          <ListRow
            first
            icon={WalletIcon}
            title="How clients pay you"
            note={
              noMethods
                ? 'Add GCash, Maya or bank details for your statements'
                : payMethods.map(payMethodName).join(' · ') || undefined
            }
            onPress={() => router.push('/money/pay-methods')}
          />
        </FormCard>

        {pkg.note ? <Text className="text-muted-foreground text-meta">{pkg.note}</Text> : null}

        <TextButton tone="danger" label="Delete package" onPress={confirmDelete} />
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}

/** Ends a card that MoneyRows began: the same side lines and corners. */
const CARD_FOOT = 'bg-card border-x border-b border-border/40 rounded-b-[20px] overflow-hidden';

/** The last row of a list of entries, which adds one. Its icon is on MoneyRow's tile, so the titles line up. */
function EndRow({
  icon: Icon,
  title,
  note,
  first,
  onPress,
}: {
  icon: LucideIcon;
  title: string;
  note: string;
  first?: boolean;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  return (
    <ListRow
      first={first}
      lines={2}
      lead={
        <View className="w-10 h-10 rounded-xl bg-muted items-center justify-center">
          <Icon size={20} color={(isDark ? PALETTES.dark : PALETTES.light).foreground} />
        </View>
      }
      title={title}
      note={note}
      onPress={onPress}
    />
  );
}
