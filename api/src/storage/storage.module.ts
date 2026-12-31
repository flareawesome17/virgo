import { Module } from '@nestjs/common';
import { StorageConfig } from './storage.config';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { DownloadCacheService } from './download-cache.service';
import { DownloadSlotsService } from './download-slots.service';
import { ZipCacheService } from './zip-cache.service';
import { ThumbnailsService } from './thumbnails.service';
import { HlsService } from './hls.service';
import { MediaLinkService } from './media-link.service';
import { MediaProcessingService } from './media-processing.service';
import { MediaSweepService } from './media-sweep.service';
import { DisplayBackfillService } from './display-backfill.service';
import { PreviewRetryService } from './preview-retry.service';
import { FilmPosterService } from './film-poster.service';
import { SupportFilesService } from './support-files.service';
import { ReceiptFilesService } from './receipt-files.service';
import { ChatFilesService } from './chat-files.service';
import { UploadHandoffService } from './upload-handoff.service';
import { UploadReservationSweepService } from './upload-reservation-sweep.service';
import { HeicConverter } from './heic/heic-converter.service';
import { HeicSweepService } from './heic/heic-sweep.service';
import { FilmShapeSweepService } from './film-shape-sweep.service';
import { PhotoReplaceService } from './photo-replace.service';

@Module({
  controllers: [StorageController],
  providers: [
    UploadHandoffService,
    UploadReservationSweepService,
    HeicConverter,
    HeicSweepService,
    PhotoReplaceService,
    StorageConfig,
    StorageService,
    DownloadCacheService,
    DownloadSlotsService,
    ZipCacheService,
    ThumbnailsService,
    MediaLinkService,
    MediaProcessingService,
    FilmShapeSweepService,
    HlsService,
    MediaSweepService,
    DisplayBackfillService,
    PreviewRetryService,
    FilmPosterService,
    SupportFilesService,
    ReceiptFilesService,
    ChatFilesService,
  ],
  // StorageConfig is exported so other modules can turn an object key into a
  // public URL without depending on the whole storage service. MediaLinkService
  // is exported for the same reason — the client gallery signs its own
  // rendition URLs and needs the media origin for its Content-Security-Policy.
  // HlsService is exported because sharing an album is what queues a ladder,
  // and that happens in AlbumShareService. SupportFilesService is shared by
  // the support desk and by account deletion, which erases a customer's files;
  // ReceiptFilesService the same way, by the money ledger and account deletion.
  // ChatFilesService by chat and by account deletion, like receipts.
  // FilmPosterService because posting a film to a showcase makes its poster
  // frame when the film has none yet.
  exports: [
    StorageService,
    DownloadCacheService,
    DownloadSlotsService,
    ZipCacheService,
    StorageConfig,
    ThumbnailsService,
    MediaLinkService,
    HlsService,
    FilmPosterService,
    SupportFilesService,
    ReceiptFilesService,
    ChatFilesService,
  ],
})
export class StorageModule {}
