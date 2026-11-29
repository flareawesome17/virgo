import { Platform } from 'react-native';
import { appleStore } from './apple-store';

/**
 * Whether this build may sell a plan through PayMongo.
 *
 * Not from the App Store or Play builds. A storage plan is a digital service,
 * and both stores require their own billing for those — App Store 3.1.1, Play's
 * Payments policy — so opening PayMongo checkout from the app is a rejection
 * at review, or a removal after it. Neither may the app send people elsewhere
 * to buy one: a link or a "buy it on the web" counts as the same thing.
 *
 * Listing tiers that cannot be had in the app — with "Coming soon" on them —
 * is what App Review rejected on 2026-11-04 under 2.2 ("premium plans that
 * users aren't able to use"). The web build of this app is a development
 * preview, which is the only place that compares them through PayMongo.
 */
export const SELLS_PLANS_HERE = Platform.OS === 'web';

/**
 * Whether this build sells plans through the App Store: iPhone builds with
 * the StoreKit module (modules/virgo-store), 1.3.7 on. Each plan is offered
 * only once the App Store returns its product, priced by Apple.
 *
 * Everywhere else on a phone — Android, older iPhone builds — there is still
 * no plan list at all: the Plans screen is "Your plan", the one the account
 * is on and what it includes.
 */
export const SELLS_THROUGH_APPLE = appleStore !== null;

// Whether "Plans" and "Upgrade" belong on screen is useShowsPlans() in
// apple-purchases.ts: on an iPhone it waits for the App Store's products.
