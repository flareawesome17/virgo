import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Linking, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckIcon, InfoIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useQueryClient } from '@tanstack/react-query';
import {
  useAuth,
  useBilling,
  useCancelSubscription,
  usePlans,
  useRefreshBilling,
  useSettlePendingCheckout,
  useSubscribe,
  useUsage,
} from '@/src/hooks';
import { formatMoney, planCurrency, planPrice } from '@/src/api';
import type { PlanInfo } from '@/src/api';
import { SELLS_PLANS_HERE, SELLS_THROUGH_APPLE } from '@/src/lib/store-purchasing';
import {
  APPLE_SUBSCRIPTIONS_URL,
  appleStore,
  pricePerPeriod,
  type StoreProduct,
} from '@/src/lib/apple-store';
import {
  refreshPlanQueries,
  settleTransactions,
  useAppleProducts,
} from '@/src/lib/apple-purchases';
import { shortDate } from '@/src/lib/dates';
import { INK_ROOM } from '@/src/lib/ink-room';
import { SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import { Button, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { FormCard, FormNotice } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { sizeText } from '@/src/lib/size-text';

cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** Plans, lowest first, by what they hold. `pro` is Freelancer. */
const RANK: Record<string, number> = { free: 0, freelance: 1, pro: 1, studio: 2, business: 3 };
const rank = (plan: string | undefined) => (plan ? (RANK[plan] ?? 0) : 0);

/** Where an iPhone's subscriptions are changed, in words. */
const APPLE_SETTINGS_PATH = 'Settings → your name → Subscriptions';

/**
 * What a plan holds, from the limits the server enforces — what the App
 * Store screen promises, so it can only promise what the server gives.
 */
function limitLines(plan: PlanInfo): string[] {
  const lines = [`${sizeText(plan.storageBytes)} cloud storage`];
  if (plan.downloadBytesPerMonth !== undefined) {
    lines.push(
      plan.downloadBytesPerMonth === null
        ? 'Unlimited client downloads'
        : `${sizeText(plan.downloadBytesPerMonth)} of client downloads a month`,
    );
  }
  lines.push(
    plan.workspaces === null
      ? 'Unlimited workspaces'
      : `${plan.workspaces} workspace${plan.workspaces === 1 ? '' : 's'}`,
  );
  lines.push(
    plan.albumsPerWorkspace === null
      ? 'Unlimited albums within your storage'
      : `${plan.albumsPerWorkspace} albums per workspace`,
  );
  return lines;
}

/**
 * A plan's price, from whichever field the server sent.
 *
 * Free only when the price is genuinely zero — an unknown price is a dash,
 * never "Free", or a cached catalogue advertises ₱1,400 as gratis.
 */
function priceLabel(plan: PlanInfo): string {
  const minor = planPrice(plan);
  if (minor === null) return '—';
  return minor === 0 ? 'Free' : formatMoney(minor, planCurrency(plan));
}

function dateLabel(iso: string | null): string {
  return iso ? shortDate(iso) : '';
}

/** Figures of one width, so prices line up down the page. */
const FIGURES = { fontVariant: ['tabular-nums' as const] };

/** Where a plan's button would be, when there is nothing to press: the plan you are on, one not out yet. */
function InPlaceOfButton({ children }: { children: ReactNode }) {
  return (
    <View className="mt-4 min-h-[52px] rounded-[14px] bg-muted px-4 py-2.5 items-center justify-center">
      <Text className="text-muted-foreground text-control font-semibold text-center">{children}</Text>
    </View>
  );
}

/**
 * Subscription tiers, and paying for one.
 *
 * - Web: every tier, through PayMongo's hosted checkout.
 * - iPhone builds with the StoreKit module: every tier the App Store returns,
 *   bought through Apple (App Review 3.1.1), with Restore and Apple's own
 *   Manage sheet.
 * - Every other phone: "Your plan" — only the plan the account is on, with no
 *   other tier, price or "Coming soon". See SELLS_PLANS_HERE for why.
 *
 * The plans come from the API, which serves the same table the quota service
 * enforces — a screen with its own copy of the limits eventually advertises
 * something the server will refuse.
 *
 * Paying never changes the plan by itself. PayMongo tells the server by
 * webhook; an App Store purchase goes to the server as the transaction Apple
 * signed, and the server checks the signature. Either way the screen shows
 * what the server says afterwards.
 */
export default function PlansScreen() {
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const { plans, isLoading, loadFailed: plansFailed, refetch: refetchPlans } = usePlans();
  const { usage, loadFailed: usageFailed, refetch: refetchUsage } = useUsage();
  const { billing, loadFailed: billingFailed, refetch: refetchBilling } = useBilling();
  const { user } = useAuth();
  const subscribe = useSubscribe('mobile');
  const cancelPlan = useCancelSubscription();
  const refresh = useRefreshBilling();
  const queryClient = useQueryClient();
  const apple = useAppleProducts(plans);

  // Settles a checkout that was paid but never confirmed — see the hook.
  useSettlePendingCheckout();
  const { paid } = useLocalSearchParams<{ paid?: string }>();
  const [starting, setStarting] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  // PayMongo redirects back with ?paid=1. That means "they came back", not
  // "they paid" — the server confirms with PayMongo before anything moves.
  //
  // The ref makes it run once: refresh() invalidates queries, which
  // re-renders, which would re-enter the effect.
  const reconciled = useRef(false);
  useEffect(() => {
    if (paid !== '1' || reconciled.current) return;
    reconciled.current = true;
    void refresh();
  }, [paid, refresh]);

  // `pro` predates the rename and carries the freelance limits.
  const knownPlan = billing?.plan ?? usage?.plan;
  const rawPlan = knownPlan ?? 'free';
  const currentPlan = rawPlan === 'pro' ? 'freelance' : rawPlan;
  const subscription = billing?.subscription ?? null;
  const live = subscription && ['active', 'past_due'].includes(subscription.status);
  const billedByApple = subscription?.provider === 'apple';

  // The catalogue entry the account is on. A plan name the catalogue does not
  // know gets Free's limits from the server (limitsFor), so it reads as Free.
  const yourPlan =
    plans.find((p) => p.name === currentPlan) ?? plans.find((p) => p.name === 'free');

  // The App Store has products for this storefront: the iPhone sells.
  const appleSells = SELLS_THROUGH_APPLE && apple.products.length > 0;
  const comparing = SELLS_PLANS_HERE || appleSells;

  // Web: all of them. iPhone: your plan and whatever Apple sells. Other
  // phones: only yours — nothing it cannot sell, nothing "coming soon".
  const shownPlans = SELLS_PLANS_HERE
    ? plans
    : appleSells
      ? plans.filter((p) => p === yourPlan || apple.productFor(p))
      : yourPlan
        ? [yourPlan]
        : [];

  // Either answer says which plan this is. With neither, somebody who pays was
  // told they are on Free, and offered the plan they already have.
  const planLost = !knownPlan && billingFailed && usageFailed;
  const plansLost = plansFailed && plans.length === 0;
  const retry = () => {
    if (plansLost) void refetchPlans();
    if (planLost) {
      void refetchBilling();
      void refetchUsage();
    }
  };

  const upgrade = (plan: PlanInfo) => {
    setStarting(plan.name);
    subscribe.mutate(plan.name, {
      onSuccess: async ({ checkoutUrl }) => {
        if (!checkoutUrl) {
          toast({
            text: 'PayMongo did not return a payment page. Nothing has been charged.',
            icon: 'failed',
            action: { label: 'Try again', onPress: () => upgrade(plan) },
          });
          return;
        }
        // The system browser, not an in-app view: this is a payment page, and
        // people should be able to see the address bar it is on.
        await Linking.openURL(checkoutUrl);
      },
      onError: (err: any) => toastError('Couldn’t start checkout', err, () => upgrade(plan)),
      onSettled: () => setStarting(null),
    });
  };

  /**
   * Buys a plan through the App Store, for this account.
   *
   * An Apple Account holds one Virgo subscription, whichever Virgo account it
   * was bought on. When it already holds one this account does not, say so
   * first: it may be this account's, not yet restored, or another Virgo
   * account's — and buying here moves that one's plan to this account.
   */
  const buyFromApple = async (plan: PlanInfo, product: StoreProduct) => {
    if (!appleStore || !user?.id || starting) return;
    if (!billedByApple) {
      const virgoIds = new Set(plans.flatMap((p) => p.appleProductIds ?? []));
      const held = await appleStore.currentEntitlements().catch(() => []);
      if (held.some((t) => virgoIds.has(t.productId))) {
        const go = await new Promise<boolean>((resolve) =>
          Alert.alert(
            'This Apple Account already has a Virgo plan',
            'If it is this account’s, tap Restore purchases instead. If it belongs to another Virgo account, buying here moves the plan to this one.',
            [
              { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Continue', onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          ),
        );
        if (!go) return;
      }
    }
    setStarting(plan.name);

    let result: Awaited<ReturnType<NonNullable<typeof appleStore>['purchase']>>;
    try {
      // The account's id rides along as the purchase's appAccountToken, so
      // the server grants it to this account and no other.
      result = await appleStore.purchase(product.id, user.id);
    } catch (err: any) {
      toastError('Couldn’t start the purchase', err);
      setStarting(null);
      return;
    }

    try {
      if (result.status === 'cancelled') return;
      if (result.status === 'pending') {
        Alert.alert(
          'Waiting for approval',
          `${plan.label} starts as soon as the purchase is approved.`,
        );
        return;
      }
      const claim = await settleTransactions([result]);
      await refreshPlanQueries(queryClient);
      if (claim?.refused.length) {
        Alert.alert('Not added to this account', claim.refused[0]);
      } else {
        toast(`You’re on ${plan.label}. Your new limits are live.`);
      }
    } catch {
      // Apple has the payment; the server has not heard yet. The transaction
      // stays unfinished, and the next launch sends it again.
      Alert.alert(
        'Almost done',
        'Apple took the payment, but Virgo couldn’t confirm it yet. Your plan is added on its own the next time Virgo opens with a connection.',
      );
    } finally {
      setStarting(null);
    }
  };

  /** Restore Purchases: what this Apple Account already pays for. */
  const restore = async () => {
    if (!appleStore || restoring) return;
    setRestoring(true);
    try {
      await appleStore.sync();
      const current = await appleStore.currentEntitlements();
      if (current.length === 0) {
        toast({ text: 'Nothing to restore: this Apple Account has no Virgo plan.', icon: 'failed' });
        return;
      }
      const claim = await settleTransactions(current);
      await refreshPlanQueries(queryClient);
      if (claim?.refused.length) {
        Alert.alert('Not restored', claim.refused[0]);
      } else {
        const label = plans.find((p) => p.name === claim?.plan)?.label ?? claim?.plan;
        toast(`Restored — you’re on ${label}`);
      }
    } catch (err: any) {
      toastError('Couldn’t restore', err, () => void restore());
    } finally {
      setRestoring(false);
    }
  };

  /** Apple's own sheet for changing or cancelling. */
  const manageWithApple = async () => {
    try {
      const shown = await appleStore?.showManageSubscriptions();
      if (!shown) await Linking.openURL(APPLE_SUBSCRIPTIONS_URL);
    } catch {
      await Linking.openURL(APPLE_SUBSCRIPTIONS_URL);
    }
    // A change made there reaches the server from Apple; this picks it up.
    void refreshPlanQueries(queryClient);
  };

  const confirmCancel = () =>
    confirm.ask({
      title: 'Cancel your plan?',
      message: `You keep everything until ${
        dateLabel(subscription?.currentPeriodEnd ?? null) || 'the end of the period'
      }, which you have already paid for. After that the account returns to Free.`,
      cancelLabel: 'Keep it',
      confirmLabel: 'Cancel plan',
      busyLabel: 'Cancelling…',
      onConfirm: () => cancelPlan.mutateAsync('other'),
    });

  const canPay = appleStore?.canMakePayments() ?? false;

  /** What the subscription card says about the period. */
  const periodLine = (): string => {
    if (!subscription) return '';
    const until = dateLabel(subscription.currentPeriodEnd);
    if (billedByApple) {
      if (subscription.status === 'past_due') {
        return 'Apple couldn’t charge your payment method. Update it in Settings → your name → Payment & Shipping to keep your plan.';
      }
      if (subscription.cancelledAt) return `Cancelled — your plan runs until ${until}.`;
      const next = plans.find((p) => p.name === subscription.renewsToPlan)?.label;
      if (next) return `Changes to ${next} on ${until}.`;
      return `Renews on ${until} through your Apple Account.`;
    }
    return subscription.status === 'past_due'
      ? // There is no card screen to send anybody to; say what happens.
        'Your last payment did not go through. If it is not paid, the account returns to Free at the end of the period.'
      : subscription.cancelledAt
        ? `Cancelled — your access runs until ${until}.`
        : subscription.renews
          ? `Renews on ${until}.`
          : `Paid until ${until}. This does not renew on its own.`;
  };

  /** The button under a plan card, if any. */
  const planAction = (plan: PlanInfo, isCurrent: boolean) => {
    if (isCurrent) {
      // The phone's screen is titled "Your plan" already.
      return comparing ? <InPlaceOfButton>Your plan</InPlaceOfButton> : null;
    }

    if (appleSells) {
      const product = apple.productFor(plan);
      if (!product) return null;
      // Paid for on the web already: a second subscription through Apple
      // would bill the account twice.
      if (live && !billedByApple) return null;
      // Bought through Apple: Apple moves between its plans (up at once, down
      // at the renewal). Otherwise only upward from a plan given by hand.
      const switching = live && billedByApple;
      if (!switching && rank(plan.name) <= rank(currentPlan)) return null;

      if (!canPay) return <InPlaceOfButton>Purchases are turned off on this iPhone</InPlaceOfButton>;
      return (
        <Button
          size="lg"
          label={switching ? `Switch to ${plan.label}` : `Subscribe for ${pricePerPeriod(product)}`}
          busy={starting === plan.name && 'Waiting for the App Store…'}
          disabled={starting !== null}
          onPress={() => void buyFromApple(plan, product)}
          className="mt-4"
        />
      );
    }

    if (!SELLS_PLANS_HERE) return null;
    if (plan.comingSoon) return <InPlaceOfButton>Not available yet</InPlaceOfButton>;
    if (planPrice(plan) === 0) return null;
    if (billing?.paymentsEnabled === false) return <InPlaceOfButton>Payments unavailable</InPlaceOfButton>;
    return (
      <Button
        size="lg"
        label={`Get ${plan.label}`}
        busy={starting === plan.name && 'Opening checkout…'}
        disabled={starting !== null}
        onPress={() => upgrade(plan)}
        className="mt-4"
      />
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader
        title={comparing ? 'Plans' : 'Your plan'}
        subtitle={
          appleSells ? undefined : SELLS_PLANS_HERE ? 'Billed monthly. Cancel any time.' : 'What your plan includes.'
        }
      />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: pageBottom, gap: SECTION_GAP }}
      >
        {/* On the page, where it wraps: a header's one line would cut off how
            to cancel. */}
        {appleSells ? (
          <Text className="mx-5 text-muted-foreground text-meta">
            Billed through your Apple Account. Cancel any time.
          </Text>
        ) : null}

        {/* What they are on, when it renews, and how to change it. A PayMongo
            plan stays here after cancelling, to say when access ends; Apple
            says that in its own sheet. */}
        {subscription &&
          (billedByApple ? live : subscription.status !== 'incomplete') && (
          <View className="px-5">
            <FormCard>
              <View className="p-4 gap-1">
                <Text className="text-foreground text-body font-semibold">
                  {plans.find((p) => p.name === subscription.planName)?.label ??
                    subscription.planName}
                  <Text className="text-muted-foreground font-normal" style={FIGURES}>
                    {'  '}
                    {formatMoney(subscription.amountMinor, subscription.currency)} a month
                  </Text>
                </Text>
                <Text className="text-muted-foreground text-meta">{periodLine()}</Text>

                {billedByApple ? (
                  // Only Apple can change or cancel it, and only on the iPhone.
                  appleStore ? (
                    <Button
                      tone="quiet"
                      label="Manage subscription"
                      onPress={() => void manageWithApple()}
                      className="mt-2"
                    />
                  ) : (
                    <Text className="text-muted-foreground text-meta">
                      Billed by Apple. Change or cancel it on your iPhone: {APPLE_SETTINGS_PATH}.
                    </Text>
                  )
                ) : (
                  !subscription.cancelledAt &&
                  live && (
                    // No bin: it stops the renewal, and nothing is deleted.
                    <TextButton
                      tone="danger"
                      icon={null}
                      label="Cancel plan"
                      busy={cancelPlan.isPending && 'Cancelling…'}
                      onPress={confirmCancel}
                      className="-mb-2"
                    />
                  )
                )}
              </View>
            </FormCard>
          </View>
        )}

        {plansLost || planLost ? (
          // Not an empty screen with only the footnote on it.
          <LoadFailed
            what={comparing && !planLost ? 'the plans' : 'your plan'}
            onRetry={retry}
            compact
          />
        ) : (isLoading && plans.length === 0) || !knownPlan ? (
          <CardListSkeleton count={comparing ? 4 : 1} />
        ) : (
          <View className="px-5 gap-4">
            {shownPlans.map((plan) => {
              const isCurrent = plan === yourPlan;
              const product = appleSells ? apple.productFor(plan) : undefined;

              return (
                <View
                  key={plan.name}
                  className={`rounded-[20px] border bg-card p-4 ${isCurrent ? 'border-primary' : 'border-border/40'}`}
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="flex-1 min-w-0">
                      <View className="flex-row flex-wrap items-center gap-2">
                        <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
                          {plan.label}
                        </Text>
                        {isCurrent && (
                          <View className="rounded-full px-2 py-0.5 bg-success/10">
                            <Text className="text-success text-eyebrow font-bold">Current{INK_ROOM}</Text>
                          </View>
                        )}
                        {/* Never on your own plan: one granted ahead of its
                            launch is yours now, not "coming soon". Never on an
                            iPhone, which lists only what Apple sells. */}
                        {SELLS_PLANS_HERE && plan.comingSoon && !isCurrent && (
                          <View className="rounded-full px-2 py-0.5 bg-muted">
                            <Text className="text-muted-foreground text-eyebrow font-bold">Coming soon{INK_ROOM}</Text>
                          </View>
                        )}
                      </View>
                      <Text className="text-muted-foreground text-meta">
                        {sizeText(plan.storageBytes)} cloud storage
                      </Text>
                    </View>

                    {/* No prices where they cannot be paid: see SELLS_PLANS_HERE. */}
                    {product ? (
                      <View className="items-end">
                        <Text className="text-foreground text-title font-bold" style={FIGURES}>
                          {product.displayPrice}
                        </Text>
                        <Text className="text-muted-foreground text-meta">
                          /{product.periodUnit ?? 'month'}
                        </Text>
                      </View>
                    ) : (
                      SELLS_PLANS_HERE && (
                        <View className="items-end">
                          <Text className="text-foreground text-title font-bold" style={FIGURES}>
                            {plan.comingSoon ? '—' : priceLabel(plan)}
                          </Text>
                          {(planPrice(plan) ?? 0) > 0 && !plan.comingSoon && (
                            <Text className="text-muted-foreground text-meta">/month</Text>
                          )}
                        </View>
                      )
                    )}
                  </View>

                  <View className="mt-4 gap-2">
                    {/* On an iPhone, only what the limits give: Apple holds a
                        subscription screen to exactly what it promises. */}
                    {(appleSells ? limitLines(plan) : plan.features).map((f) => (
                      <View key={f} className="flex-row items-center gap-2">
                        <CheckIcon size={16} className="text-success" />
                        <Text className="text-muted-foreground text-meta flex-1">{f}</Text>
                      </View>
                    ))}
                  </View>

                  {planAction(plan, isCurrent)}
                </View>
              );
            })}
          </View>
        )}

        {SELLS_THROUGH_APPLE && (
          // What App Review asks of a subscription screen: how it renews, how
          // to cancel, the terms and privacy policy, and Restore.
          <View className="px-5">
            {appleSells && (
              <Text className="text-muted-foreground text-meta">
                Payment is charged to your Apple Account when you confirm. A plan renews
                automatically each month unless it is cancelled at least 24 hours before the
                end of the period, and the renewal is charged in the 24 hours before then.
                Change or cancel it any time in {APPLE_SETTINGS_PATH}.
              </Text>
            )}
            <View className="flex-row flex-wrap items-center gap-x-4">
              <TextButton
                small
                label="Restore purchases"
                busy={restoring && 'Restoring…'}
                onPress={() => void restore()}
              />
              <TextButton small label="Terms of Use" onPress={() => router.push('/legal')} />
              <TextButton small label="Privacy Policy" onPress={() => router.push('/legal?tab=privacy')} />
            </View>
          </View>
        )}

        <View className="px-5">
          <FormNotice
            icon={InfoIcon}
            title="Album limits are per workspace"
            body="Storage counts every photo, video and audio file you have uploaded, across all workspaces."
          />
        </View>
      </ScrollView>
      {confirm.element}
    </SafeAreaView>
  );
}
