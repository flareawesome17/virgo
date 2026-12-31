import { Module } from '@nestjs/common';
import { DisplayBackfillService } from './display-backfill.service';
import { DownloadCacheService } from './download-cache.service';
import { FilmPosterService } from './film-poster.service';
import { FilmShapeSweepService } from './film-shape-sweep.service';
import { HeicConverter } from './heic/heic-converter.service';
import { HeicSweepService } from './heic/heic-sweep.service';
import { HlsService } from './hls.service';
import { MediaDutyService } from './media-duty.service';
import { MediaJobsService } from './media-jobs.service';
import { MediaLinkService } from './media-link.service';
import { MediaProcessingService } from './media-processing.service';
import { PreviewRetryService } from './preview-retry.service';
import { StorageConfig } from './storage.config';
import { StorageService } from './storage.service';
import { ThumbnailQueueService } from './thumbnail-queue.service';
import { ThumbnailsService } from './thumbnails.service';

/**
 * Everything that turns an uploaded file into what the apps show, and what
 * that needs. Loaded by the API (through StorageModule) and by a media worker
 * (MediaWorkerModule).
 *
 * Nothing belongs here that must run in one process only. ZipCacheService is
 * the example: it empties its folder as it starts, which in a worker would
 * delete the zips the API is serving.
 */
@Module({
  providers: [
    StorageConfig,
    StorageService,
    MediaLinkService,
    DownloadCacheService,
    HeicConverter,
    ThumbnailsService,
    ThumbnailQueueService,
    FilmPosterService,
    MediaProcessingService,
    HlsService,
    HeicSweepService,
    DisplayBackfillService,
    PreviewRetryService,
    FilmShapeSweepService,
    MediaDutyService,
    MediaJobsService,
  ],
  exports: [
    StorageConfig,
    StorageService,
    MediaLinkService,
    DownloadCacheService,
    HeicConverter,
    ThumbnailsService,
    ThumbnailQueueService,
    FilmPosterService,
    HlsService,
  ],
})
export class MediaModule {}
