import 'reflect-metadata';
import './network-defaults';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MediaWorkerModule } from './media-worker.module';

/**
 * A media worker: the same image as the API, started with
 * `node dist/media-worker.js`. It listens on nothing. Any number can run;
 * each takes the next file from the queue in the database when it is free.
 *
 * See docs/MEDIA_WORKERS.md.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(MediaWorkerModule);
  // Hands back what it was working on when the container is stopped.
  app.enableShutdownHooks();
}

bootstrap().catch((err: unknown) => {
  new Logger('MediaWorker').error(`Failed to start: ${String(err)}`);
  process.exit(1);
});
