import 'reflect-metadata';
import './network-defaults';
import type { Server } from 'node:http';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { finishResponses } from './common/finish-responses';
import { bodyValidation, configureHttp } from './config/http';
import { UploadDutyService } from './storage/upload-duty.service';
import { UploadWorkerModule } from './upload-worker.module';

/**
 * How long a request may go on once the worker was told to stop. Saving an
 * edit over a photo takes the longest: it is read, stored and its previews
 * made again before it is answered.
 */
const FINISH_WITHIN_MS = 45_000;

/**
 * An upload worker: the same image as the API, started with
 * `node dist/upload-worker.js`. Any number can run, behind the balancer in
 * deployment/uploads/nginx.conf.
 *
 * See docs/UPLOAD_WORKERS.md.
 */
async function bootstrap(): Promise<void> {
  const logger = new Logger('UploadWorker');
  const app = await NestFactory.create<NestExpressApplication>(UploadWorkerModule);
  const config = app.get(ConfigService);
  configureHttp(app, config, logger);
  app.useGlobalPipes(bodyValidation());

  /**
   * Told to stop, which every release does. New requests go to somebody else
   * at once: the balancer finds the door closed and asks the next. Those being
   * answered are finished first. Not enableShutdownHooks: that closes the
   * database before it waits for them.
   */
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    const finishing = finishResponses(app.getHttpServer() as Server, FINISH_WITHIN_MS);
    await app.get(UploadDutyService).leave();
    const cut = await finishing;
    if (cut > 0) logger.warn(`Stopped with ${cut} request(s) unanswered`);
    await app.close();
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      stop().catch((err: unknown) => {
        logger.error(`Did not stop cleanly: ${String(err)}`);
        process.exit(1);
      });
    });
  }

  await app.listen(Number(config.get('PORT', '3000')));
}

bootstrap().catch((err: unknown) => {
  new Logger('UploadWorker').error(`Failed to start: ${String(err)}`);
  process.exit(1);
});
