import { ValidationPipe, type Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { corsOptions } from './cors';

/**
 * How requests are read and what every answer carries, the same wherever a
 * route is served: the API, a download worker or an upload worker.
 */
export function configureHttp(
  app: NestExpressApplication,
  config: ConfigService,
  logger: Logger,
): void {
  // Behind a Cloudflare Tunnel there is exactly one hop in front of us
  // (cloudflared), so trust a single proxy — `true` would trust an
  // arbitrarily long X-Forwarded-For chain and let a caller claim any IP.
  // Rate limiting does not depend on this: CloudflareThrottlerGuard reads
  // CF-Connecting-IP, which Cloudflare overwrites and clients cannot forge.
  if (config.get<string>('TRUST_PROXY') === 'true') {
    app.set('trust proxy', 1);
  }

  app.use(helmet());

  // Explicit allow-list. A wildcard origin combined with credentials is
  // rejected by browsers anyway, and would be wrong here regardless.
  //
  // ALLOW_LAN_ORIGINS widens it to any plain-HTTP origin on this machine or
  // this LAN. That is a development setting: the dev address comes from DHCP,
  // and naming it here means every new lease breaks every request at the
  // preflight. Never set it on a deployed instance. See config/cors.ts.
  const origins = (config.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const allowLan = config.get<string>('ALLOW_LAN_ORIGINS') === 'true';
  app.enableCors(corsOptions(origins, allowLan));

  if (allowLan) {
    logger.warn(
      'ALLOW_LAN_ORIGINS is on: any http:// origin on this machine or LAN is ' +
        'accepted in addition to CORS_ORIGINS. Development only.',
    );
  }
}

/** What a request's body has to be, wherever a route that takes one is served. */
export function bodyValidation(): ValidationPipe {
  return new ValidationPipe({
    // Strip unknown properties rather than passing them through: without
    // this, a client could post user_id and have it reach the repository.
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  });
}
