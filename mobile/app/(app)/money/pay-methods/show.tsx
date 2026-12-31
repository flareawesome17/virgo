import { useMemo, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  LandmarkIcon,
  ShareIcon,
  ShieldCheckIcon,
  WalletIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { formatMoney, payMethodName, todayIso, type MoneyPayMethod } from '@/src/api';
import { useMoneyPackage, useMoneyPayMethods, useUpdateMoneyEntry } from '@/src/hooks';
import { Button, TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ChoiceChip } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { LoadFailed } from '@/components/LoadFailed';
import { PayAction, PayQr } from '@/components/money/PayQr';
import { PaySendSheet } from '@/components/money/PaySendSheet';
import { goBackOr } from '@/components/ScreenHeader';
import { Skeleton } from '@/components/Skeleton';
import {
  CAN_HANDLE_FILES,
  copyPayNumber,
  savePayQr,
  useScreenAwake,
} from '@/src/lib/pay-method-actions';
import { toast, toastError } from '@/src/lib/toast';

for (const Icon of [LandmarkIcon, ShieldCheckIcon, WalletIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * Show QR: one way to pay, full size, for a client to scan in person
 * (?id=<method>, else the main one). Chips along the top switch to another
 * in one tap. Copy, save and send sit under it.
 *
 * From a package (?package=<id>) it leads with what is due, and once the
 * money is in, "Mark paid" records that payment.
 */
export default function ShowPayMethodScreen() {
  const params = useLocalSearchParams<{ id?: string; package?: string }>();
  const { payMethods, isLoading, loadFailed, refetch } = useMoneyPayMethods();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState<string | undefined>(params.id);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  useScreenAwake();

  const method: MoneyPayMethod | undefined = useMemo(
    () => payMethods.find((m) => m.id === picked) ?? payMethods[0],
    [payMethods, picked],
  );

  // From a package: the next payment due, and what it asks the client to send.
  const { pkg, entries } = useMoneyPackage(params.package);
  const update = useUpdateMoneyEntry();
  const nextDue = useMemo(
    () =>
      entries
        .filter((e) => e.kind === 'income' && e.paidOn === null)
        .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))[0],
    [entries],
  );
  const dueMinor = nextDue ? nextDue.amountMinor - nextDue.withheldMinor : pkg && !pkg.paidInFull ? pkg.balanceMinor : 0;
  const today = todayIso();
  const dueLabel = !nextDue
    ? 'Balance'
    : nextDue.occurredOn < today
      ? 'Overdue'
      : nextDue.occurredOn === today
        ? 'Due today'
        : 'Next payment';

  const close = () => goBackOr('/money');

  const copy = async () => {
    if (!method) return;
    await copyPayNumber(method);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const save = async () => {
    if (!method || saving) return;
    setSaving(true);
    try {
      if (await savePayQr(method)) toast('QR code saved to Photos');
    } finally {
      setSaving(false);
    }
  };
  const markPaid = () => {
    if (!pkg) return;
    if (!nextDue) {
      router.replace(`/money/new?package=${pkg.id}`);
      return;
    }
    update.mutate(
      { id: nextDue.id, paidOn: today },
      {
        onSuccess: () => {
          // A note, not a question: an alert to dismiss for a thing already done.
          toast(`${formatMoney(dueMinor)} marked paid`);
          close();
        },
        onError: (err) => toastError('Couldn’t mark it paid', err, markPaid),
      },
    );
  };

  // Never so tall that the number under it is off a small phone's screen: a
  // client types that when the code will not scan.
  const qrSize = Math.min(width - 64, params.package ? 280 : 320, Math.max(212, height - insets.top - insets.bottom - 400));
  const fromPackage = !!params.package && !!pkg && dueMinor > 0;

  return (
    <InsetFrame edges={['top', 'bottom']}>
      <FormHeader
        title={params.package && pkg ? pkg.title : 'Show a QR'}
        onClose={close}
        action={
          method
            ? {
                label: 'Edit',
                accessibilityLabel: `Edit ${payMethodName(method)}`,
                onPress: () => router.push(`/money/pay-methods/edit?id=${method.id}`),
              }
            : undefined
        }
      />

      {isLoading ? (
        <QrSkeleton size={qrSize} />
      ) : loadFailed && payMethods.length === 0 ? (
        <LoadFailed what="your ways to pay" onRetry={() => void refetch()} />
      ) : !method ? (
        <View className="flex-1 justify-center">
          <EmptyState
            icon={WalletIcon}
            title="No ways to pay yet"
            body="Add your GCash, Maya or bank details and their QR codes, and show them here for a client to scan."
            action={{ label: 'Add a way to pay', onPress: () => router.replace('/money/pay-methods/edit') }}
          />
        </View>
      ) : (
        <>
          {payMethods.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="grow-0"
              contentContainerClassName="px-5 gap-2 pt-3 pb-0.5"
              contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
              accessibilityRole="radiogroup"
            >
              {payMethods.map((m) => (
                <ChoiceChip
                  key={m.id}
                  label={payMethodName(m)}
                  selected={m.id === method.id}
                  onPress={() => setPicked(m.id)}
                />
              ))}
            </ScrollView>
          ) : null}

          <ScrollView className="flex-1" contentContainerClassName="items-center px-5 pt-4 pb-4">
            {fromPackage ? (
              <View className="items-center mb-3">
                <Text className="text-muted-foreground text-meta">{dueLabel}</Text>
                <Text
                  className="text-foreground text-display font-bold tracking-tight"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatMoney(dueMinor)}
                </Text>
              </View>
            ) : null}

            {/* Without a QR the number is the point, so the tile steps back. */}
            <PayQr
              method={method}
              size={method.qr?.url ? qrSize : Math.min(qrSize, 160)}
              radius={20}
              label="No QR saved"
            />

            <View className="flex-row items-center gap-1.5 mt-4">
              {method.kind === 'bank' ? (
                <LandmarkIcon size={15} className="text-muted-foreground" />
              ) : (
                <WalletIcon size={15} className="text-muted-foreground" />
              )}
              <Text className="text-muted-foreground text-meta font-semibold">{payMethodName(method)}</Text>
            </View>
            {method.accountName ? (
              <Text className="text-foreground text-title font-bold mt-1 text-center">{method.accountName}</Text>
            ) : null}
            {method.accountNumber ? (
              <Text
                selectable
                className="text-foreground text-title font-semibold mt-0.5 text-center"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {method.accountNumber}
              </Text>
            ) : null}
            {method.accountName ? (
              <View className="flex-row gap-2 mt-3 px-2">
                <ShieldCheckIcon size={15} className="text-muted-foreground mt-0.5" />
                {/* The name inside the sentence: at its end, "Marco S." made two full stops. */}
                <Text className="flex-1 text-muted-foreground text-meta">
                  Before they send, ask them to check that the name {method.accountName} shows in their app.
                </Text>
              </View>
            ) : null}
          </ScrollView>

          <View className="flex-row justify-center gap-3 px-5 pt-2 pb-3">
            <PayAction
              icon={copied ? CheckIcon : CopyIcon}
              label={copied ? 'Copied' : method.accountNumber ? 'Copy number' : 'Copy details'}
              onPress={() => void copy()}
            />
            {CAN_HANDLE_FILES && method.qr?.url ? (
              <PayAction
                icon={DownloadIcon}
                label={saving ? 'Saving…' : 'Save to Photos'}
                busy={saving}
                onPress={() => void save()}
              />
            ) : null}
            <PayAction icon={ShareIcon} label="Send" onPress={() => setSending(true)} />
          </View>

          {fromPackage ? (
            <View className="px-5 pb-3 gap-2">
              <Button
                size="lg"
                icon={CheckIcon}
                label={nextDue ? 'Mark paid' : 'Record payment'}
                accessibilityLabel={nextDue ? `Mark ${formatMoney(dueMinor)} paid` : undefined}
                onPress={markPaid}
                busy={update.isPending && 'Saving…'}
              />
              <Text className="text-muted-foreground text-meta text-center">
                Check it arrived in your {payMethodName(method)} first.
              </Text>
            </View>
          ) : (
            <View className="flex-row flex-wrap items-center justify-center gap-x-1 px-5">
              <Text className="text-muted-foreground text-meta">The screen stays on while this is open ·</Text>
              <TextButton small label="All ways to pay" onPress={() => router.push('/money/pay-methods')} />
            </View>
          )}
        </>
      )}
      <PaySendSheet
        visible={sending}
        method={method ?? null}
        packageId={params.package}
        onClose={() => setSending(false)}
      />
    </InsetFrame>
  );
}

/** The code's own square and the name under it, while the ways to pay load. */
function QrSkeleton({ size }: { size: number }) {
  return (
    <View
      className="flex-1 items-center pt-4"
      accessible
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
    >
      <Skeleton className="rounded-[20px]" style={{ width: size, height: size }} />
      <Skeleton style={{ width: 90, height: 14, marginTop: 16 }} />
      <Skeleton style={{ width: 170, height: 20, marginTop: 10 }} />
    </View>
  );
}
