import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database/database.module';
import { QuotaService } from './quota/quota.service';
import { IS_MEDIA_WORKER } from './storage/media-duty.service';
import { MediaModule } from './storage/media.module';
import { WorkspaceActivityService } from './workspaces/workspace-activity.service';

/**
 * What StorageService asks for that lives in global modules in the API. Those
 * modules bring controllers, email and notifications with them, so a worker
 * is given the two services alone.
 */
@Global()
@Module({
  providers: [
    QuotaService,
    WorkspaceActivityService,
    { provide: IS_MEDIA_WORKER, useValue: true },
  ],
  exports: [QuotaService, WorkspaceActivityService, IS_MEDIA_WORKER],
})
export class MediaWorkerSupportModule {}

/** Only the database is checked for: a worker is not given the API's secrets. */
function validateWorkerEnv(config: Record<string, unknown>): Record<string, unknown> {
  if (!config.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');
  return config;
}

/**
 * A media worker: the media jobs, and nothing else.
 *
 * There is no ScheduleModule here, on purpose. WorkspaceActivityService has a
 * nightly job of its own, and any @Cron that comes along with a provider must
 * not run once more in every worker. See MediaJobsService.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateWorkerEnv }),
    DatabaseModule,
    MediaWorkerSupportModule,
    MediaModule,
  ],
})
export class MediaWorkerModule {}
