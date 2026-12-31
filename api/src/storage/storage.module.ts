import { Module } from '@nestjs/common';
import { StorageController } from './storage.controller';
import { UploadsController } from './uploads.controller';
import { DownloadDutyService } from './download-duty.service';
import { DownloadSlotsService } from './download-slots.service';
import { ZipCacheService } from './zip-cache.service';
import { ZipStore } from './zip-store';
import { ZipTicketController } from './zip-ticket.controller';
import { MediaAlertsService } from './media-alerts.service';
import { MediaModule } from './media.module';
import { MediaSweepService } from './media-sweep.service';
import { SupportFilesService } from './support-files.service';
import { ReceiptFilesService } from './receipt-files.service';
import { ChatFilesService } from './chat-files.service';
import { UploadHandoffService } from './upload-handoff.service';
import { UploadReservationSweepService } from './upload-reservation-sweep.service';
import { PhotoReplaceService } from './photo-replace.service';

// What a media worker runs too is in MediaModule. What is provided here runs in
// the API alone.
@Module({
  imports: [MediaModule],
  controllers: [StorageController, UploadsController, ZipTicketController],
  providers: [
    UploadHandoffService,
    UploadReservationSweepService,
    PhotoReplaceService,
    DownloadSlotsService,
    DownloadDutyService,
    ZipStore,
    ZipCacheService,
    MediaSweepService,
    MediaAlertsService,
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
    MediaModule,
    DownloadSlotsService,
    ZipCacheService,
    SupportFilesService,
    ReceiptFilesService,
    ChatFilesService,
  ],
})
export class StorageModule {}
