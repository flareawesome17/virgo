import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/** A plan as the App Store sells it here, priced in the person's storefront. */
export interface StoreProduct {
  id: string;
  displayName: string;
  description: string;
  /** Apple's own formatting, e.g. "₱399.00". Shown as it comes. */
  displayPrice: string;
  price: number;
  currency: string;
  periodUnit?: 'day' | 'week' | 'month' | 'year';
  periodValue?: number;
}

/** A transaction as StoreKit signed it, for the server to check. */
export interface StoreTransaction {
  jws: string;
  transactionId: string;
  productId: string;
}

export type PurchaseResult =
  | ({ status: 'purchased' } & StoreTransaction)
  | { status: 'pending' }
  | { status: 'cancelled' };

/** modules/virgo-store: StoreKit 2. See VirgoStoreModule.swift. */
interface VirgoStoreModule {
  canMakePayments(): boolean;
  products(ids: string[]): Promise<StoreProduct[]>;
  purchase(productId: string, accountToken: string): Promise<PurchaseResult>;
  finish(transactionId: string): Promise<boolean>;
  unfinished(): Promise<StoreTransaction[]>;
  currentEntitlements(): Promise<StoreTransaction[]>;
  sync(): Promise<void>;
  showManageSubscriptions(): Promise<boolean>;
  addListener(
    event: 'transaction',
    listener: (transaction: StoreTransaction) => void,
  ): { remove(): void };
}

/**
 * The App Store, in iPhone builds that have the module (1.3.7 on). Null on
 * Android, on the web, and on older iPhone builds — which keep showing only
 * "Your plan", exactly as before.
 */
export const appleStore =
  Platform.OS === 'ios' ? requireOptionalNativeModule<VirgoStoreModule>('VirgoStore') : null;

/** Where Apple manages subscriptions, for when the in-app sheet cannot open. */
export const APPLE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';

/**
 * "₱399.00 a month", "₱3,990.00 a year" — the price with its period, the way
 * App Review wants a subscription described before it is bought.
 */
export function pricePerPeriod(product: StoreProduct): string {
  const unit = product.periodUnit ?? 'month';
  const value = product.periodValue ?? 1;
  return value === 1 ? `${product.displayPrice} a ${unit}` : `${product.displayPrice} every ${value} ${unit}s`;
}
