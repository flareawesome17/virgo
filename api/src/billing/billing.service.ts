import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../database/database.service';
import { MailConfig } from '../mail/mail.config';
import { NotifyService } from '../notifications/notify.service';
import {
  APPLE_PRODUCTS,
  planInfo,
  PURCHASE_REFUSAL,
  type PlanInfo,
} from '../quota/quota.config';
import { PayMongoClient, PayMongoError } from './paymongo.client';
import { accountsOutOfStep, ENTITLED_SQL, refreshPlan, type PlanChange } from './plan-resolution';

/**
 * PayMongo's own vocabulary, stored verbatim, plus two words of ours:
 * 'expired' (a period that ran out without renewing) and 'revoked' (refunded
 * or taken back by Apple).
 */
export type SubscriptionStatus =
  | 'incomplete'
  | 'incomplete_cancelled'
  | 'active'
  | 'past_due'
  | 'unpaid'
  | 'cancelled'
  | 'expired'
  | 'revoked';

/** Which store took the money. */
export type BillingProvider = 'paymongo' | 'apple';

export interface SubscriptionRow {
  id: string;
  user_id: string;
  provider: BillingProvider;
  /** PayMongo's id, or Apple's originalTransactionId. */
  provider_id: string;
  plan_name: string;
  status: SubscriptionStatus;
  amount_minor: number;
  currency: string;
  /** 'subscription' auto-renews; 'one_time' is a single month. */
  kind: 'subscription' | 'one_time';
  current_period_end: Date | null;
  cancelled_at: Date | null;
  created_at: Date;
  /** App Store only, below. */
  product_id: string | null;
  environment: string | null;
  renews_to_product_id: string | null;
  grace_until: Date | null;
  billing_retry: boolean;
  revoked_at: Date | null;
  latest_transaction_id: string | null;
  latest_purchase_at: Date | null;
  latest_signed_at: Date | null;
  renewal_signed_at: Date | null;
}

/**
 * Said whenever someone tries to change or cancel, anywhere but the iPhone, a
 * plan they bought through Apple. Only Apple can cancel or change an App
 * Store subscription, and only the person can ask it to.
 */
export const APPLE_MANAGED =
  'This plan is billed by Apple. Change or cancel it on your iPhone: Settings → your name → Subscriptions.';

/** A subscription still entitled to its plan. */
const ENTITLED: SubscriptionStatus[] = ['active', 'past_due'];

/**
 * A subscription PayMongo may still charge: entitled, or behind on payment and
 * being retried. `incomplete` has no card on it yet.
 */
const CAN_CHARGE: SubscriptionStatus[] = [...ENTITLED, 'unpaid'];

/** Which app the customer is paying from, so they are sent back to it. */
export type BillingPlatform = 'web' | 'mobile';

/**
 * Paid plans.
 *
 * PayMongo is the provider — it is the Philippine option, and it settles PHP
 * only, which is why every amount here is in centavos.
 *
 * The shape of a subscription there is: a Plan (created once per tier), a
 * Customer (once per user), and a Subscription joining the two. Creating the
 * subscription returns it as `incomplete` with a setup_intent carrying a URL
 * where the customer enters their card; it becomes `active` when they finish,
 * and PayMongo tells us so by webhook.
 *
 * So nothing here marks an account as paid. The webhook does. A client that
 * lies about having completed checkout gets nothing, and a customer who closes
 * the tab at the wrong moment still gets what they paid for.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  /** Provider plan ids, resolved once per tier and cached for the process. */
  private readonly planIds = new Map<string, string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly paymongo: PayMongoClient,
    private readonly notifier: NotifyService,
    private readonly mailConfig: MailConfig,
    private readonly config: ConfigService,
  ) {}

  get isConfigured(): boolean {
    return this.paymongo.isConfigured;
  }

  /**
   * Where PayMongo sends the customer once they are done.
   *
   * A *return* URL, not the webhook — this is a page a person looks at, and
   * pointing it at the webhook endpoint sends them to a machine endpoint that
   * answers 401 to a browser.
   *
   * Chosen from the platform the client declares, never from a URL the client
   * supplies: a caller-controlled redirect on a payment page is how a phishing
   * flow gets built.
   */
  private returnUrls(platform: BillingPlatform): { success: string; cancel: string } {
    if (platform === 'mobile') {
      // A deep link back into the app. `virgo` is the scheme in app.json, and
      // /settings/storage/plans is the real route — the (app) group does not
      // appear in the path.
      const base = this.config.get<string>(
        'PAYMONGO_RETURN_URL_MOBILE',
        'virgo://settings/storage/plans',
      );
      const join = base.includes('?') ? '&' : '?';
      return { success: `${base}${join}paid=1`, cancel: base };
    }

    const base = this.config.get<string>(
      'PAYMONGO_RETURN_URL_WEB',
      `${this.mailConfig.appUrl}/settings/plans`,
    );
    const join = base.includes('?') ? '&' : '?';
    return { success: `${base}${join}paid=1`, cancel: base };
  }

  /**
   * Whether this PayMongo account can actually take a subscription.
   *
   * Subscriptions are off until PayMongo support switch them on, and the only
   * honest way to know is to ask. Used by the health endpoint so the answer is
   * a fact about the live account rather than an assumption.
   */
  async capability(): Promise<{
    configured: boolean;
    mode: 'test' | 'live';
    subscriptionsEnabled: boolean;
    detail: string;
  }> {
    const base = {
      configured: this.paymongo.isConfigured,
      mode: this.paymongo.isTestMode ? ('test' as const) : ('live' as const),
    };

    if (!this.paymongo.isConfigured) {
      return { ...base, subscriptionsEnabled: false, detail: 'PAYMONGO_SECRET_KEY is not set' };
    }

    try {
      await this.paymongo.request('GET', '/subscriptions/plans?limit=1');
      return { ...base, subscriptionsEnabled: true, detail: 'Subscriptions are enabled' };
    } catch (err) {
      // PayMongo's own words when it is an account-configuration problem: the
      // real one is "no subscription payment methods are configured for this
      // organization", which is more actionable than anything paraphrased.
      const detail =
        err instanceof PayMongoError && err.isNotEnabled
          ? `${err.message} — contact support@paymongo.com to enable subscriptions on this account`
          : `Could not reach PayMongo: ${(err as Error).message}`;
      return { ...base, subscriptionsEnabled: false, detail };
    }
  }

  /** The name a tier is stored under at PayMongo. Also how it is found again. */
  private providerPlanName(plan: PlanInfo): string {
    // The amount is in the name on purpose: changing the price means a new
    // plan at PayMongo — theirs are immutable — and this is what stops a price
    // change from silently reusing the plan at the old amount.
    return `Virgo ${plan.label} (${plan.currency} ${plan.priceMinor})`;
  }

  /**
   * The provider's id for a tier, creating the plan the first time.
   *
   * Matched by name against what already exists before creating, because
   * PayMongo will happily hold two plans with the same name and price, and a
   * redeploy — or a second instance booting — would otherwise make one every
   * time.
   */
  private async providerPlanId(plan: PlanInfo): Promise<string> {
    const cached = this.planIds.get(plan.name);
    if (cached) return cached;

    const wanted = this.providerPlanName(plan);

    const existing = await this.paymongo.list<{
      name: string;
      amount: number;
      status?: string;
    }>('/subscriptions/plans?limit=100');

    const match = existing.find(
      (row) =>
        row.attributes.name === wanted &&
        row.attributes.amount === plan.priceMinor &&
        row.attributes.status !== 'archived',
    );
    if (match) {
      this.planIds.set(plan.name, match.id);
      return match.id;
    }

    const created = await this.paymongo.request<{ name: string }>(
      'POST',
      '/subscriptions/plans',
      {
        name: wanted,
        description: `Virgo ${plan.label} — billed monthly`,
        amount: plan.priceMinor,
        currency: plan.currency,
        interval: 'monthly',
        interval_count: 1,
      },
    );

    this.planIds.set(plan.name, created.id);
    this.logger.log(`Created PayMongo plan ${created.id} for ${plan.name}`);
    return created.id;
  }

  /**
   * A phone number in the shape PayMongo accepts, or null.
   *
   * They want `+63` followed by ten digits and reject anything else, including
   * the `0917…` form every Filipino actually writes. Sending the stored value
   * verbatim is what made checkout fail with "Phone number accepts numbers and
   * the plus sign only".
   *
   * Null rather than a placeholder when it cannot be salvaged: the field is
   * optional at PayMongo, and inventing a number to satisfy a validator puts
   * a stranger's phone number on somebody's receipt.
   */
  private normalizePhone(raw: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');

    // 09171234567 -> 9171234567
    const local = digits.startsWith('0') ? digits.slice(1) : digits;
    // 639171234567 -> 9171234567
    const national = local.startsWith('63') ? local.slice(2) : local;

    // A PH mobile number is 10 digits and starts with 9.
    return /^9\d{9}$/.test(national) ? `+63${national}` : null;
  }

  /** The user's PayMongo customer, created once and reused. */
  private async providerCustomerId(userId: string): Promise<string> {
    const user = await this.db.queryOne<{
      email: string;
      display_name: string | null;
      phone: string | null;
      paymongo_customer_id: string | null;
    }>(
      `select email, display_name, phone, paymongo_customer_id
         from users where id = $1`,
      [userId],
    );
    if (!user) throw new NotFoundException('Account not found');
    if (user.paymongo_customer_id) return user.paymongo_customer_id;

    const name = (user.display_name ?? user.email.split('@')[0]).trim();
    const [first, ...rest] = name.split(/\s+/);
    const phone = this.normalizePhone(user.phone);

    const customer = await this.paymongo.request<{ email: string }>(
      'POST',
      '/customers',
      {
        first_name: first || 'Virgo',
        last_name: rest.join(' ') || 'Member',
        email: user.email,
        // Phone is optional at PayMongo, so an unusable one is left out
        // entirely rather than guessed at. Email is always present — it is
        // how the account was created — so it is the reliable default_device.
        ...(phone ? { phone } : {}),
        default_device: 'email',
      },
    );

    await this.db.query(
      'update users set paymongo_customer_id = $2, updated_at = now() where id = $1',
      [userId, customer.id],
    );
    return customer.id;
  }

  /**
   * Starts a subscription, returning where to send the customer to pay.
   *
   * The returned URL is PayMongo's — the card never touches this server, which
   * is the entire reason for doing it this way rather than taking card details
   * ourselves.
   */
  async subscribe(
    userId: string,
    planName: string,
    platform: BillingPlatform = 'web',
  ): Promise<{
    subscriptionId: string;
    status: string;
    checkoutUrl: string | null;
    /** False when this bought a single month rather than a subscription. */
    renews: boolean;
  }> {
    if (!this.paymongo.isConfigured) {
      throw new ServiceUnavailableException(
        'Payments are not configured on this server.',
      );
    }

    const plan = planInfo(planName);
    if (!plan || plan.comingSoon || plan.priceMinor <= 0) {
      throw new BadRequestException(PURCHASE_REFUSAL);
    }

    const live = await this.liveSubscription(userId);
    // Paying twice for one account, through two stores, is the thing to stop
    // before it happens: neither store can refund the other's charge.
    if (live?.provider === 'apple') {
      throw new ConflictException(APPLE_MANAGED);
    }
    if (live && live.plan_name === planName) {
      throw new ConflictException(`You are already on ${plan.label}.`);
    }
    if (live) {
      throw new ConflictException(
        'Cancel your current plan before starting a different one.',
      );
    }

    try {
      return await this.subscribeRecurring(userId, plan);
    } catch (err) {
      if (!(err instanceof PayMongoError) || !err.isNotEnabled) throw err;

      // Subscriptions are switched on by PayMongo support, per account. Until
      // that happens the recurring endpoints 404, and refusing to sell
      // anything would be the wrong answer — so the customer buys a month at a
      // time instead. The moment PayMongo enables it, the branch above starts
      // succeeding and new customers auto-renew with no code change.
      this.logger.warn(
        'Subscriptions are not enabled on this PayMongo account; falling back to a one-month checkout',
      );
      return this.subscribeOneMonth(userId, plan, platform);
    }
  }

  /** The real thing: an auto-renewing PayMongo subscription. */
  private async subscribeRecurring(
    userId: string,
    plan: PlanInfo,
  ): Promise<{
    subscriptionId: string;
    status: string;
    checkoutUrl: string | null;
    renews: boolean;
  }> {
    // Sequential, not Promise.all. The plan lookup is what discovers whether
    // subscriptions are enabled at all, and it has to run first: in parallel,
    // a customer problem — a phone PayMongo will not accept, say — rejects the
    // pair with an error that is not "not enabled", so the caller rethrows and
    // the one-month fallback never gets a chance. The one-time path needs no
    // customer, so creating one before knowing which path we are on is both
    // wasteful and, as it turned out, a way to fail checkout outright.
    const planId = await this.providerPlanId(plan);
    const customerId = await this.providerCustomerId(userId);

    const created = await this.paymongo.request<{
      status: SubscriptionStatus;
      setup_intent?: { next_action?: { redirect?: { url?: string } } };
    }>('POST', '/subscriptions', { customer_id: customerId, plan_id: planId });

    await this.record(
      userId,
      created.id,
      plan,
      created.attributes.status,
      'subscription',
      null,
    );

    return {
      subscriptionId: created.id,
      status: created.attributes.status,
      // Where the customer enters their card. Absent only if PayMongo
      // considers the subscription already payable.
      checkoutUrl:
        created.attributes.setup_intent?.next_action?.redirect?.url ?? null,
      renews: true,
    };
  }

  /**
   * One month, bought through a hosted Checkout Session.
   *
   * Nothing is granted here either — `checkout_session.payment.paid` is what
   * grants it, and the metadata is how that webhook knows who paid for what.
   */
  private async subscribeOneMonth(
    userId: string,
    plan: PlanInfo,
    platform: BillingPlatform,
  ): Promise<{
    subscriptionId: string;
    status: string;
    checkoutUrl: string | null;
    renews: boolean;
  }> {
    const { success, cancel } = this.returnUrls(platform);

    const session = await this.paymongo.request<{
      checkout_url: string;
    }>('POST', '/v2/checkout_sessions', {
      line_items: [
        {
          name: `Virgo ${plan.label} — 1 month`,
          amount: plan.priceMinor,
          currency: plan.currency,
          quantity: 1,
        },
      ],
      payment_method_types: ['card', 'gcash', 'paymaya', 'grab_pay'],
      success_url: success,
      cancel_url: cancel,
      description: `Virgo ${plan.label}, one month`,
      send_email_receipt: true,
      // Comes back on the webhook. Without it the payment cannot be tied to an
      // account — PayMongo knows a card was charged, not who to upgrade.
      metadata: { user_id: userId, plan: plan.name },
    });

    await this.record(
      userId,
      session.id,
      plan,
      'incomplete',
      'one_time',
      null,
    );

    return {
      subscriptionId: session.id,
      status: 'incomplete',
      checkoutUrl: session.attributes.checkout_url,
      renews: false,
    };
  }

  private async record(
    userId: string,
    providerId: string,
    plan: PlanInfo,
    status: SubscriptionStatus,
    kind: 'subscription' | 'one_time',
    periodEnd: Date | null,
  ): Promise<void> {
    await this.db.query(
      `insert into subscriptions
         (user_id, provider_id, plan_name, status, amount_minor, currency, kind,
          current_period_end)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (provider_id) do update
         set status = excluded.status,
             -- Coalesced, not overwritten: subscribe() inserts the row with no
             -- period end, and the paid webhook is what fills it in. Taking
             -- excluded.* unconditionally would then wipe it on the next
             -- status update and the plan would look unpaid-for.
             current_period_end =
               coalesce(excluded.current_period_end, subscriptions.current_period_end),
             updated_at = now()`,
      [
        userId,
        providerId,
        plan.name,
        status,
        plan.priceMinor,
        plan.currency,
        kind,
        periodEnd,
      ],
    );
  }

  /**
   * The subscription currently entitling this account to its plan, if any,
   * from either store. A one-off month or an App Store period that has run out
   * is not live, whatever its stored status still says. Nor is a PayMongo plan
   * already cancelled: it still pays for the plan to its end date, but there
   * is nothing left to cancel, and a new plan may start alongside it.
   */
  async liveSubscription(userId: string): Promise<SubscriptionRow | null> {
    return this.db.queryOne<SubscriptionRow>(
      `select * from subscriptions
        where user_id = $1 and ${ENTITLED_SQL} and status <> 'cancelled'
        order by created_at desc limit 1`,
      [userId],
    );
  }

  /**
   * Recalculates an account's plan from everything that pays for it.
   * See refreshPlan; exposed here for the App Store side and the console.
   */
  async refreshPlan(userId: string): Promise<PlanChange | null> {
    const change = await refreshPlan(this.db, userId);
    if (change) this.logger.log(`${userId}: ${change.from} -> ${change.to}`);
    return change;
  }

  /** What the billing screen shows. */
  async status(userId: string): Promise<{
    plan: string;
    planSince: string | null;
    subscription: {
      id: string;
      /** Where it is managed: PayMongo here, or Apple on the iPhone. */
      provider: BillingProvider;
      planName: string;
      status: SubscriptionStatus;
      amountMinor: number;
      currency: string;
      renews: boolean;
      currentPeriodEnd: string | null;
      cancelledAt: string | null;
      /**
       * App Store only: the plan it moves to at the next renewal, when the
       * person chose a lower one. Null when it renews as it is.
       */
      renewsToPlan: string | null;
    } | null;
    paymentsEnabled: boolean;
  }> {
    const user = await this.db.queryOne<{ plan: string; plan_since: Date | null }>(
      'select plan, plan_since from users where id = $1',
      [userId],
    );

    // The live one first, then the most recent, entitled or not: somebody who
    // just cancelled should still see when their access ends.
    const row = await this.db.queryOne<SubscriptionRow>(
      `select * from subscriptions where user_id = $1
        order by ${ENTITLED_SQL} desc, created_at desc limit 1`,
      [userId],
    );

    const renewsTo = row?.renews_to_product_id
      ? (APPLE_PRODUCTS[row.renews_to_product_id] ?? null)
      : null;

    return {
      plan: user?.plan ?? 'free',
      planSince: user?.plan_since?.toISOString() ?? null,
      subscription: row
        ? {
            id: row.provider_id,
            provider: row.provider,
            planName: row.plan_name,
            status: row.status,
            amountMinor: row.amount_minor,
            currency: row.currency,
            // The screen says "renews on" or "ends on" from this.
            renews:
              row.kind === 'subscription' &&
              !row.cancelled_at &&
              ENTITLED.includes(row.status),
            currentPeriodEnd: row.current_period_end?.toISOString() ?? null,
            cancelledAt: row.cancelled_at?.toISOString() ?? null,
            renewsToPlan: renewsTo && renewsTo !== row.plan_name ? renewsTo : null,
          }
        : null,
      paymentsEnabled: this.paymongo.isConfigured,
    };
  }

  /**
   * Cancels at PayMongo, then locally.
   *
   * The plan is *not* dropped to free here. They have paid to the end of the
   * period, and taking the storage away the moment they cancel would be theft
   * of the part they already bought. The scheduled sweep drops it when the
   * period actually ends.
   */
  async cancel(
    userId: string,
    reason?: string,
  ): Promise<{ cancelled: true; accessUntil: string | null }> {
    const live = await this.liveSubscription(userId);
    if (!live) throw new NotFoundException('You do not have a plan to cancel.');
    if (live.provider === 'apple') throw new ConflictException(APPLE_MANAGED);

    // A one-off month has nothing at PayMongo to cancel — it was paid for and
    // will simply not repeat. Calling their cancel endpoint with a checkout
    // session id would 404.
    if (live.kind === 'subscription') {
      await this.paymongo.request(
        'POST',
        `/subscriptions/${live.provider_id}/cancel`,
        {
          // Their enum; anything else is rejected.
          cancellation_reason: [
            'too_expensive',
            'missing_features',
            'switched_service',
            'unused',
            'other',
          ].includes(reason ?? '')
            ? reason
            : 'other',
        },
      );
    }

    await this.db.query(
      `update subscriptions
          set status = 'cancelled', cancelled_at = now(), updated_at = now()
        where id = $1`,
      [live.id],
    );

    this.logger.log(`Subscription ${live.provider_id} cancelled by ${userId}`);
    return {
      cancelled: true,
      accessUntil: live.current_period_end?.toISOString() ?? null,
    };
  }

  /**
   * Stops every auto-renewing plan on an account that is about to be deleted.
   *
   * The subscription rows go with the user (on delete cascade), but PayMongo
   * keeps its own copy and would go on charging a card that nobody can reach
   * any more: no account left to cancel from, and renewal webhooks for a
   * subscription this side no longer knows. So it runs before anything is
   * deleted, and any failure throws so the deletion stops.
   *
   * Only subscriptions that can still take money: a one-off month will not
   * repeat, and a cancelled one has already stopped.
   *
   * Only PayMongo's. An App Store subscription can be cancelled by nobody but
   * the person, in their iPhone's settings — Apple has no API for a server to
   * do it — so the app tells them before they delete, and Apple goes on
   * billing it until they do.
   */
  async cancelBeforeDeletion(userId: string): Promise<number> {
    const renewing = await this.db.query<SubscriptionRow>(
      `select * from subscriptions
        where user_id = $1
          and provider = 'paymongo'
          and kind = 'subscription'
          and cancelled_at is null
          and status = any($2::text[])`,
      [userId, CAN_CHARGE],
    );

    for (const row of renewing) {
      await this.paymongo.request('POST', `/subscriptions/${row.provider_id}/cancel`, {
        cancellation_reason: 'other',
      });
      this.logger.log(`Subscription ${row.provider_id} cancelled: account ${userId} is being deleted`);
    }
    return renewing.length;
  }

  // ─── Applied by the webhook ────────────────────────────────────────────────

  /**
   * Moves an account onto a tier.
   *
   * Only ever called from a verified webhook. Everything else in this class
   * asks PayMongo to do something; this is the one place that decides an
   * account is paid for.
   */
  async applyEntitlement(
    providerId: string,
    status: SubscriptionStatus,
    periodEnd: Date | null,
  ): Promise<void> {
    const row = await this.db.queryOne<SubscriptionRow>(
      `update subscriptions
          set status = $2,
              current_period_end = coalesce($3, current_period_end),
              updated_at = now()
        where provider_id = $1
        returning *`,
      [providerId, status, periodEnd],
    );
    if (!row) {
      this.logger.warn(`Webhook for unknown subscription ${providerId}`);
      return;
    }

    // Not simply "this plan, or free": an account can have something else
    // still paying for it — a plan given in the console, or one bought on the
    // iPhone — and this subscription ending must not take that away.
    const change = await this.refreshPlan(row.user_id);
    this.logger.log(`Subscription ${providerId} is ${status}`);

    // "Back on the free plan" only when it is: a comp or the other store may
    // still be paying.
    if (ENTITLED.includes(status) || change?.to === 'free') {
      await this.announce(row.user_id, status, row.plan_name);
    }
  }

  /** Tells the person their plan started, failed to renew or ended. */
  async announce(
    userId: string,
    status: SubscriptionStatus,
    planName: string,
  ): Promise<void> {
    const plan = planInfo(planName);
    const label = plan?.label ?? planName;

    const message =
      status === 'active'
        ? { title: `You are on ${label}`, body: 'Your new limits are live.' }
        : status === 'past_due'
          ? {
              title: 'Payment did not go through',
              body: `We could not charge your card for ${label}. Update it to keep your plan.`,
            }
          : status === 'unpaid' ||
              status === 'cancelled' ||
              status === 'expired' ||
              status === 'revoked'
            ? {
                title: `${label} has ended`,
                body: 'Your account is back on the free plan.',
              }
            : null;

    if (!message) return;

    await this.notifier.notify([userId], {
      topic: 'billing',
      ...message,
      data: { type: 'billing', status },
    });
  }

  /**
   * Drops accounts whose paid period has run out.
   *
   * A safety net, not the mechanism: PayMongo sends a webhook when a
   * subscription ends. But a webhook that never arrives — a deploy at the
   * wrong moment, an outage — would otherwise leave an account on a plan
   * nobody is paying for, indefinitely.
   */
  async expireLapsed(): Promise<number> {
    // One-off months that ran out. They used to stay 'active' for ever, and
    // the account kept the plan for ever with them.
    await this.db.query(
      `update subscriptions
          set status = 'expired', updated_at = now()
        where kind = 'one_time'
          and status = 'active'
          and current_period_end is not null
          and current_period_end < now()`,
      [],
    );

    // Then every account whose plan is not what its subscriptions and comp
    // add up to. This used to drop an account to free whenever it had any old
    // lapsed subscription — even with a newer one paying, or a plan given in
    // the console — and now recalculates instead.
    let changed = 0;
    for (const userId of await accountsOutOfStep(this.db)) {
      const change = await this.refreshPlan(userId);
      if (!change) continue;
      changed++;
      if (change.to === 'free') {
        await this.announce(userId, 'expired', change.from);
      }
    }
    if (changed > 0) {
      this.logger.log(`Recalculated ${changed} plan(s)`);
    }
    return changed;
  }

  /**
   * Grants a month from a paid Checkout Session.
   *
   * The one-off equivalent of applyEntitlement: same rule that only a verified
   * webhook grants anything, different provider object behind it.
   */
  async applyOneTimePayment(
    sessionId: string,
    userId: string,
    planName: string,
  ): Promise<void> {
    const plan = planInfo(planName);
    if (!plan) {
      this.logger.warn(`Paid session ${sessionId} names unknown plan ${planName}`);
      return;
    }

    // Extended from the current end rather than from now, so paying early
    // adds a month instead of throwing away the remainder.
    const existing = await this.liveSubscription(userId);
    const from =
      existing?.current_period_end && existing.current_period_end > new Date()
        ? existing.current_period_end
        : new Date();
    const until = new Date(from);
    until.setMonth(until.getMonth() + 1);

    // Claimed in one write, so the month is granted once. The webhook and
    // reconcile() both land here for the same paid session, and a webhook can
    // also arrive twice under different event ids; each used to add a month.
    // Only the caller whose update moves the row out of an unpaid state goes
    // on, and a session with no row yet (the checkout insert failed) is
    // inserted already paid by whichever caller gets there first.
    const claimed = await this.db.query<{ id: string }>(
      `update subscriptions
          set status = 'active', current_period_end = $2, updated_at = now()
        where provider_id = $1
          and user_id = $3
          and kind = 'one_time'
          and status in ('incomplete', 'incomplete_cancelled', 'past_due', 'unpaid')
        returning id`,
      [sessionId, until, userId],
    );
    if (claimed.length === 0) {
      const inserted = await this.db.query<{ id: string }>(
        `insert into subscriptions
           (user_id, provider_id, plan_name, status, amount_minor, currency, kind,
            current_period_end)
         values ($1, $2, $3, 'active', $4, $5, 'one_time', $6)
         on conflict (provider_id) do nothing
         returning id`,
        [userId, sessionId, plan.name, plan.priceMinor, plan.currency, until],
      );
      if (inserted.length === 0) {
        this.logger.log(`Paid session ${sessionId} was already applied`);
        return;
      }
    }
    await this.refreshPlan(userId);

    this.logger.log(
      `${userId} -> ${plan.name} until ${until.toISOString()} (session ${sessionId})`,
    );
    await this.announce(userId, 'active', plan.name);
  }

  /**
   * Asks PayMongo whether anything the caller started has since been paid.
   *
   * The webhook is the normal path, but it is a delivery to a URL somebody
   * typed into a dashboard, and it had been pointed at the web app instead of
   * the API — so four real payments sat unapplied while the account stayed on
   * free. A payment that has happened should not depend on that.
   *
   * Safe to call from a client because it does not believe the client: it asks
   * PayMongo about sessions this user actually started, and grants only what
   * PayMongo says was paid. The worst a caller can do by hammering it is make
   * their own account correct.
   */
  async reconcile(userId: string): Promise<{ applied: number; plan: string }> {
    const pending = await this.db.query<SubscriptionRow>(
      `select * from subscriptions
        where user_id = $1
          and provider = 'paymongo'
          and status in ('incomplete', 'past_due')
        order by created_at desc limit 10`,
      [userId],
    );

    let applied = 0;
    for (const row of pending) {
      try {
        if (row.kind === 'one_time') {
          // v1 to read, v2 to create. PayMongo's own split, verified against
          // the live API — /v2/checkout_sessions/{id} answers "the requested
          // route does not exist".
          const session = await this.paymongo.request<{
            payment_intent?: { attributes?: { status?: string }; status?: string };
            payments?: unknown[];
          }>('GET', `/v1/checkout_sessions/${row.provider_id}`);

          // Two signals, either sufficient. The session's own `status` is not
          // one of them — it reads 'active' meaning "not expired", including
          // on a session that has already been paid.
          const intent = session.attributes.payment_intent;
          const paid =
            intent?.attributes?.status === 'succeeded' ||
            intent?.status === 'succeeded' ||
            (session.attributes.payments?.length ?? 0) > 0;

          if (paid) {
            await this.applyOneTimePayment(row.provider_id, userId, row.plan_name);
            applied++;
          }
          continue;
        }

        const sub = await this.paymongo.request<{
          status: SubscriptionStatus;
          next_billing_schedule?: string;
        }>('GET', `/subscriptions/${row.provider_id}`);

        if (sub.attributes.status !== row.status) {
          const end = sub.attributes.next_billing_schedule
            ? new Date(sub.attributes.next_billing_schedule)
            : null;
          await this.applyEntitlement(row.provider_id, sub.attributes.status, end);
          applied++;
        }
      } catch (err) {
        // One unreadable session must not stop the others being checked.
        this.logger.warn(
          `Reconciling ${row.provider_id} failed: ${(err as Error).message}`,
        );
      }
    }

    const user = await this.db.queryOne<{ plan: string }>(
      'select plan from users where id = $1',
      [userId],
    );
    return { applied, plan: user?.plan ?? 'free' };
  }

  /** Records a webhook, returning false if it has already been handled. */
  async recordEvent(
    id: string,
    type: string,
    payload: unknown,
  ): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `insert into billing_events (id, type, payload) values ($1, $2, $3)
       on conflict (id) do nothing
       returning id`,
      [id, type, JSON.stringify(payload)],
    );
    return rows.length > 0;
  }
}
