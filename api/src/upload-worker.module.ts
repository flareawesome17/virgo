import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { JwtStrategy } from './auth/jwt.strategy';
import { DatabaseExceptionFilter } from './common/filters/database-exception.filter';
import { REQUEST_GUARDS } from './common/guards/request-guards';
import { WorkerHealthController } from './common/worker-health.controller';
import { validateUploadWorkerEnv } from './config/env.validation';
import { THROTTLING } from './config/throttling';
import { DatabaseModule } from './database/database.module';
import { QuotaService } from './quota/quota.service';
import { DownloadCacheService } from './storage/download-cache.service';
import { HeicConverter } from './storage/heic/heic-converter.service';
import { MediaLinkService } from './storage/media-link.service';
import { PhotoReplaceService } from './storage/photo-replace.service';
import { StorageConfig } from './storage/storage.config';
import { StorageService } from './storage/storage.service';
import { ThumbnailQueueService } from './storage/thumbnail-queue.service';
import { ThumbnailsService } from './storage/thumbnails.service';
import { UploadDutyService } from './storage/upload-duty.service';
import { UploadHandoffService } from './storage/upload-handoff.service';
import { UploadsController } from './storage/uploads.controller';
import { WorkspaceActivityService } from './workspaces/workspace-activity.service';

/**
 * An upload worker: the routes that sign and record uploads, and nothing else.
 * docs/UPLOAD_WORKERS.md.
 *
 * Services are named one by one rather than through the modules they belong
 * to, which bring sign-in, email, notifications and media jobs with them.
 * There is no ScheduleModule either: UploadHandoffService's sweep must not run
 * once more in every worker. ThumbnailQueueService only puts photos in the
 * queue here; making previews is MediaDutyService's to start.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateUploadWorkerEnv }),
    ThrottlerModule.forRoot(THROTTLING),
    PassportModule,
    DatabaseModule,
  ],
  controllers: [UploadsController, WorkerHealthController],
  providers: [
    UploadDutyService,
    JwtStrategy,
    StorageConfig,
    MediaLinkService,
    QuotaService,
    WorkspaceActivityService,
    StorageService,
    DownloadCacheService,
    HeicConverter,
    ThumbnailsService,
    ThumbnailQueueService,
    UploadHandoffService,
    PhotoReplaceService,
    // The API's own, so a request is let in or refused the same by both.
    ...REQUEST_GUARDS,
    { provide: APP_FILTER, useClass: DatabaseExceptionFilter },
  ],
})
export class UploadWorkerModule {}
