import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AutoRenewStatus,
  VerificationException,
  VerificationStatus,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library';
import { DatabaseService } from '../../database/database.service';
import { APPLE_PRODUCTS, planInfo, planRank } from '../../quota/quota.config';
import { BillingService, type SubscriptionRow } from '../billing.service';
import type { PlanChange } from '../plan-resolution';
import { AppleStoreClient, type StoreEnvironment } from './apple-store.client';
import {
  sandboxAllows,
  sandboxPolicy,
  sandboxPolicyNotice,
  type SandboxPolicy,
} from './sandbox-policy';

/**
 * The notificationUUID a signed notification says it carries, read without
 * checking the signature, or null. Only ever used to skip work for an id
 * already handled; never to act on.
 */
export function unverifiedNotificationId(signedPayload: string): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from(signedPayload.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { notificationUUID?: unknown };
    const id = payload.notificationUUID;
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What Apple calls an auto-renewing subscription in a transaction's `type`. */
const AUTO_RENEWABLE = 'Auto-Renewable Subscription';

/** Said when a purchase belongs to somebody else's Virgo account. */
export const OTHER_ACCOUNT =
  'This Apple subscription is linked to another Virgo account. Sign in to that account to use it.';

/** Said when a test purchase is made on an account not set up for testing. */
export const SANDBOX_REFUSED = 'Test purchases do not change the plan of this account.';

/** What became of one transaction. */
interface Outcome {
  applied: boolean;
  /** Why it was not, ready to show; null when there is nothing to say. */
  reason: string | null;
  /** Every account whose plan may have changed, to recalculate. */
  accounts: string[];
}

/**
 * Plans bought on the iPhone, through the App Store.
 *
 * Two ways in, and both end in the same place — a subscription row, and the
 * account's plan recalculated from everything that pays for it:
 *
 * - The app sends what StoreKit hands it: right after a purchase, after
 *   Restore, and at every launch. That is what makes a plan appear the moment
 *   it is bought, without waiting on Apple's servers.
 * - Apple's App Store Server Notifications: renewals, failed charges, grace
 *   periods, cancellations, upgrades, refunds. These arrive whether or not the
 *   app is ever opened again, and are the only way to hear about most of them.
 *
 * Nothing either side says is believed until AppleStoreClient has checked
 * Apple's signature on it.
 *
 * A subscription belongs to the Virgo account that last paid for it. The app
 * passes the account's id to StoreKit as each purchase's appAccountToken,
 * Apple signs it into the transaction, and the newest transaction's token is
 * the owner. So a purchase made on one account is never granted to another
 * that happens to share the Apple ID; and when that Apple ID later buys on a
 * different Virgo account — Apple keeps one subscription per group, so it is
 * the same subscription — the plan moves to the account that bought it.
 */
@Injectable()
export class AppleBillingService {
  private readonly logger = new Logger(AppleBillingService.name);

  /**
   * Who may get a plan from a sandbox purchase (sandbox-policy.ts). Empty
   * means nobody, so a missing setting cannot hand TestFlight testers plans
   * for nothing; App Review works by listing its demo account.
   */
  private readonly sandboxAccounts: SandboxPolicy;

  constructor(
    private readonly db: DatabaseService,
    private readonly store: AppleStoreClient,
    private readonly billing: BillingService,
    config: ConfigService,
  ) {
    this.sandboxAccounts = sandboxPolicy(config.get<string>('APPLE_SANDBOX_ACCOUNTS'));
    const notice = sandboxPolicyNotice(this.sandboxAccounts, store.allowSandbox);
    if (notice?.level === 'warn') this.logger.warn(notice.message);
    else if (notice) this.logger.log(notice.message);
  }

  /**
   * Applies transactions the app sent for the signed-in account.
   *
   * Returns the plan the account is now on, and a reason for each transaction
   * that was refused — said once, by the app, so a person who restores on the
   * wrong account is told why nothing happened.
   */
  async claim(
    userId: string,
    signed: readonly string[],
  ): Promise<{ plan: string; applied: number; refused: string[] }> {
    let applied = 0;
    const refused = new Set<string>();
    const accounts = new Set<string>([userId]);

    for (const jws of new Set(signed)) {
      let verified: Awaited<ReturnType<AppleStoreClient['transaction']>>;
      try {
        verified = await this.store.transaction(jws);
      } catch (err) {
        // A failure on this side — Apple's root certificate or revocation
        // check unreachable for a moment — fails the whole request, so the app
        // keeps the purchase and sends it again. Only a signature that is
        // actually wrong is a final no.
        const final =
          err instanceof VerificationException &&
          err.status !== VerificationStatus.RETRYABLE_VERIFICATION_FAILURE;
        if (!final) throw err;
        this.logger.warn(`${userId} sent a transaction Apple's checks refused: ${String(err)}`);
        refused.add('Apple could not confirm this purchase.');
        continue;
      }

      const outcome = await this.apply(verified.transaction, null, verified.environment, userId);
      if (outcome.applied) applied++;
      else if (outcome.reason) refused.add(outcome.reason);
      outcome.accounts.forEach((id) => accounts.add(id));
    }

    for (const id of accounts) {
      await this.announce(await this.billing.refreshPlan(id));
    }

    const user = await this.db.queryOne<{ plan: string }>(
      'select plan from users where id = $1',
      [userId],
    );
    return { plan: user?.plan ?? 'free', applied, refused: [...refused] };
  }

  /**
   * Handles one App Store Server Notification.
   *
   * Recorded only once it has been applied: a failure throws, the endpoint
   * answers 500, and Apple sends it again later (it retries for days), rather
   * than the event being marked done with the work lost.
   */
  async notify(signedPayload: string): Promise<void> {
    // One already handled is answered before the signature is checked, which
    // is the expensive part. Read unverified, and safe to: a forged body
    // naming a handled id only gets the answer Apple would, and changes
    // nothing. Anything new is verified in full below, and its id taken from
    // the verified copy.
    const claimed = unverifiedNotificationId(signedPayload);
    if (claimed) {
      const handled = await this.db.queryOne<{ id: string }>(
        'select id from billing_events where id = $1',
        [`apple:${claimed}`],
      );
      if (handled) {
        this.logger.log(`Ignoring replayed Apple notification (${claimed})`);
        return;
      }
    }

    const verified = await this.store.notification(signedPayload);
    const { notification, transaction, renewal, environment } = verified;

    const id = notification.notificationUUID;
    const type = [notification.notificationType, notification.subtype]
      .filter(Boolean)
      .join('/');
    if (!id) {
      this.logger.warn(`Apple notification ${type} carried no id; ignored`);
      return;
    }

    const eventId = `apple:${id}`;
    const seen = await this.db.queryOne<{ id: string }>(
      'select id from billing_events where id = $1',
      [eventId],
    );
    if (seen) {
      this.logger.log(`Ignoring replayed Apple ${type} (${id})`);
      return;
    }

    if (!transaction) {
      // TEST, and summaries of mass renewal-date extensions: nothing about
      // one subscription to apply.
      this.logger.log(`Apple ${type} (${environment}) with no transaction; recorded`);
    } else {
      const outcome = await this.apply(transaction, renewal, environment, null);
      for (const account of outcome.accounts) {
        await this.announce(await this.billing.refreshPlan(account));
      }
      if (!outcome.applied && outcome.reason) {
        this.logger.warn(`Apple ${type} for ${transaction.originalTransactionId}: ${outcome.reason}`);
      }
    }

    await this.billing.recordEvent(eventId, type, {
      environment,
      notification: {
        ...notification,
        data: {
          ...notification.data,
          signedTransactionInfo: undefined,
          signedRenewalInfo: undefined,
        },
      },
      transaction,
      renewal,
    });
  }

  /**
   * App Store subscriptions whose paid time has run out with no news of a
   * renewal. Apple renews a day early and says so, so this is the lost
   * notification: asked about again when this server has a key to ask with,
   * and otherwise closed as ended. Either way the hourly sweep that follows
   * recalculates the accounts.
   */
  async sweep(): Promise<number> {
    const rows = await this.db.query<SubscriptionRow>(
      `select * from subscriptions
        where provider = 'apple'
          and status in ('active', 'past_due')
          and coalesce(greatest(current_period_end, grace_until), now()) <= now()
        order by current_period_end
        limit 200`,
      [],
    );

    for (const row of rows) {
      if (this.store.canAskApple && row.environment) {
        try {
          const state = await this.store.subscriptionState(
            row.provider_id,
            row.environment as StoreEnvironment,
          );
          if (state) await this.apply(state.transaction, state.renewal, state.environment, null);
        } catch (err) {
          this.logger.warn(`Asking Apple about ${row.provider_id} failed: ${String(err)}`);
        }
      }
      // Whatever Apple said, or did not: the row's status from what it now
      // holds. A row nothing could update is closed here rather than picked
      // up again every hour, crowding out the rest.
      await this.settleStatus(row.id);
    }
    return rows.length;
  }

  /**
   * Writes one transaction (and its renewal info, when there is some) onto
   * the subscription's row, creating it the first time.
   *
   * `claimant` is the signed-in account when the app sent it, and null when
   * Apple did. The owner is the account Apple signed into this transaction as
   * its appAccountToken; failing that — a purchase made without one — whoever
   * the row already belongs to, or else the claimant.
   */
  private async apply(
    transaction: JWSTransactionDecodedPayload,
    renewal: JWSRenewalInfoDecodedPayload | null,
    environment: StoreEnvironment,
    claimant: string | null,
  ): Promise<Outcome> {
    const nothing = (reason: string | null, accounts: string[] = []): Outcome => ({
      applied: false,
      reason,
      accounts,
    });

    const originalId = transaction.originalTransactionId;
    if (!originalId) return nothing('Apple sent a purchase with no id.');
    if (transaction.type !== AUTO_RENEWABLE) return nothing('This purchase is not a Virgo plan.');
    const plan = transaction.productId ? APPLE_PRODUCTS[transaction.productId] : undefined;
    if (!plan) {
      this.logger.warn(`Unknown App Store product ${transaction.productId}`);
      return nothing('This purchase is not a Virgo plan.');
    }

    const existing = await this.db.queryOne<{ id: string; user_id: string }>(
      `select id, user_id from subscriptions
        where provider = 'apple' and provider_id = $1`,
      [originalId],
    );

    const signedOwner = await this.accountFor(
      transaction.appAccountToken ?? renewal?.appAccountToken,
    );
    const owner = signedOwner ?? existing?.user_id ?? claimant;
    if (!owner) {
      // Apple's news about a purchase no account here has claimed, and with
      // no account signed into it. The app will send it when it next opens.
      return nothing(null);
    }
    if (claimant && owner !== claimant) return nothing(OTHER_ACCOUNT, [claimant]);

    if (environment === 'Sandbox' && !(await this.sandboxAllowed(owner))) {
      return nothing(SANDBOX_REFUSED, [owner]);
    }

    // An upgrade replaces the transaction it upgraded; the replaced one says
    // isUpgraded and stops counting. Its replacement is what to apply.
    if (transaction.isUpgraded) return nothing(null, [owner]);

    const info = planInfo(plan);
    // Apple's price is in thousandths of the currency (₱399 is 399000); the
    // table holds hundredths, as PayMongo's rows do.
    const amountMinor =
      typeof transaction.price === 'number'
        ? Math.round(transaction.price / 10)
        : (info?.priceMinor ?? 0);

    const written = await this.db.queryOne<{ id: string }>(
      `insert into subscriptions
         (user_id, provider, provider_id, plan_name, status, amount_minor, currency,
          kind, current_period_end, product_id, environment, revoked_at,
          latest_transaction_id, latest_purchase_at, latest_signed_at)
       values ($1, 'apple', $2, $3, 'active', $4, $5,
               'subscription', $6, $7, $8, $9, $10, $11, $12)
       on conflict (provider_id) do update
         set user_id = excluded.user_id,
             plan_name = excluded.plan_name,
             amount_minor = excluded.amount_minor,
             currency = excluded.currency,
             current_period_end = excluded.current_period_end,
             product_id = excluded.product_id,
             environment = excluded.environment,
             revoked_at = excluded.revoked_at,
             latest_transaction_id = excluded.latest_transaction_id,
             latest_purchase_at = excluded.latest_purchase_at,
             latest_signed_at = excluded.latest_signed_at,
             updated_at = now()
         -- Never an older transaction over a newer one, and never an older
         -- signing of the same transaction over a newer one: the app and Apple
         -- report the same subscription independently, in any order, and a
         -- receipt kept from before a refund must not undo the refund.
         where subscriptions.provider = 'apple'
           and (subscriptions.latest_purchase_at is null
                or excluded.latest_purchase_at > subscriptions.latest_purchase_at
                or (excluded.latest_purchase_at = subscriptions.latest_purchase_at
                    and (subscriptions.latest_signed_at is null
                         or excluded.latest_signed_at >= subscriptions.latest_signed_at)))
       returning id`,
      [
        owner,
        originalId,
        plan,
        amountMinor,
        transaction.currency ?? info?.currency ?? 'PHP',
        toDate(transaction.expiresDate),
        transaction.productId,
        environment,
        toDate(transaction.revocationDate),
        transaction.transactionId ?? null,
        toDate(transaction.purchaseDate),
        toDate(transaction.signedDate),
      ],
    );

    // Whoever holds it now — unchanged if this transaction was older than
    // what the row already had.
    const row = await this.db.queryOne<{ id: string; user_id: string }>(
      `select id, user_id from subscriptions where provider = 'apple' and provider_id = $1`,
      [originalId],
    );
    if (!row) return nothing(null, [owner]);

    if (renewal) await this.applyRenewal(row.id, renewal);
    await this.settleStatus(row.id);

    // The previous owner too, when the plan moved: theirs is recalculated.
    const accounts = [...new Set([row.user_id, owner, existing?.user_id].filter(Boolean))] as string[];
    if (existing && existing.user_id !== row.user_id) {
      this.logger.log(`Apple subscription ${originalId} moved ${existing.user_id} -> ${row.user_id}`);
    }
    return written
      ? { applied: true, reason: null, accounts }
      : { applied: false, reason: null, accounts };
  }

  /** Auto-renew on or off, a pending downgrade, a grace period, a failed charge. */
  private async applyRenewal(id: string, renewal: JWSRenewalInfoDecodedPayload): Promise<void> {
    await this.db.query(
      `update subscriptions
          set cancelled_at = case
                when $2 then null
                else coalesce(cancelled_at, now())
              end,
              renews_to_product_id = $3,
              grace_until = $4,
              billing_retry = $5,
              renewal_signed_at = $6,
              updated_at = now()
        where id = $1
          and (renewal_signed_at is null or $6::timestamptz is null or $6 >= renewal_signed_at)`,
      [
        id,
        renewal.autoRenewStatus !== AutoRenewStatus.OFF,
        renewal.autoRenewProductId ?? null,
        toDate(renewal.gracePeriodExpiresDate),
        renewal.isInBillingRetryPeriod === true,
        toDate(renewal.signedDate),
      ],
    );
  }

  /** The row's status, from what it holds and the time now. */
  private async settleStatus(id: string): Promise<void> {
    await this.db.query(
      `update subscriptions
          set status = case
                when revoked_at is not null then 'revoked'
                when current_period_end > now() then 'active'
                when grace_until > now() then 'past_due'
                when billing_retry then 'unpaid'
                else 'expired'
              end,
              updated_at = now()
        where id = $1`,
      [id],
    );
  }

  /** The account an appAccountToken names, if it is one that still exists. */
  private async accountFor(token: string | undefined): Promise<string | null> {
    const id = token?.trim().toLowerCase();
    if (!id || !UUID.test(id)) return null;
    const user = await this.db.queryOne<{ id: string }>('select id from users where id = $1', [id]);
    return user?.id ?? null;
  }

  /** Whether a sandbox purchase may change this account's plan. */
  private async sandboxAllowed(userId: string): Promise<boolean> {
    if (this.sandboxAccounts.everyone) return true;
    if (this.sandboxAccounts.emails.size === 0) return false;
    const user = await this.db.queryOne<{ email: string }>(
      'select email from users where id = $1',
      [userId],
    );
    return sandboxAllows(this.sandboxAccounts, user?.email);
  }

  /** A push for a plan that started, went up, or ended. */
  private async announce(change: PlanChange | null): Promise<void> {
    if (!change) return;
    if (change.to === 'free') {
      await this.billing.announce(change.userId, 'expired', change.from);
    } else if (planRank(change.to) > planRank(change.from)) {
      await this.billing.announce(change.userId, 'active', change.to);
    }
  }
}

function toDate(ms: number | undefined): Date | null {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms) : null;
}
