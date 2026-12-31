import 'reflect-metadata';
import './network-defaults';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app.module';
import { configureHttp } from './config/http';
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

  configureHttp(app, config, logger);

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
