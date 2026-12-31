import { useState, type ReactNode } from 'react';
import { RefreshControl, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import {
  CheckIcon,
  CopyIcon,
  GiftIcon,
  PartyPopperIcon,
  Share2Icon,
  TicketCheckIcon,
  type LucideIcon,
} from 'lucide-react-native';
import {
  expiryLabel,
  rewardLabel,
  storageLabel,
  type ClaimedPromo,
  type OfferedPromo,
} from '@/src/api';
import {
  useClaimPromo,
  usePromoOffers,
  useRedeemReferral,
  useReferralCode,
  useTheme,
} from '@/src/hooks';
import { Button } from '@/components/Button';
import { DialogCard } from '@/components/DialogCard';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormHint, FormInput } from '@/components/Form';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { CARD_GAP, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { SITE } from '@/src/lib/profile-media';
import { errorLine, sayErrorLine } from '@/src/lib/say-error';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/** The top of each card here: what it is, beside its icon. */
function CardTop({
  icon: Icon,
  accent,
  title,
  children,
}: {
  icon: LucideIcon;
  /** Something to take, rather than something to do. */
  accent?: boolean;
  title: string;
  children: ReactNode;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View className="flex-row items-start gap-3">
      <Icon size={20} color={accent ? palette.primary : palette.mutedForeground} />
      <View className="flex-1 min-w-0">
        <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
          {title}
        </Text>
        {children}
      </View>
    </View>
  );
}

function OfferCard({
  offer,
  onClaimed,
}: {
  offer: OfferedPromo;
  onClaimed: (result: ClaimedPromo) => void;
}) {
  const claim = useClaimPromo();
  const expiry = expiryLabel(offer.expiresAt);

  const take = () => {
    claim.mutate(offer.grantId, {
      onSuccess: onClaimed,
      onError: (err) => toastError('Couldn’t claim that', err, take),
    });
  };

  return (
    <FormCard>
      <View className="p-4 gap-4">
        <CardTop icon={GiftIcon} accent title={offer.name}>
          <Text className="mt-0.5 text-primary text-body font-semibold">{rewardLabel(offer)}</Text>

          {!!offer.description && (
            <Text className="mt-2 text-muted-foreground text-meta">{offer.description}</Text>
          )}

          {!!offer.referredName && (
            <Text className="mt-2 text-muted-foreground text-meta">
              You earned this when {offer.referredName} joined with your code.
            </Text>
          )}
        </CardTop>

        <View className="flex-row items-center gap-3">
          <Button
            label="Claim"
            accessibilityLabel={`Claim ${offer.name}`}
            busy={claim.isPending && 'Claiming…'}
            onPress={take}
          />
          {!!expiry && <Text className="shrink text-muted-foreground text-meta">{expiry}</Text>}
        </View>
      </View>
    </FormCard>
  );
}

/**
 * The moment after claiming.
 *
 * A toast is not enough. A promo *adds* to what the plan already gives, and
 * the one thing somebody wants confirmed is the new total — "15 GB" on its own
 * leaves them wondering whether it replaced their allowance. So the new
 * ceilings are stated outright, next to what was just won.
 */
function ClaimedDialog({
  result,
  onClose,
}: {
  result: ClaimedPromo | null;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  // Kept while the card fades out, or it would empty before it had gone.
  const [shown, setShown] = useState(result);
  if (result && result !== shown) setShown(result);

  const totals = [
    shown?.limits.storageBytes != null && {
      label: 'Storage',
      value: storageLabel(shown.limits.storageBytes),
    },
    shown?.limits.workspaces != null && {
      label: 'Workspaces',
      value: `${shown.limits.workspaces}`,
    },
    shown?.limits.albumsPerWorkspace != null && {
      label: 'Albums each',
      value: `${shown.limits.albumsPerWorkspace}`,
    },
  ].filter(Boolean) as { label: string; value: string }[];

  return (
    <DialogCard
      visible={!!result}
      title="You got it!"
      message={shown ? `${shown.reward} has been added to your account.` : undefined}
      onClose={onClose}
      buttons={<Button label="Nice" onPress={onClose} className="flex-1" />}
    >
      {totals.length > 0 ? (
        <View className="rounded-[14px] bg-muted p-4 gap-3">
          <View className="flex-row items-center gap-2">
            <PartyPopperIcon size={20} color={palette.primary} />
            <SectionHeading quiet className="flex-1">
              Your account now has
            </SectionHeading>
          </View>
          <View className="flex-row gap-2">
            {totals.map((t) => (
              <View key={t.label} className="flex-1" accessible accessibilityLabel={`${t.label}, ${t.value}`}>
                <Text className="text-foreground text-heading font-bold">{t.value}</Text>
                <Text className="text-muted-foreground text-meta">{t.label}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </DialogCard>
  );
}

/**
 * Using somebody else's code.
 *
 * The signup form has a field for this too, but most people are handed a code
 * by a friend after they have already joined — and a field only reachable by
 * starting over is a field nobody uses.
 *
 * Hides itself once used: it is once per account, and a control that can only
 * fail is not worth the space.
 */
function RedeemCard() {
  const [code, setCode] = useState('');
  /** Why the last code was refused, said under the box it is still in. */
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const redeem = useRedeemReferral();
  // Gone for good once used (board 281), not only until the screen closed:
  // it came back, and trying again could only say no.
  const { usedInvite } = useReferralCode();

  const submit = () => {
    setProblem(null);
    redeem.mutate(code.trim(), {
      onSuccess: (result) => {
        setDone(true);
        // Done, so said and gone: an alert to dismiss asked nothing (board 339).
        toast(
          result.rewarded
            ? 'Code accepted. Your reward is waiting above.'
            : 'Code accepted. No reward is running right now.',
        );
      },
      onError: (err) => {
        // Used before, from another device or at sign-up: nothing to try, and
        // the card goes, so it is said in a toast.
        if (/already used an invite code/i.test((err as { message?: string })?.message ?? '')) {
          setDone(true);
          toast({ text: sayErrorLine(err, 'Couldn’t use that code'), icon: 'failed' });
          return;
        }
        setProblem(errorLine(err));
      },
    });
  };

  if (done || usedInvite) return null;

  return (
    <FormCard>
      <View className="p-4 gap-4">
        <CardTop icon={TicketCheckIcon} title="Have an invite code?">
          <Text className="mt-0.5 text-muted-foreground text-meta">
            Enter the code somebody shared with you and you both get the reward. One code per
            account.
          </Text>
        </CardTop>

        <View className="gap-2">
          <View className="flex-row gap-2">
            <View className="flex-1">
              <FormInput
                value={code}
                onChangeText={(v) => {
                  setCode(v.toUpperCase());
                  setProblem(null);
                }}
                placeholder="ABC1234"
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={32}
                wrong={!!problem}
                accessibilityLabel="Invite code"
              />
            </View>
            <Button
              size="lg"
              tone="quiet"
              label="Use code"
              busy={redeem.isPending && 'Checking…'}
              disabled={code.trim().length < 4}
              onPress={submit}
            />
          </View>
          {problem ? (
            <FormHint wrong field="Invite code">
              {problem}
            </FormHint>
          ) : null}
        </View>
      </View>
    </FormCard>
  );
}

/**
 * The code to share, and what sharing it is worth.
 *
 * Deliberately vague about the reward: what a referral pays is whatever promo
 * is active at the time, and it can be switched off entirely. Promising a
 * specific number here would be a promise the console can revoke.
 */
function ReferralCard() {
  const { code, isLoading, refetch } = useReferralCode();
  const [copied, setCopied] = useState(false);
  // Failed, or waiting for a connection: neither gives a code to copy.
  const failed = !code && !isLoading;

  const copy = async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // The share sheet, with the code in words a friend can act on (board 281).
  // The card's share icon only ever copied it.
  const share = () => {
    if (!code) return;
    void Share.share({
      message: `Join me on Virgo. Use my invite code ${code} when you sign up: ${SITE}/download`,
    }).catch(() => undefined);
  };

  return (
    <FormCard>
      <View className="p-4 gap-4">
        <CardTop icon={Share2Icon} title="Invite other creatives">
          <Text className="mt-0.5 text-muted-foreground text-meta">
            Share your code. When someone joins with it and confirms their email address, you both
            get whatever reward we are running.
          </Text>
        </CardTop>

        {failed ? null : (
          <View className="gap-3">
            <View className="min-h-[44px] items-center justify-center rounded-[14px] bg-muted px-4 py-2">
              <Text
                className="text-foreground text-heading font-bold"
                accessibilityLabel={code ? undefined : 'Loading your code'}
              >
                {code ?? '······'}
              </Text>
            </View>
            <View className="flex-row gap-3">
              <Button
                tone="quiet"
                icon={copied ? CheckIcon : CopyIcon}
                label={copied ? 'Copied' : 'Copy'}
                accessibilityLabel={copied ? 'Copied' : 'Copy your code'}
                disabled={!code}
                onPress={() => void copy()}
                className="flex-1"
              />
              <Button
                icon={Share2Icon}
                label="Share"
                accessibilityLabel="Share your code"
                disabled={!code}
                onPress={share}
                className="flex-1"
              />
            </View>
          </View>
        )}
      </View>
      {failed ? (
        <View className="border-t border-border/40">
          <LoadFailed inline what="your code" onRetry={() => void refetch()} />
        </View>
      ) : null}
    </FormCard>
  );
}

/**
 * Rewards waiting to be claimed, and the code that earns more of them.
 *
 * Claiming is explicit rather than automatic on purpose: somebody who was
 * given storage should know they have it, and a limit that silently changed
 * is indistinguishable from a bug.
 */
export default function RewardsScreen() {
  const { offers, isLoading, loadFailed, refetch } = usePromoOffers();
  // The cards below ask for it; here so a pull reloads it too.
  const { refetch: refetchCode } = useReferralCode();
  const [claimed, setClaimed] = useState<ClaimedPromo | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const pageBottom = usePageBottom();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetch(), refetchCode()]);
    setRefreshing(false);
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader title="Rewards" />

      {isLoading ? (
        <CardListSkeleton count={3} />
      ) : (
        // The code box is near the end of the page: the frame scrolls it clear
        // of the keyboard, which a plain ScrollView left on Android.
        <KeyboardFrame>
          <KeyboardScroll
            contentContainerStyle={{
              paddingHorizontal: PAGE_MARGIN,
              paddingTop: CARD_GAP,
              paddingBottom: pageBottom,
              gap: CARD_GAP,
            }}
            // One tap on Redeem with the keyboard up, not one to close it first.
            keyboardShouldPersistTaps="handled"
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
            }
          >
            {loadFailed && offers.length === 0 ? (
              // In the offers' place only. It took the whole page, and the
              // code you share and the box for a friend's went with it.
              <FormCard>
                <LoadFailed compact what="your rewards" onRetry={() => void refetch()} />
              </FormCard>
            ) : offers.length === 0 ? (
              <FormCard>
                <EmptyState
                  compact
                  icon={GiftIcon}
                  title="Nothing waiting right now"
                  body="Rewards show up here when we send one your way, or when someone joins with your code below."
                />
              </FormCard>
            ) : (
              offers.map((offer) => (
                <OfferCard key={offer.grantId} offer={offer} onClaimed={setClaimed} />
              ))
            )}

            <RedeemCard />
            <ReferralCard />
          </KeyboardScroll>
        </KeyboardFrame>
      )}

      <ClaimedDialog result={claimed} onClose={() => setClaimed(null)} />
    </SafeAreaView>
  );
}
