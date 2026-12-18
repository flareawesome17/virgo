import { api } from '../client';

export interface UsageSummary {
  plan: string;
  storage: {
    usedBytes: number;
    /** null means unlimited. */
    limitBytes: number | null;
    fileCount: number;
  };
  workspaces: { used: number; limit: number | null };
  albums: { used: number; limit: number | null };
  /**
   * How much of each limit above came from claimed promos rather than the plan.
   *
   * Reported by the server rather than derived here: subtracting a plan
   * catalogue from a limit is arithmetic every screen would have to repeat, and
   * getting it wrong puts a number on screen that contradicts the plan page.
   *
   * All zeroes for an account that has claimed nothing, which is most of them.
   */
  bonus: { storageBytes: number; workspaces: number; albumsPerWorkspace: number };
  /**
   * Client downloads through share links this month, against the plan's
   * monthly allowance. Over it, clients can still open the gallery but new
   * downloads are paused until `resetsAt`.
   *
   * Optional: an older API does not send it, and null means the server could
   * not read the count just now.
   */
  downloads?: DownloadUsage | null;
}

export interface DownloadUsage {
  /**
   * What client links delivered this month: each file once, the first time
   * any of it went out, however many times clients download it after.
   */
  usedBytes: number;
  /** The plan's allowance plus any extra for this month. null means unlimited. */
  limitBytes: number | null;
  /** ISO timestamp: the first instant of next month, UTC. */
  resetsAt: string;
  /**
   * New downloads are paused. Usually because the month is delivered, but also
   * when links sent far more than delivering takes (the fair-use ceiling), so
   * it can be true below the limit. Absent from an older API: read it with
   * `downloadsPaused()`.
   */
  paused?: boolean;
  /** Allowance added for this month only, already in `limitBytes`. */
  extraBytes?: number;
}

/** Whether new client downloads are paused, from any API version. */
export function downloadsPaused(d: DownloadUsage): boolean {
  return d.paused ?? (d.limitBytes != null && d.usedBytes >= d.limitBytes);
}

export interface PlanInfo {
  name: string;
  label: string;
  /**
   * Price per month in minor units — centavos, so 140000 is ₱1,400.
   *
   * Minor units because that is what PayMongo charges in; a float that has
   * been near a currency conversion is how somebody gets billed ₱1,399.99.
   *
   * Optional because a cached catalogue can predate the field: usePlans holds
   * this response for the whole session, so a copy fetched before the rename
   * has only `priceCents`. Read it with `planPrice()`, never directly.
   */
  priceMinor?: number;
  /** @deprecated The old name. Same number, same units. Use `planPrice()`. */
  priceCents?: number;
  /** ISO 4217. PayMongo settles PHP only, so this is PHP. */
  currency?: string;
  /** Listed but not purchasable yet. */
  comingSoon: boolean;
  storageBytes: number;
  /** null means unlimited. */
  workspaces: number | null;
  /** Per workspace, not in total. null means unlimited. */
  albumsPerWorkspace: number | null;
  /** Client downloads included per month. null means unlimited. Absent from an older API. */
  downloadBytesPerMonth?: number | null;
  features: string[];
  /**
   * The App Store products an iPhone buys this plan as. Empty for Free, and
   * absent from an older API. The phone offers a plan only when the App Store
   * returns one of these.
   */
  appleProductIds?: string[];
}

/**
 * Plan limits and current consumption.
 *
 * Storage here is what is actually stored in the bucket — recorded server-side
 * from the size B2 reports when an upload is confirmed, not from anything the
 * device measures locally.
 */
export const usageApi = {
  get(): Promise<UsageSummary> {
    return api.get<UsageSummary>('/me/usage');
  },

  /** The tiers on offer, straight from the limits the server enforces. */
  plans(): Promise<{ data: PlanInfo[]; total: number }> {
    return api.get('/plans');
  },

  /**
   * What the Home screen's "Get started" card ticks: each step's name once
   * done, else null. A server older than the card answers 404, and the card
   * then stays away.
   */
  firstSteps(): Promise<FirstSteps> {
    return api.get<FirstSteps>('/me/first-steps');
  },
};

/** GET /me/first-steps. */
export interface FirstSteps {
  /** The first workspace's name. */
  workspace: string | null;
  /** The newest album: where "Send the link" goes. */
  album: { id: string; name: string } | null;
  /** The album the first client link was made for. */
  clientLink: string | null;
}

/** `1.4 GB`, `860 MB`, `12 KB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Gigabytes as a number, for progress bars. */
export function toGB(bytes: number): number {
  return bytes / 1024 ** 3;
}

const CURRENCY_SYMBOLS: Record<string, string> = { PHP: '₱', USD: '$' };

/**
 * A plan's monthly price in minor units, whichever name the server used.
 *
 * The field was renamed from `priceCents` to `priceMinor`, and `usePlans`
 * caches the catalogue for the whole session — so a response fetched before
 * the rename is still in hand, carrying only the old name. Both are centavos;
 * only the key differs.
 *
 * Returns null when neither is present, which is genuinely unknown and must
 * not be shown as a price.
 */
export function planPrice(plan: PlanInfo): number | null {
  const value = plan.priceMinor ?? plan.priceCents;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A plan's currency, defaulting to the only one PayMongo settles. */
export function planCurrency(plan: PlanInfo): string {
  return plan.currency ?? 'PHP';
}

/**
 * `₱1,400` — a price in minor units, rendered.
 *
 * Grouped by hand rather than through Intl. React Native runs on Hermes, whose
 * Intl support varies by platform and build, and a pricing screen is the wrong
 * place to find out that this device is one of the ones without it. Grouping
 * thousands is three lines; depending on a polyfill for it is not worth the
 * chance of rendering a price wrong.
 *
 * Decimals are dropped when there are none: ₱1,400.00 on a pricing card reads
 * like a form field rather than a price.
 */
export function formatMoney(minor: number, currency = 'PHP'): string {
  // An unknown amount reads as unknown. It previously returned 'Free', which
  // is far worse than the "₱NaN" it replaced: NaN is visibly broken, whereas
  // "Free" is a confident, wrong price on a plan that costs ₱1,400. Only a
  // real zero may say Free, and that is the caller's decision, not this one's.
  if (!Number.isFinite(minor)) return '—';

  const major = Math.abs(minor) / 100;
  const whole = Math.floor(major);
  const cents = Math.round((major - whole) * 100);

  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const amount = cents > 0 ? `${grouped}.${String(cents).padStart(2, '0')}` : grouped;

  const symbol = CURRENCY_SYMBOLS[currency];
  const sign = minor < 0 ? '-' : '';
  return symbol ? `${sign}${symbol}${amount}` : `${sign}${currency} ${amount}`;
}
