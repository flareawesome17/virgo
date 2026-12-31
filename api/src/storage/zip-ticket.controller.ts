import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { clientGone } from './client-gone';
import { DownloadSlotsService, TOO_MANY_DOWNLOADS_MESSAGE } from './download-slots.service';
import { StorageService } from './storage.service';
import { streamZip } from './zip';

/**
 * "Download selected" in the apps, once its ticket is issued
 * (StorageController.zipTicket). A controller of its own because the download
 * workers serve it too.
 */
@Controller('storage')
export class ZipTicketController {
  private readonly logger = new Logger(ZipTicketController.name);

  constructor(
    private readonly storage: StorageService,
    private readonly slots: DownloadSlotsService,
  ) {}

  /**
   * The zip a ticket names. Public because it is reached by navigation, which
   * carries no bearer header — the ticket is the credential, and it is short
   * lived, bound to its keys, and re-authorised against the album here.
   */
  @Public()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Get('zip/:token')
  async zip(@Param('token') token: string, @Res() res: Response): Promise<void> {
    let download: Awaited<ReturnType<StorageService['redeemZipTicket']>>;
    try {
      download = await this.storage.redeemZipTicket(token);
    } catch {
      // A navigation, so a sentence rather than a JSON error body.
      res.status(404).type('text/plain').send('This download has expired. Start it again from the album.');
      return;
    }
    // Held until the response closes: the zip has been handed over well
    // before a slow client has read the end of it.
    const gone = clientGone(res);
    const release = await this.slots.take(`user:${download.userId}`, { signal: gone });
    if (gone.aborted) {
      release?.();
      return;
    }
    if (!release) {
      res.status(429).type('text/plain').send(TOO_MANY_DOWNLOADS_MESSAGE);
      return;
    }
    gone.addEventListener('abort', release);
    await streamZip(
      res,
      download.zipName,
      download.files,
      (key) => this.storage.readStream(key, 0, { forDownload: true }),
      this.logger,
      { reopen: (key, from) => this.storage.readStream(key, from, { forDownload: true }) },
    );
  }
}
