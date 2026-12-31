import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import {
  LinkIcon,
  PencilIcon,
  PlusIcon,
  QrCodeIcon,
  ShareIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  WalletIcon,
} from 'lucide-react-native';
import { MAX_PAY_METHODS, payMethodName, type MoneyPayMethod } from '@/src/api';
import { useMoneyPayMethods, useTheme } from '@/src/hooks';
import { Button, IconButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormNotice } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PayQr } from '@/components/money/PayQr';
import { PaySendSheet } from '@/components/money/PaySendSheet';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { Pill } from '@/components/WorkspaceBits';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/** Whose it is and where it goes, for a screen reader: "Maya, Marco S., 0917 555 0142, no QR code". */
function spoken(m: MoneyPayMethod): string {
  return [payMethodName(m), m.accountName, m.accountNumber, m.qr ? null : 'no QR code'].filter(Boolean).join(', ');
}

/**
 * How clients pay you: the main way to pay first, large, with Show QR and
 * Send; the others under it, each a tap from full size. Where clients see
 * them is said here, and what keeps them safe: changing one asks for the
 * password, and you are emailed when they change.
 *
 * Virgo only shows them; the money goes straight to you.
 */
export default function PayMethodsScreen() {
  const { payMethods, isLoading, loadFailed, refetch } = useMoneyPayMethods();
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const add = () => router.push('/money/pay-methods/edit');
  const show = (id: string) => router.push(`/money/pay-methods/show?id=${id}`);
  const edit = (id: string) => router.push(`/money/pay-methods/edit?id=${id}`);
  const [main, ...others] = payMethods;
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="How clients pay you" subtitle="Show your QR, or send it to a client" />
      {isLoading ? (
        <CardListSkeleton count={2} />
      ) : loadFailed && payMethods.length === 0 ? (
        <LoadFailed what="your payment details" onRetry={() => void refetch()} />
      ) : !main ? (
        <View className="flex-1 justify-center">
          <EmptyState
            icon={WalletIcon}
            title="No ways to pay yet"
            body="Add your GCash, Maya or bank details and their QR codes. Show a QR full size for a client to scan, send it to them, or let your statements show it."
            action={{ label: 'Add a way to pay', onPress: add }}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: PAGE_MARGIN,
            paddingTop: 8,
            paddingBottom: pageBottom,
            gap: SECTION_GAP,
          }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />}
        >
          {/* The main way to pay: the one thing on the page that matters. */}
          <FormCard>
            <View className="p-4 gap-4">
              <View className="flex-row gap-4 items-start">
                <Pressable
                  onPress={() => show(main.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show your main way to pay: ${spoken(main)}`}
                  className="flex-1 min-w-0 active:opacity-60"
                >
                  <View className="self-start mb-1.5">
                    <Pill>Main</Pill>
                  </View>
                  <Text className="text-foreground text-heading font-bold">{payMethodName(main)}</Text>
                  {main.accountName ? (
                    <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                      {main.accountName}
                    </Text>
                  ) : null}
                  {main.accountNumber ? (
                    <Text
                      className="text-foreground text-heading font-bold mt-0.5"
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {main.accountNumber}
                    </Text>
                  ) : null}
                </Pressable>
                <Pressable
                  className="active:opacity-60"
                  onPress={() => show(main.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${payMethodName(main)} full size`}
                >
                  <PayQr method={main} size={112} />
                </Pressable>
              </View>
              <View className="flex-row gap-3">
                <Button
                  tone="quiet"
                  icon={ShareIcon}
                  label="Send"
                  onPress={() => setSending(true)}
                  className="flex-1"
                />
                <Button icon={QrCodeIcon} label="Show QR" onPress={() => show(main.id)} className="flex-1" />
                <IconButton icon={PencilIcon} label={`Edit ${payMethodName(main)}`} onPress={() => edit(main.id)} />
              </View>
            </View>
          </FormCard>

          <View className="gap-2.5">
            <SectionHeading>Other ways to pay</SectionHeading>
            <FormCard>
              {others.map((m, i) => (
                // The row and its pencil side by side: a button inside a
                // button cannot be reached by VoiceOver.
                <View
                  key={m.id}
                  className={`flex-row items-center pr-1.5 ${i === 0 ? '' : 'border-t border-border/40'}`}
                >
                  <View className="flex-1 min-w-0">
                    <ListRow
                      first
                      arrow={false}
                      lead={<PayQr method={m} size={44} radius={10.5} />}
                      title={payMethodName(m)}
                      note={[m.accountNumber, m.qr ? null : 'no QR'].filter(Boolean).join(' · ') || 'QR code'}
                      onPress={() => show(m.id)}
                      accessibilityLabel={`Show ${spoken(m)}`}
                    />
                  </View>
                  <IconButton
                    icon={PencilIcon}
                    tone="muted"
                    label={`Edit ${payMethodName(m)}`}
                    onPress={() => edit(m.id)}
                  />
                </View>
              ))}
              {payMethods.length < MAX_PAY_METHODS ? (
                <ListRow
                  first={others.length === 0}
                  // On a tile as wide as the codes above it, so the names line up.
                  lead={
                    <View className="w-11 h-11 rounded-xl bg-muted items-center justify-center">
                      <PlusIcon size={20} color={palette.foreground} />
                    </View>
                  }
                  title="Add a way to pay"
                  value={`${payMethods.length} of ${MAX_PAY_METHODS}`}
                  onPress={add}
                />
              ) : null}
            </FormCard>
            <Text className="text-muted-foreground text-meta">
              {others.length > 0
                ? 'Tap one to show its QR. The pencil edits it, and can make it your main.'
                : 'Add another, a bank or a second wallet, and it shows here.'}
            </Text>
          </View>

          <View className="gap-2.5">
            <SectionHeading>Where clients see it</SectionHeading>
            <FormCard>
              <ListRow first lines={2} icon={SmartphoneIcon} title="On your phone, when you tap Show QR" />
              <ListRow lines={2} icon={ShareIcon} title="Wherever you send it: Messenger, Viber, a text" />
              <ListRow lines={2} icon={LinkIcon} title="On a package's statement link" />
            </FormCard>
          </View>

          {/* What keeps it safe, said plainly. */}
          <FormNotice
            icon={ShieldCheckIcon}
            title="Locked to you"
            body="Adding or changing a way to pay asks for your password, and we email you when it changes. Virgo never holds a payment: clients pay you directly."
          />
        </ScrollView>
      )}
      <PaySendSheet visible={sending} method={main ?? null} onClose={() => setSending(false)} />
    </SafeAreaView>
  );
}
