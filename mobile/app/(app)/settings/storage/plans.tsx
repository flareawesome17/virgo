import { View, Text, ScrollView, Pressable, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ArrowLeftIcon, CheckIcon, InfoIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Linking } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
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
import { LoadFailed } from '@/components/LoadFailed';

cssInterop(ArrowLeftIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(InfoIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

const GB = 1024 ** 3;

/** Plans, lowest first, by what they hold. `pro` is Freelancer. */
const RANK: Record<string, number> = { free: 0, freelance: 1, pro: 1, studio: 2, business: 3 };
const rank = (plan: string | undefined) => (plan ? (RANK[plan] ?? 0) : 0);

/** Where an iPhone's subscriptions are changed, in words. */
const APPLE_SETTINGS_PATH = 'Settings → your name → Subscriptions';

/** "15 GB", "1 TB" — TB once the number of gigabytes stops reading well. */
function storageLabel(bytes: number): string {
  const gb = bytes / GB;
  if (gb >= 1024) return `${Math.round(gb / 1024)} TB`;
  return `${Math.round(gb)} GB`;
}

/**
 * What a plan holds, from the limits the server enforces — what the App
 * Store screen promises, so it can only promise what the server gives.
 */
function limitLines(plan: PlanInfo): string[] {
  const lines = [`${storageLabel(plan.storageBytes)} cloud storage`];
  if (plan.downloadBytesPerMonth !== undefined) {
    lines.push(
      plan.downloadBytesPerMonth === null
        ? 'Unlimited client downloads'
        : `${storageLabel(plan.downloadBytesPerMonth)} of client downloads a month`,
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
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-PH', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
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
  const { plans, isLoading, loadFailed: plansFailed, refetch: refetchPlans } = usePlans();
  const { usage } = useUsage();
  const { billing } = useBilling();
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
  const rawPlan = billing?.plan ?? usage?.plan ?? 'free';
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

  const upgrade = (plan: PlanInfo) => {
    setStarting(plan.name);
    subscribe.mutate(plan.name, {
      onSuccess: async ({ checkoutUrl }) => {
        if (!checkoutUrl) {
          Alert.alert(
            'Checkout unavailable',
            'PayMongo did not return a payment page. Nothing has been charged — try again in a moment.',
          );
          return;
        }
        // The system browser, not an in-app view: this is a payment page, and
        // people should be able to see the address bar it is on.
        await Linking.openURL(checkoutUrl);
      },
      onError: (err: any) =>
        Alert.alert(
          'Could not start checkout',
          err?.message || 'Please try again.',
        ),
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
      Alert.alert('Could not start the purchase', err?.message || 'Please try again.');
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
        Alert.alert(`You are on ${plan.label}`, 'Your new limits are live.');
      }
    } catch {
      // Apple has the payment; the server has not heard yet. The transaction
      // stays unfinished, and the next launch sends it again.
      Alert.alert(
        'Almost done',
        'Apple took the payment, but Virgo could not confirm it yet. Your plan is added on its own the next time Virgo opens with a connection.',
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
        Alert.alert('Nothing to restore', 'This Apple Account has no Virgo plan.');
        return;
      }
      const claim = await settleTransactions(current);
      await refreshPlanQueries(queryClient);
      if (claim?.refused.length) {
        Alert.alert('Not restored', claim.refused[0]);
      } else {
        const label = plans.find((p) => p.name === claim?.plan)?.label ?? claim?.plan;
        Alert.alert('Restored', `You are on ${label}.`);
      }
    } catch (err: any) {
      Alert.alert('Could not restore', err?.message || 'Please try again.');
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

  const confirmCancel = () => {
    Alert.alert(
      'Cancel your plan?',
      `You keep everything until ${
        dateLabel(subscription?.currentPeriodEnd ?? null) || 'the end of the period'
      }, which you have already paid for. After that the account returns to Free.`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel plan',
          style: 'destructive',
          onPress: () =>
            cancelPlan.mutate('other', {
              onError: (err: any) =>
                Alert.alert('Could not cancel', err?.message || 'Please try again.'),
            }),
        },
      ],
    );
  };

  const canPay = appleStore?.canMakePayments() ?? false;

  const cardShadow = {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  } as const;

  /** What the subscription card says about the period. */
  const periodLine = (): string => {
    if (!subscription) return '';
    const until = dateLabel(subscription.currentPeriodEnd);
    if (billedByApple) {
      if (subscription.status === 'past_due') {
        return 'Apple could not charge your payment method. Update it in Settings → your name → Payment & Shipping to keep your plan.';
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
      return comparing ? (
        <View className="mt-4 rounded-xl py-3 items-center bg-muted">
          <Text className="text-muted-foreground text-sm font-bold">Your plan</Text>
        </View>
      ) : null;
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

      return (
        <Pressable
          onPress={() => void buyFromApple(plan, product)}
          disabled={starting !== null || !canPay}
          accessibilityRole="button"
          className={`mt-4 rounded-xl py-3 items-center active:scale-[0.97] ${
            canPay ? 'bg-action' : 'bg-muted'
          }`}
        >
          <Text className={`text-sm font-bold ${canPay ? 'text-white' : 'text-muted-foreground'}`}>
            {!canPay
              ? 'Purchases are turned off on this iPhone'
              : starting === plan.name
                ? 'Waiting for the App Store…'
                : switching
                  ? `Switch to ${plan.label}`
                  : `Subscribe for ${pricePerPeriod(product)}`}
          </Text>
        </Pressable>
      );
    }

    if (!SELLS_PLANS_HERE) return null;
    if (plan.comingSoon) {
      return (
        <View className="mt-4 rounded-xl py-3 items-center bg-muted">
          <Text className="text-muted-foreground text-sm font-bold">Not available yet</Text>
        </View>
      );
    }
    if (planPrice(plan) === 0) return null;
    return (
      <Pressable
        onPress={() => upgrade(plan)}
        disabled={starting !== null || billing?.paymentsEnabled === false}
        className={`mt-4 rounded-xl py-3 items-center active:scale-[0.97] ${
          billing?.paymentsEnabled === false ? 'bg-muted' : 'bg-action'
        }`}
      >
        <Text
          className={`text-sm font-bold ${
            billing?.paymentsEnabled === false ? 'text-muted-foreground' : 'text-white'
          }`}
        >
          {billing?.paymentsEnabled === false
            ? 'Payments unavailable'
            : starting === plan.name
              ? 'Opening checkout…'
              : `Get ${plan.label}`}
        </Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60 }}
      >
        <View className="px-5 pt-4 pb-2 flex-row items-center gap-3">
          <Pressable accessibilityRole="button" accessibilityLabel="Back"
            onPress={() => router.back()}
            className="w-11 h-11 rounded-2xl bg-card items-center justify-center active:scale-[0.94]"
            style={cardShadow}
          >
            <ArrowLeftIcon size={18} className="text-foreground" />
          </Pressable>
          <View className="flex-1">
            <Text className="text-foreground text-[22px] font-bold tracking-tight">
              {comparing ? 'Plans' : 'Your plan'}
            </Text>
            <Text className="text-muted-foreground text-sm mt-0.5">
              {appleSells
                ? 'Billed through your Apple Account. Cancel any time.'
                : SELLS_PLANS_HERE
                  ? 'Billed monthly. Cancel any time.'
                  : 'What your plan includes.'}
            </Text>
          </View>
        </View>

        {/* What they are on, when it renews, and how to change it. A PayMongo
            plan stays here after cancelling, to say when access ends; Apple
            says that in its own sheet. */}
        {subscription &&
          (billedByApple ? live : subscription.status !== 'incomplete') && (
          <View
            className="mx-5 mt-5 rounded-2xl p-4 bg-card"
            style={{ ...cardShadow, borderWidth: 1, borderColor: '#B66A4033' }}
          >
            <Text className="text-foreground text-sm font-bold">
              {plans.find((p) => p.name === subscription.planName)?.label ??
                subscription.planName}
              <Text className="text-muted-foreground font-normal">
                {'  '}
                {formatMoney(subscription.amountMinor, subscription.currency)} a month
              </Text>
            </Text>
            <Text className="text-muted-foreground text-xs mt-1 leading-4">{periodLine()}</Text>

            {billedByApple ? (
              // Only Apple can change or cancel it, and only on the iPhone.
              appleStore ? (
                <Pressable
                  onPress={() => void manageWithApple()}
                  accessibilityRole="button"
                  className="mt-3 rounded-xl py-2.5 items-center bg-muted active:scale-[0.97]"
                >
                  <Text className="text-foreground text-xs font-bold">Manage subscription</Text>
                </Pressable>
              ) : (
                <Text className="text-muted-foreground text-xs mt-2 leading-4">
                  Billed by Apple. Change or cancel it on your iPhone: {APPLE_SETTINGS_PATH}.
                </Text>
              )
            ) : (
              !subscription.cancelledAt &&
              live && (
                <Pressable
                  onPress={confirmCancel}
                  disabled={cancelPlan.isPending}
                  className="mt-3 rounded-xl py-2.5 items-center bg-muted active:scale-[0.97]"
                >
                  <Text className="text-foreground text-xs font-bold">
                    {cancelPlan.isPending ? 'Cancelling…' : 'Cancel plan'}
                  </Text>
                </Pressable>
              )
            )}
          </View>
        )}

        {isLoading && plans.length === 0 ? (
          <View className="pt-16 items-center">
            <ActivityIndicator size="small" color="#B66A40" />
          </View>
        ) : plansFailed && plans.length === 0 ? (
          // Not an empty screen with only the footnote on it.
          <LoadFailed
            what={comparing ? 'the plans' : 'your plan'}
            onRetry={() => void refetchPlans()}
            compact
          />
        ) : (
          <View className="px-5 mt-5 gap-4">
            {shownPlans.map((plan) => {
              const isCurrent = plan === yourPlan;
              const product = appleSells ? apple.productFor(plan) : undefined;
              // Freelance is the first paid step up from Free.
              const highlight = plan.name === 'freelance' && !isCurrent;

              return (
                <View
                  key={plan.name}
                  className={`rounded-2xl p-5 border-2 ${
                    isCurrent
                      ? 'border-[#6B8E4E] bg-card'
                      : highlight
                        ? 'border-primary bg-card'
                        : 'border-transparent bg-card'
                  }`}
                  style={cardShadow}
                >
                  <View className="flex-row items-start justify-between">
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center gap-2">
                        <Text className="text-foreground text-base font-bold">
                          {plan.label}
                        </Text>
                        {isCurrent && (
                          <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: '#6B8E4E18' }}>
                            <Text style={{ color: '#6B8E4E', fontSize: 10, fontWeight: '700' }}>
                              CURRENT
                            </Text>
                          </View>
                        )}
                        {/* Never on your own plan: one granted ahead of its
                            launch is yours now, not "coming soon". Never on an
                            iPhone, which lists only what Apple sells. */}
                        {SELLS_PLANS_HERE && plan.comingSoon && !isCurrent && (
                          <View className="rounded-full px-2 py-0.5 bg-muted">
                            <Text className="text-muted-foreground text-[10px] font-bold">
                              COMING SOON
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text className="text-muted-foreground text-xs mt-1">
                        {storageLabel(plan.storageBytes)} cloud storage
                      </Text>
                    </View>

                    {/* No prices where they cannot be paid: see SELLS_PLANS_HERE. */}
                    {product ? (
                      <View className="items-end">
                        <Text className="text-foreground text-2xl font-extrabold">
                          {product.displayPrice}
                        </Text>
                        <Text className="text-muted-foreground text-[11px]">
                          /{product.periodUnit ?? 'month'}
                        </Text>
                      </View>
                    ) : (
                      SELLS_PLANS_HERE && (
                        <View className="items-end">
                          <Text className="text-foreground text-2xl font-extrabold">
                            {plan.comingSoon ? '—' : priceLabel(plan)}
                          </Text>
                          {(planPrice(plan) ?? 0) > 0 && !plan.comingSoon && (
                            <Text className="text-muted-foreground text-[11px]">/month</Text>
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
                        <CheckIcon
                          size={13}
                          className={highlight ? 'text-primary' : 'text-[#6B8E4E]'}
                        />
                        <Text className="text-muted-foreground text-xs flex-1">{f}</Text>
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
          <View className="mx-5 mt-5 gap-3">
            {appleSells && (
              <Text className="text-muted-foreground text-[11px] leading-4">
                Payment is charged to your Apple Account when you confirm. A plan renews
                automatically each month unless it is cancelled at least 24 hours before the
                end of the period, and the renewal is charged in the 24 hours before then.
                Change or cancel it any time in {APPLE_SETTINGS_PATH}.
              </Text>
            )}
            <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
              <Pressable onPress={() => void restore()} disabled={restoring} accessibilityRole="button">
                <Text className="text-primary text-xs font-semibold">
                  {restoring ? 'Restoring…' : 'Restore purchases'}
                </Text>
              </Pressable>
              <Pressable onPress={() => router.push('/legal')} accessibilityRole="link">
                <Text className="text-primary text-xs font-semibold">Terms of Use</Text>
              </Pressable>
              <Pressable onPress={() => router.push('/legal?tab=privacy')} accessibilityRole="link">
                <Text className="text-primary text-xs font-semibold">Privacy Policy</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View
          className="mx-5 mt-5 flex-row items-start gap-3 bg-card rounded-2xl px-4 py-3.5"
          style={cardShadow}
        >
          <InfoIcon size={14} className="text-muted-foreground" />
          <Text className="text-muted-foreground text-xs flex-1 leading-5">
            Album limits are per workspace. Storage counts every photo, video and
            audio file you have uploaded, across all workspaces.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
