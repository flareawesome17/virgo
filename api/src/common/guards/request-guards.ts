import type { Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { EmailVerifiedGuard } from '../../auth/email-verified.guard';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CloudflareThrottlerGuard } from './cloudflare-throttler.guard';

/**
 * What every request passes before a route sees it, in this order: in the API,
 * and in an upload worker, which answers signed-in people too.
 */
export const REQUEST_GUARDS: Provider[] = [
  // Deny by default: every route requires a valid JWT unless it carries
  // @Public(). Adding an endpoint without thinking about auth yields a locked
  // endpoint, not an open one.
  { provide: APP_GUARD, useClass: JwtAuthGuard },
  // After JwtAuthGuard: it needs request.user, which that one attaches.
  { provide: APP_GUARD, useClass: EmailVerifiedGuard },
  // Last, and that ordering is load-bearing: it buckets an authenticated
  // request by account, which needs the request.user that JwtAuthGuard
  // attaches. Move it above JwtAuthGuard and every signed-in caller silently
  // falls back to sharing one bucket per IP.
  { provide: APP_GUARD, useClass: CloudflareThrottlerGuard },
];
