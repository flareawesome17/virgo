import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { billingApi, queryKeys, usageApi, type AppleClaim, type PlanInfo } from '@/src/api';
import { billingKeys } from '@/src/hooks/useBilling';
import { plansQueryKey } from '@/src/hooks/useUsage';
import { appleStore, type StoreProduct, type StoreTransaction } from './apple-store';
import { SELLS_PLANS_HERE, SELLS_THROUGH_APPLE } from './store-purchasing';

/**
 * The App Store's products for these plans, priced by Apple. Empty outside
 * iPhone builds with the StoreKit module, and while the App Store has none —
 * before the Paid Apps Agreement, before the products are made, or offline.
 */
export function useAppleProducts(plans: PlanInfo[]) {
  const ids = useMemo(
    () => [...new Set(plans.flatMap((plan) => plan.appleProductIds ?? []))].sort(),
    [plans],
  );
  const query = useQuery({
    queryKey: ['apple-products', ids.join(',')],
    queryFn: () => appleStore!.products(ids),
    enabled: SELLS_THROUGH_APPLE && ids.length > 0,
    staleTime: 10 * 60_000,
  });
  const products = useMemo(() => query.data ?? [], [query.data]);
  return {
    ...query,
    products,
    productFor: (plan: PlanInfo): StoreProduct | undefined =>
      products.find((product) => plan.appleProductIds?.includes(product.id)),
  };
}

/**
 * Whether "Plans", "Upgrade storage" and "See plans" belong on screen: on the
 * web, and on an iPhone once the App Store has returned something to sell.
 * Never a link to a plans screen with nothing on it to buy — App Review reads
 * that as an upgrade that does not work.
 */
export function useShowsPlans(): boolean {
  const plans = useQuery({
    queryKey: plansQueryKey,
    queryFn: () => usageApi.plans(),
    enabled: SELLS_THROUGH_APPLE,
    staleTime: 60_000,
  });
  const { products } = useAppleProducts(plans.data?.data ?? []);
  return SELLS_PLANS_HERE || products.length > 0;
}

/** The server takes at most this many in one request. */
const BATCH = 10;

/**
 * Sends App Store transactions to the server and, once it has them, marks
 * them finished.
 *
 * In that order on purpose. A transaction left unfinished comes back from
 * StoreKit at the next launch, so if the request fails — no signal, the server
 * down for a deploy — nothing is lost: it is sent again then. Finishing first
 * would make a paid-for plan depend on this one request.
 *
 * Throws when the server could not be reached; resolves with what it made of
 * them otherwise, refusals included.
 */
export async function settleTransactions(list: StoreTransaction[]): Promise<AppleClaim | null> {
  if (!appleStore || list.length === 0) return null;

  const unique = [...new Map(list.map((t) => [t.transactionId, t])).values()];
  let last: AppleClaim | null = null;
  for (let i = 0; i < unique.length; i += BATCH) {
    const batch = unique.slice(i, i + BATCH);
    const claim = await billingApi.claimApple(batch.map((t) => t.jws));
    last = {
      plan: claim.plan,
      applied: (last?.applied ?? 0) + claim.applied,
      refused: [...new Set([...(last?.refused ?? []), ...claim.refused])],
    };
    // A refused one is finished too: the server has given its answer, and
    // offering it again at every launch would only get the same one.
    await Promise.all(batch.map((t) => appleStore!.finish(t.transactionId).catch(() => false)));
  }
  return last;
}

/** Everything on screen that depends on the plan. */
export function refreshPlanQueries(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: billingKeys.status }),
    queryClient.invalidateQueries({ queryKey: ['me', 'usage'] }),
    queryClient.invalidateQueries({ queryKey: ['plans'] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.auth.all }),
  ]);
}

/**
 * Keeps the server up to date with the App Store while someone is signed in.
 *
 * - At launch: every transaction never delivered (the app closed between
 *   paying and the server hearing of it), and what this Apple ID is entitled
 *   to now — which also repairs a renewal whose notification never reached
 *   the server.
 * - While open: whatever StoreKit reports on its own — a renewal, an Ask to
 *   Buy approval, a purchase made on another device.
 *
 * Quiet: a refusal here (the subscription belongs to another Virgo account on
 * the same Apple ID) is told on the Plans screen, where the person asked,
 * never as a surprise at launch.
 */
export function useApplePurchaseSync(userId: string | undefined): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const store = appleStore;
    if (!store || !userId) return;
    let stopped = false;

    const send = async (list: StoreTransaction[]) => {
      try {
        const claim = await settleTransactions(list);
        if (claim && !stopped) await refreshPlanQueries(queryClient);
      } catch {
        // Left unfinished, so it is offered again at the next launch.
      }
    };

    void (async () => {
      try {
        const [unfinished, current] = await Promise.all([
          store.unfinished(),
          store.currentEntitlements(),
        ]);
        if (!stopped) await send([...unfinished, ...current]);
      } catch {
        // StoreKit unavailable for the moment; the next launch tries again.
      }
    })();

    const subscription = store.addListener('transaction', (transaction) => {
      void send([transaction]);
    });
    return () => {
      stopped = true;
      subscription.remove();
    };
  }, [userId, queryClient]);
}
