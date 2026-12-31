import type { ThrottlerModuleOptions } from '@nestjs/throttler';

/**
 * The limit on requests from one account or address, where a route sets none
 * of its own. Counted in each process.
 *
 * The object form only to set the message: the apps show a 429's text word for
 * word, and the library's default is "ThrottlerException: Too Many Requests".
 * It carries no getTracker, so CloudflareThrottlerGuard's own per-account
 * tracker still applies.
 */
export const THROTTLING: ThrottlerModuleOptions = {
  throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
  errorMessage: 'Too many attempts. Please wait a while and try again.',
};
