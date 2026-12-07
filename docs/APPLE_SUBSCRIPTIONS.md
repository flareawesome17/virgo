# Plans on the iPhone, through the App Store

An iPhone has to sell Virgo's paid plans through Apple (App Review 3.1.1). From
build 1.3.7 the iPhone app sells them as auto-renewable subscriptions, and the
API keeps the account's plan in step with what Apple says.

Nothing else changes. The web still sells through PayMongo when that is
switched on. Android and iPhone builds before 1.3.7 still show only "Your plan".
A plan bought on the iPhone counts everywhere, because the plan lives on the
account.

## How it works

- **Products.** There are three, in one subscription group. Their ids are in
  `APPLE_PRODUCTS` in `api/src/quota/quota.config.ts`:

  | Product id                         | Plan       | Group level |
  | ---------------------------------- | ---------- | ----------- |
  | `com.virgo.app.business.monthly`   | Business   | 1 (highest) |
  | `com.virgo.app.studio.monthly`     | Studio     | 2           |
  | `com.virgo.app.freelancer.monthly` | Freelancer | 3           |

  `GET /plans` lists each plan's product ids. The iPhone offers a plan only when
  the App Store returns its product, priced by Apple in the person's storefront.

- **Buying.** The app (`mobile/modules/virgo-store`, StoreKit 2) buys with the
  Virgo account's id as the purchase's `appAccountToken`.
  - It sends the signed transaction to `POST /billing/apple/transactions`.
  - The API checks Apple's signature with Apple's own library, then ties the
    subscription to that account.
  - Only then does the app finish the transaction. One the server never got
    comes back at the next launch and is sent again.
- **Everything after.** Apple's App Store Server Notifications arrive at
  `POST /billing/apple/notifications`. They cover renewals, failed charges,
  grace periods, cancelling, upgrades and downgrades, and refunds.
- **At every launch** the app also sends what this Apple ID is entitled to now.
  That repairs anything a lost notification missed.
- **One account per subscription.** A subscription belongs to the Virgo account
  signed into its newest transaction. Restoring it on another Virgo account
  that shares the Apple ID is refused, and the app says so.
  - Apple keeps one subscription per group per Apple ID. If that Apple ID later
    buys on a different Virgo account, the plan moves there, and the app warns
    before that purchase.
- **Ordering.** An older transaction, or an older signing of the same one,
  never overwrites a newer one. A receipt kept from before a refund cannot undo
  the refund.
- **How the plan is decided.** `users.plan` is the highest of:
  - every subscription still paid for, from either store;
  - a plan staff gave in the console, now kept in `users.comped_plan`.

  `refreshPlan` in `api/src/billing/plan-resolution.ts` is the only thing that
  writes it.
- **Cancelling.** Only the person can cancel an Apple subscription, in their
  iPhone's settings. The web says so instead of showing Cancel.
  - Deleting a Virgo account does not stop Apple charging. The delete sheet
    says so, with a button to Apple's Manage sheet.
  - The web refuses a PayMongo checkout while Apple bills the account.
- **The hourly sweep.** It asks Apple about any subscription whose paid time ran
  out with no news, if the server has an In-App Purchase key. Without a key, it
  closes them. It then recalculates every account whose plan is out of step.

Migration 121 adds the store columns. It turns plans given in the console into
comps, and closes the one-off PayMongo months that never expired.

## Setting it up, in order

1. **Paid Apps Agreement.** In App Store Connect → Business, the Account Holder
   signs it and adds the bank account and tax forms. Until it is active, the App
   Store returns no products, not even in the sandbox.
2. **Small Business Program.** Apply at
   developer.apple.com/app-store/small-business-program. The commission is then
   15% rather than 30%.
3. **The subscription group.** Go to the app → Monetization → Subscriptions.
   1. Create a group named "Virgo plans".
   2. Add the three products above with exactly those ids. Product ids can
      never be reused once created.
   3. For each product:
      - duration 1 month;
      - a price for the Philippines;
      - the level shown above;
      - a display name and a short description, for example "100 GB storage,
        300 GB client downloads a month";
      - a review screenshot of the iPhone Plans screen.
   4. Make availability match the app (Philippines).
4. **Billing grace period.** Set it up on the same page. 16 days suits a monthly
   plan. Grace is honoured: the plan carries on while Apple retries.
5. **App Store Server Notifications.** Go to App Information → App Store Server
   Notifications. Set both the Production and the Sandbox URL to
   `https://api.virgo.ph/billing/apple/notifications`, version 2. Then use
   "Send test notification": the API logs `Apple TEST` and records it in
   `billing_events`.
6. **Cloudflare.** Let Apple's servers through to that path. Add a WAF custom
   rule with *URI Path equals `/billing/apple/notifications`* → Skip (bot fight,
   managed challenge, rate limiting). Cloudflare has challenged automated
   callers before.
7. **In-App Purchase key** (optional, recommended). Go to Users and Access →
   Integrations → In-App Purchase and generate a key.
   - Put its Key ID, the Issuer ID and the .p8 contents in the production `.env`
     as `APPLE_IAP_KEY_ID`, `APPLE_IAP_ISSUER_ID` and `APPLE_IAP_KEY`.
   - Only on the server; never paste the key anywhere else.
8. **Deploy the API** (migration 121) before any 1.3.7 build reaches people.
   - Before deploying, see whose plan the first hourly recalculation will
     change. Run this read-only query on production:

     ```sql
     select id, email, plan from users
      where plan <> 'free'
        and not exists (select 1 from subscriptions s
                         where s.user_id = users.id and s.plan_name = users.plan
                           and s.status not in ('incomplete', 'incomplete_cancelled'));
     ```

     Those accounts become comps and keep their plan. The rest are the
     accounts whose purchases are checked; an ended one-off month goes back
     to Free.
9. **Build 1.3.7.** The new native module changes the runtime, so this needs a
   store build, not an OTA. Add the three subscriptions to the version, under
   "In-App Purchases and Subscriptions", when it is submitted. Apple reviews a
   first subscription only together with an app version.
10. **App Store description.** Add links to the Terms of Use
    (https://virgo.ph/terms) and the Privacy Policy (https://virgo.ph/privacy).
    Apple wants both in the metadata as well as in the app, and the Plans screen
    links both.

## Testing

- **Sandbox.** Users and Access → Sandbox → add a test account. TestFlight
  builds buy in the sandbox with any Apple Account, free, and renewals come
  every few minutes.
  - Sandbox purchases are free, so they change a real plan on the production
    server only for the accounts in `APPLE_SANDBOX_ACCOUNTS` (comma-separated
    emails). Empty means nobody: a tester's sandbox purchase is checked, then
    refused with "Test purchases do not change the plan of this account."
  - **Before submitting a build with subscriptions**, put the App Review demo
    account (the sign-in given under App Review Information) and the staff
    emails in `APPLE_SANDBOX_ACCOUNTS` in the production `.env`, then
    recreate the API container. App Review has to see its purchase work.
  - `APPLE_SANDBOX_ACCOUNTS=*` lets every account through and the server
    logs a warning at boot. Use it only if the review account is unknown, and
    put the list back as soon as review is over.
- **Check the server.**
  - A purchase shows as a `subscriptions` row with `provider = 'apple'` and
    `environment = 'Sandbox'`.
  - `users.plan` moves.
  - Notifications land in `billing_events` with ids starting `apple:`.
- **Things to try:**
  - buy;
  - upgrade (at once) and downgrade (at the renewal);
  - cancel from the Manage sheet;
  - let it lapse;
  - Restore on the same account, and on another Virgo account on the same Apple
    ID, which is refused;
  - Ask to Buy;
  - delete the app and reinstall.

## App Review notes to add for 1.3.7

Plans are sold as auto-renewable subscriptions through In-App Purchase, on
Settings → Storage → Plans. The Plans screen shows the following before
purchase:

- the price and period from the App Store;
- what each plan includes;
- how renewal and cancelling work;
- Restore purchases;
- links to the Terms of Use and Privacy Policy.

A plan works on every device the account signs in on. Purchases are checked on
the server with App Store signed transactions and App Store Server
Notifications v2.
