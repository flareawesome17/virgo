-- Plans bought through the App Store, next to PayMongo's.
--
-- An iPhone has to sell paid plans through Apple (App Review 3.1.1), so a
-- subscription row now says which store it came from. The account's tier
-- still lives in users.plan; what changes is how that is worked out. It is the
-- best of: every subscription row still paid for, and a plan staff gave by
-- hand in the console (users.comped_plan). BillingService.refreshPlan is the
-- one place that writes it from those.
--
-- Numbered 121, not 120: another branch (Sign in with Apple on the web) holds
-- 120. The runner applies files in name order and tracks each by name, so the
-- gap is harmless either way.

-- Which store took the money. Everything before this was PayMongo.
alter table subscriptions
  add column if not exists provider text not null default 'paymongo';

do $$
begin
  alter table subscriptions
    add constraint subscriptions_provider_check
    check (provider in ('paymongo', 'apple'));
exception
  when duplicate_object then null;
end $$;

-- Two words of our own beside PayMongo's: 'expired' for a period that ran out
-- without renewing (an App Store subscription, or a one-off PayMongo month),
-- and 'revoked' for one Apple refunded or took back.
alter table subscriptions drop constraint if exists subscriptions_status_check;
alter table subscriptions
  add constraint subscriptions_status_check
  check (status in ('incomplete', 'incomplete_cancelled', 'active', 'past_due',
                    'unpaid', 'cancelled', 'expired', 'revoked'));

-- What the App Store says about one subscription. provider_id holds Apple's
-- originalTransactionId, which stays the same through every renewal, upgrade
-- and downgrade — so one row per subscription, however long it runs.
alter table subscriptions
  -- The App Store product, e.g. com.virgo.app.studio.monthly. Says the period
  -- as well as the tier, which plan_name alone does not.
  add column if not exists product_id text,
  -- 'Production' or 'Sandbox'. App Review and TestFlight buy in the sandbox
  -- against the production server, so both arrive here; this keeps them apart
  -- in the console.
  add column if not exists environment text,
  -- When Apple renews into a different product at the next renewal: a
  -- downgrade, which waits for the period already paid for to end.
  add column if not exists renews_to_product_id text,
  -- Apple's billing grace period: the card failed, Apple is retrying, and the
  -- plan carries on until this time.
  add column if not exists grace_until timestamptz,
  -- Apple is still retrying a failed renewal after any grace has ended. No
  -- access meanwhile; it comes back if a retry succeeds.
  add column if not exists billing_retry boolean not null default false,
  -- Refunded or taken back by Apple. Access ends at once.
  add column if not exists revoked_at timestamptz,
  -- The newest App Store transaction applied to this row, when it was bought,
  -- and when Apple signed what we hold of it. Apple's notifications and the
  -- app's own reports can arrive in any order; an older transaction never
  -- overwrites a newer one, and an older signing of the same transaction —
  -- the receipt from before a refund — never overwrites a newer signing.
  add column if not exists latest_transaction_id text,
  add column if not exists latest_purchase_at timestamptz,
  add column if not exists latest_signed_at timestamptz,
  -- The same guard for renewal info (auto-renew on/off, grace, retry).
  add column if not exists renewal_signed_at timestamptz;

create index if not exists subscriptions_apple_live_idx
  on subscriptions (current_period_end)
  where provider = 'apple' and status in ('active', 'past_due');

-- A plan given by staff in the console, kept apart from what was bought.
--
-- Until now the console wrote users.plan directly, so the hourly sweep — which
-- dropped an account to free whenever it found an old lapsed subscription —
-- could take away a plan staff had given. Kept here, a comp survives any
-- subscription starting or ending, and an account gets whichever is higher.
alter table users
  add column if not exists comped_plan text;

do $$
begin
  alter table users
    add constraint users_comped_plan_check
    check (comped_plan in ('freelance', 'studio', 'business', 'pro'));
exception
  when duplicate_object then null;
end $$;

-- A paid plan with no purchase of that plan behind it was given in the
-- console, so it becomes a comp. Without this the first recalculation would
-- drop those accounts to free.
--
-- Any purchase counts, live or long over: an account still on a plan from a
-- one-off month that ended is the bug closed below, not a gift, and it should
-- go back to free like any other ended month. A checkout opened and never
-- paid ('incomplete', 'incomplete_cancelled') is not a purchase.
update users u
   set comped_plan = u.plan
 where u.plan <> 'free'
   and not exists (
     select 1 from subscriptions s
      where s.user_id = u.id
        and s.plan_name = u.plan
        and s.status not in ('incomplete', 'incomplete_cancelled')
   );

-- One-off PayMongo months that have run out were left 'active' forever, so the
-- account kept the plan. Close them; the sweep recalculates those accounts.
update subscriptions
   set status = 'expired', updated_at = now()
 where kind = 'one_time'
   and status = 'active'
   and current_period_end is not null
   and current_period_end < now();
