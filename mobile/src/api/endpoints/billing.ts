import { api } from '../client';

export type SubscriptionStatus =
  | 'incomplete'
  | 'incomplete_cancelled'
  | 'active'
  | 'past_due'
  | 'unpaid'
  | 'cancelled'
  | 'expired'
  | 'revoked';

export interface BillingStatus {
  /** The tier in force right now. */
  plan: string;
  planSince: string | null;
  subscription: {
    id: string;
    /**
     * Where it was bought, and so where it is changed or cancelled: here
     * through PayMongo, or on the iPhone through Apple. Absent from an older
     * API, which only knew PayMongo.
     */
    provider?: 'paymongo' | 'apple';
    planName: string;
    status: SubscriptionStatus;
    /** Centavos. */
    amountMinor: number;
    currency: string;
    /** False when a single month was bought rather than a subscription. */
    renews: boolean;
    currentPeriodEnd: string | null;
    cancelledAt: string | null;
    /** Apple only: the lower plan it moves to at the next renewal. */
    renewsToPlan?: string | null;
  } | null;
  /** False when the server has no payment keys configured. */
  paymentsEnabled: boolean;
}

/** What the server made of purchases the App Store reported on an iPhone. */
export interface AppleClaim {
  /** The account's plan now. */
  plan: string;
  applied: number;
  /** Why any were not applied, ready to show. */
  refused: string[];
}

export interface StartedCheckout {
  subscriptionId: string;
  status: string;
  /** Where to send the customer to pay. Null if nothing is owed. */
  checkoutUrl: string | null;
  renews: boolean;
}

/**
 * Paid plans, through PayMongo.
 *
 * Nothing here grants anything. Starting a checkout returns a URL to send the
 * customer to; the plan changes only when PayMongo tells the server the money
 * arrived, which is a webhook the client is not part of. So after checkout the
 * right move is to refetch status, not to assume.
 */
export const billingApi = {
  status(): Promise<BillingStatus> {
    return api.get<BillingStatus>('/billing');
  },

  /**
   * Starts a checkout and returns where to send the customer.
   *
   * `platform` decides where PayMongo returns them afterwards — the web app,
   * or a deep link back into the mobile app. It is a name, not a URL: the
   * server owns the destinations, so a caller cannot redirect a payment page
   * anywhere it likes.
   */
  subscribe(plan: string, platform: 'web' | 'mobile' = 'web'): Promise<StartedCheckout> {
    return api.post<StartedCheckout>('/billing/subscribe', {
      body: { plan, platform },
    });
  },

  /**
   * Asks the server to check with PayMongo whether anything this user started
   * has since been paid, and to apply it.
   *
   * Called on the way back from checkout. It does not assert that a payment
   * happened — the server asks PayMongo and believes only PayMongo.
   */
  reconcile(): Promise<{ applied: number; plan: string }> {
    return api.post('/billing/reconcile');
  },

  /** Cancels. Access runs to the end of the period already paid for. */
  cancel(reason?: string): Promise<{ cancelled: true; accessUntil: string | null }> {
    return api.post('/billing/cancel', { body: reason ? { reason } : {} });
  },

  /**
   * Hands the server App Store transactions, exactly as StoreKit signed them,
   * after a purchase, a restore, or at launch. The server checks Apple's
   * signature and grants only what it confirms, to the account it was bought
   * on.
   */
  claimApple(transactions: string[]): Promise<AppleClaim> {
    return api.post<AppleClaim>('/billing/apple/transactions', {
      body: { transactions },
    });
  },
};
