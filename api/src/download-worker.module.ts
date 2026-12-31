import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { SkipThrottle, ThrottlerModule } from '@nestjs/throttler';
import { PublicDownloadsController } from './albums/share/public-downloads.controller';
import { ShareDownloadsService } from './albums/share/share-downloads.service';
import { Public } from './auth/public.decorator';
import { CloudflareThrottlerGuard } from './common/guards/cloudflare-throttler.guard';
import { PublicOnlyGuard } from './common/guards/public-only.guard';
import { validateWorkerEnv } from './config/env.validation';
import { THROTTLING } from './config/throttling';
import { DatabaseModule } from './database/database.module';
import { DatabaseService } from './database/database.service';
import { DownloadAllowanceService } from './quota/download-allowance.service';
import { QuotaService } from './quota/quota.service';
import { DownloadCacheService } from './storage/download-cache.service';
import { DownloadDutyService, IS_DOWNLOAD_WORKER } from './storage/download-duty.service';
import { DownloadSlotsService } from './storage/download-slots.service';
import { MediaLinkService } from './storage/media-link.service';
import { StorageConfig } from './storage/storage.config';
import { StorageService } from './storage/storage.service';
import { ZipCacheService } from './storage/zip-cache.service';
import { ZipStore } from './storage/zip-store';
import { ZipTicketController } from './storage/zip-ticket.controller';
import { WorkspaceActivityService } from './workspaces/workspace-activity.service';

/** For the container's health check. The API's own has mail and billing to ask after. */
@SkipThrottle()
@Controller('health')
export class WorkerHealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @Get()
  async health(): Promise<{ status: string }> {
    if (!(await this.db.ping())) throw new ServiceUnavailableException({ status: 'degraded' });
    return { status: 'ok' };
  }
}

/**
 * A download worker: the routes that send files, building the zips they send,
 * and nothing else. docs/DOWNLOAD_WORKERS.md.
 *
 * Services are named one by one rather than through the modules they belong
 * to, which bring sign-in, email, notifications and media jobs with them.
 * There is no ScheduleModule either: a @Cron that comes along with a provider
 * must not run once more in every worker.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateWorkerEnv }),
    ThrottlerModule.forRoot(THROTTLING),
    DatabaseModule,
  ],
  controllers: [PublicDownloadsController, ZipTicketController, WorkerHealthController],
  providers: [
    { provide: IS_DOWNLOAD_WORKER, useValue: true },
    DownloadDutyService,
    StorageConfig,
    MediaLinkService,
    QuotaService,
    WorkspaceActivityService,
    StorageService,
    DownloadCacheService,
    DownloadSlotsService,
    DownloadAllowanceService,
    ShareDownloadsService,
    ZipStore,
    ZipCacheService,
    // Public routes alone: this process has no secret to check a token with.
    { provide: APP_GUARD, useClass: PublicOnlyGuard },
    { provide: APP_GUARD, useClass: CloudflareThrottlerGuard },
  ],
})
export class DownloadWorkerModule {}
