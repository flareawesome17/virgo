import 'reflect-metadata';
import './network-defaults';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app.module';
import { corsOptions } from './config/cors';
import { DatabaseService } from './database/database.service';
import { runMigrations } from './database/migrator';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
    // Keeps the untouched request body on `request.rawBody`.
    //
    // PayMongo signs the exact bytes it sent, so the signature has to be
    // checked against those and not against a re-serialised object: JSON.parse
    // followed by JSON.stringify reorders nothing but does change whitespace
    // and unicode escaping, and either is enough to make a legitimate webhook
    // look forged.
    rawBody: true,
  });
  const config = app.get(ConfigService);

  // Plain `ws`, not socket.io: React Native and the browser both speak the
  // WebSocket protocol natively, so no client library is needed on either.
  app.useWebSocketAdapter(new WsAdapter(app));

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

  app.useGlobalPipes(
    new ValidationPipe({
      // Strip unknown properties rather than passing them through: without
      // this, a client could post user_id and have it reach the repository.
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  app.enableShutdownHooks();

  // Auto-migrate is convenient in development but races when several instances
  // boot at once, so production should run `npm run migrate` as a release step.
  const autoMigrate =
    config.get<string>('RUN_MIGRATIONS_ON_BOOT') === 'true' ||
    config.get<string>('NODE_ENV') !== 'production';

  if (autoMigrate) {
    await runMigrations(app.get(DatabaseService));
  }

  const port = Number(config.get('PORT', '3000'));
  await app.listen(port);
  logger.log(`API listening on http://localhost:${port}`);
}

bootstrap().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start:', err);
  process.exit(1);
});
