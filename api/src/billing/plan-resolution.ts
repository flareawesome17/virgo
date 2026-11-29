import type { DatabaseService } from '../database/database.service';
import { bestPlan, planRank } from '../quota/quota.config';

/** The two calls this needs. */
type Queryable = Pick<DatabaseService, 'query' | 'queryOne'>;

/**
 * A subscription row still paying for its plan, as SQL over `subscriptions`.
 *
 * - A PayMongo subscription follows PayMongo's status: PayMongo renews it and
 *   says so by webhook, and its period end can be a moment stale between the
 *   charge and the webhook.
 * - Everything else — a one-off PayMongo month, an App Store subscription —
 *   is paid for until its period ends, or until Apple's billing grace period
 *   does. Checked against the clock, not only the stored status, so a
 *   notification that never arrived cannot leave a plan running for free.
 * - A PayMongo plan cancelled by its owner is paid to the end of its period,
 *   and keeps the plan until then. (Apple's cancelled plans stay 'active'
 *   with cancelled_at set, and end on their date like any other.)
 * - Anything Apple refunded or took back is over at once.
 *
 * Never NULL — coalesced to false — so it can be sorted and negated safely.
 */
export const ENTITLED_SQL = `coalesce((
  revoked_at is null
  and (
    (
      status in ('active', 'past_due')
      and (
        (provider = 'paymongo' and kind = 'subscription')
        or greatest(current_period_end, grace_until) > now()
      )
    )
    or (status = 'cancelled' and provider = 'paymongo' and current_period_end > now())
  )
), false)`;

export interface PlanChange {
  userId: string;
  from: string;
  to: string;
}

/**
 * Works out the plan an account should be on, and writes it if it changed.
 *
 * The highest of: every subscription still paid for, from any store, and a
 * plan staff gave in the console. This is the only thing that writes
 * `users.plan` from those, so a subscription ending can never take away a
 * plan that something else still pays for — the bug where the hourly sweep
 * found an old lapsed row and dropped an account to free regardless.
 *
 * A change between two names of the same tier ('pro' and 'freelance') is not
 * a change, and is left alone.
 */
export async function refreshPlan(db: Queryable, userId: string): Promise<PlanChange | null> {
  const user = await db.queryOne<{ plan: string; comped_plan: string | null }>(
    'select plan, comped_plan from users where id = $1',
    [userId],
  );
  if (!user) return null;

  const paid = await db.query<{ plan_name: string }>(
    `select plan_name from subscriptions where user_id = $1 and ${ENTITLED_SQL}`,
    [userId],
  );

  const target = bestPlan([user.comped_plan, ...paid.map((row) => row.plan_name)]);
  if (planRank(target) === planRank(user.plan)) return null;

  await db.query(
    `update users
        set plan = $2,
            plan_since = now(),
            updated_at = now()
      where id = $1`,
    [userId, target],
  );
  return { userId, from: user.plan, to: target };
}

/**
 * Accounts whose plan is not what their subscriptions and comp add up to:
 * higher than anything still pays for, or lower than something does.
 *
 * What the hourly sweep recalculates. It compares by rank in SQL, so it reads
 * every paid account but writes only the ones that are wrong.
 */
export async function accountsOutOfStep(db: Queryable): Promise<string[]> {
  const rank = (column: string) => `(case ${column}
      when 'business' then 3
      when 'studio' then 2
      when 'freelance' then 1
      when 'pro' then 1
      else 0 end)`;

  const rows = await db.query<{ id: string }>(
    `with paid as (
       select user_id, max(${rank('plan_name')}) as top
         from subscriptions
        where ${ENTITLED_SQL}
        group by user_id
     )
     select u.id
       from users u
       left join paid p on p.user_id = u.id
      where greatest(coalesce(p.top, 0), ${rank('u.comped_plan')}) <> ${rank('u.plan')}`,
    [],
  );
  return rows.map((row) => row.id);
}
