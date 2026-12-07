import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { QuotaService } from '../quota/quota.service';
import { StorageService } from './storage.service';

/** How many expired reservations one run settles. */
const SWEEP_BATCH = 200;

/**
 * Deletes uploads that were signed and never confirmed (migration 124).
 *
 * Only keys the server minted as upload tickets are ever looked at, and one
 * with a user_files row is kept whatever its reservation says: a confirm that
 * arrived late, or raced the sweep, has the last word. Everything a confirmed
 * file is derived into (thumbnails, posters, display copies) has no
 * reservation, so nothing here can reach it.
 */
@Injectable()
export class UploadReservationSweepService {
  private readonly logger = new Logger(UploadReservationSweepService.name);
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly quota: QuotaService,
    private readonly storage: StorageService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let discarded = 0;
    try {
      const expired = await this.db.query<{ key: string; upload_id: string | null }>(
        `select key, upload_id from upload_reservations
          where expires_at < now()
          order by expires_at
          limit $1`,
        [SWEEP_BATCH],
      );
      for (const row of expired) {
        if (!(await this.quota.isRecorded(row.key))) {
          // Aborts the upload if it was sent in parts, then deletes whatever
          // landed. Never throws: a delete that fails is logged there, and the
          // reservation goes anyway, since keeping it would only count the
          // bytes against the person forever.
          await this.storage.discardHandoff({ key: row.key, uploadId: row.upload_id });
          discarded++;
        }
        await this.quota.releaseUpload(row.key);
      }
      if (discarded > 0) {
        this.logger.log(`Deleted ${discarded} upload(s) that were never confirmed`);
      }
    } catch (err) {
      this.logger.error(`Upload reservation sweep failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
    return discarded;
  }
}
