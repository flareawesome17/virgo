import 'reflect-metadata';
import './network-defaults';
import type { Server } from 'node:http';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { finishResponses } from './common/finish-responses';
import { configureHttp } from './config/http';
import { DownloadWorkerModule } from './download-worker.module';
import { DownloadAllowanceService } from './quota/download-allowance.service';
import { DownloadDutyService } from './storage/download-duty.service';
import { ZipCacheService } from './storage/zip-cache.service';

/** How long a download may go on once the worker was told to stop. */
const FINISH_WITHIN_MS = 100_000;
/** How long writing down what they sent may take after that. */
const COUNT_WITHIN_MS = 5_000;

/**
 * A download worker: the same image as the API, started with
 * `node dist/download-worker.js`. Any number can run, behind the balancer in
 * deployment/downloads/nginx.conf.
 *
 * See docs/DOWNLOAD_WORKERS.md.
 */
async function bootstrap(): Promise<void> {
  const logger = new Logger('DownloadWorker');
  const app = await NestFactory.create<NestExpressApplication>(DownloadWorkerModule);
  const config = app.get(ConfigService);
  configureHttp(app, config, logger);

  /**
   * Told to stop, which every release does. New downloads go to somebody else
   * at once: the balancer finds the door closed and asks the next. What is
   * already being sent gets a while to finish, so not every release cuts every
   * download short. The zips being built are handed back first, for the same
   * reason.
   *
   * Not enableShutdownHooks: that closes the database before it waits for
   * downloads, and then nothing they sent would be counted.
   */
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    const finishing = finishResponses(app.getHttpServer() as Server, FINISH_WITHIN_MS);
    await app.get(DownloadDutyService).leave();
    await app.get(ZipCacheService).close();
    const cut = await finishing;
    if (cut > 0) logger.warn(`Stopped with ${cut} download(s) still going`);
    await Promise.race([
      app.get(DownloadAllowanceService).settled(),
      new Promise((resolve) => setTimeout(resolve, COUNT_WITHIN_MS)),
    ]);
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
  new Logger('DownloadWorker').error(`Failed to start: ${String(err)}`);
  process.exit(1);
});
