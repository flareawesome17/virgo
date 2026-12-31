import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { MediaLinkService } from './media-link.service';
import { isStorageUnreachable } from './storage-outage';
import { StorageConfig } from './storage.config';
import { ThumbnailsService } from './thumbnails.service';

/**
 * Makes the previews an upload failed to get, later.
 *
 * A confirm makes a photograph's thumbnail, display copies and blur once, in
 * the background, and on any error marks it `failed`. Nothing came back for
 * it. So a burst of uploads from the same network as the server — a wedding,
 * a few hundred confirms in ten minutes — could leave most of them failed for
 * good: the originals are read back out of B2 over that same saturated line,
 * and each gave up after three 20-second connection timeouts. Production had
 * 737 such photographs from 2026-11-18 to 2026-12-15, in bursts of up to 269,
 * none with a thumbnail. Their albums and client links fell back to the
 * originals: 5–10 MB a tile for a JPEG, and a blank tile for a HEIC anywhere
 * but Safari.
 *
 * This runs `generate` on them again, the same work a confirm does, which
 * keeps what a file already has and converts a HEIC when it still can. Slow
 * and patient on purpose:
 *
 * - not before FIRST_RETRY_MINUTES after the failure, and never while an
 *   upload is being processed in this process (`thumbs.busy`), since a burst
 *   is when it would fail again;
 * - a few files a minute, one at a time, inside TICK_BUDGET_MS;
 * - later each time (`retryDelayMinutes`), and given up on after
 *   MAX_PREVIEW_ATTEMPTS, counted in `processing_attempts`, which nothing
 *   else reads for a failed photograph;
 * - a try that never reached storage is not counted at all, and ends the
 *   minute's work: the next file would only find the same. Counting them is
 *   how the outage of 2026-12-27 gave up on 176 good photographs for good.
 *
 * Claims are leased under `for update skip locked`, like the display
 * backfill's, so two API processes never take the same file.
 */

/** How long a claim is held before another tick may take the file again. */
const CLAIM_LEASE_MINUTES = 15;

/**
 * Tries per photograph, the upload's own included when the media queue
 * counted it. A file past this stays `failed`, and is left alone.
 */
export const MAX_PREVIEW_ATTEMPTS = 5;

/** Minutes after its upload failed before a photograph is first retried. */
export const FIRST_RETRY_MINUTES = 15;

/** See DisplayBackfillService: one file is finished, the next not started. */
const TICK_BUDGET_MS = 50_000;

/** Files a minute when PREVIEW_RETRY_PER_MINUTE is not set. */
const DEFAULT_PER_MINUTE = 2;

/** A HEIC's ffmpeg decode, as the display backfill allows it. */
const STILL_DECODE_TIMEOUT_MS = 60_000;

/** The public-bucket keys, as in DisplayBackfillService: never claimed. */
const PUBLIC_KEY_SQL = '^users/[^/]+/(avatars|covers|showcases)/';

/** A failed photograph's row, as the claim hands it over. */
export interface PreviewRetryRow {
  key: string;
  content_type: string | null;
  size_bytes: string | number;
  thumb_key: string | null;
  display_widths: number[] | null;
  blur_data_url: string | null;
  processing_attempts: number;
}

/**
 * The claim: the most recently failed photograph that is due, leased.
 *
 * Newest first, because that is the album somebody is most likely looking
 * at. Due means past its first wait (from `processed_at`, which a failure
 * stamps) and past any retry delay or lease (`next_processing_at`).
 */
export const PREVIEW_RETRY_CLAIM_SQL = `update user_files f
    set processing_attempts = f.processing_attempts + 1,
        next_processing_at = now() + ($1 * interval '1 minute')
  where f.key = (
          select key
            from user_files
           where processing_status = 'failed'
             and content_type like 'image/%'
             and processing_attempts < $2
             and coalesce(next_processing_at, '-infinity') <= now()
             and coalesce(processed_at, created_at) <= now() - ($3 * interval '1 minute')
             and key !~ '${PUBLIC_KEY_SQL}'
           order by processed_at desc nulls last, key
           for update skip locked
           limit 1
        )
  returning f.key, f.content_type, f.size_bytes, f.thumb_key, f.display_widths,
            f.blur_data_url, f.processing_attempts`;

/**
 * After a try that failed again: when to come back, or never.
 *
 * `generate` records its own failure and clears `next_processing_at`, which
 * would make the file due at once; this puts the wait back. Matches only a
 * row that is still failed, so a success, or a file deleted meanwhile, is
 * left as it is.
 */
export const PREVIEW_RETRY_LATER_SQL = `update user_files
    set next_processing_at = case when processing_attempts >= $3 then null
          else now() + ($2 * interval '1 minute') end
  where key = $1 and processing_status = 'failed'
  returning processing_attempts`;

/**
 * After a try that never reached storage: the same wait as a first failure,
 * and the try handed back.
 */
export const PREVIEW_RETRY_REFUND_SQL = `update user_files
    set processing_attempts = greatest(processing_attempts - 1, 0),
        next_processing_at = now() + ($2 * interval '1 minute')
  where key = $1 and processing_status = 'failed'`;

/** Minutes before the next try: a quarter of an hour, then four times longer each time. */
export function retryDelayMinutes(attempts: number): number {
  return 15 * 4 ** Math.max(0, attempts - 1);
}

@Injectable()
export class PreviewRetryService {
  private readonly logger = new Logger(PreviewRetryService.name);
  private running = false;
  private readonly perMinute: number;

  constructor(
    private readonly db: DatabaseService,
    private readonly thumbs: ThumbnailsService,
    private readonly mediaLink: MediaLinkService,
    private readonly storageConfig: StorageConfig,
    config: ConfigService,
  ) {
    // 0 turns it off without a deploy.
    const raw = Number(config.get<string>('PREVIEW_RETRY_PER_MINUTE', String(DEFAULT_PER_MINUTE)));
    this.perMinute = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : DEFAULT_PER_MINUTE;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async retryFailed(): Promise<void> {
    if (this.running || this.perMinute === 0) return;
    // Without storage there is nothing to read, and without the media host
    // nowhere to write the copies: a claim now would only use up a try.
    if (!this.mediaLink.isConfigured || !this.storageConfig.isConfigured) return;
    this.running = true;
    const started = Date.now();
    try {
      for (let done = 0; done < this.perMinute; done++) {
        if (Date.now() - started >= TICK_BUDGET_MS) break;
        if (this.thumbs.busy) break;
        const file = await this.db.queryOne<PreviewRetryRow>(PREVIEW_RETRY_CLAIM_SQL, [
          CLAIM_LEASE_MINUTES,
          MAX_PREVIEW_ATTEMPTS,
          FIRST_RETRY_MINUTES,
        ]);
        if (!file) break;
        if ((await this.retryOne(file)) === 'unreachable') break;
      }
    } catch (error) {
      // The claim itself failed — the database, most likely. Next minute.
      this.logger.warn(
        `Preview retry stopped: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** `unreachable` when storage could not be reached, so no other file is worth trying now. */
  private async retryOne(file: PreviewRetryRow): Promise<'done' | 'unreachable'> {
    let unreachable = false;
    // Never throws: a failure is written to the row as `failed` again.
    await this.thumbs.generate(
      file.key,
      file.content_type,
      Number(file.size_bytes),
      {
        thumbKey: file.thumb_key,
        displayWidths: file.display_widths,
        blurDataUrl: file.blur_data_url,
      },
      {
        stillDecodeTimeoutMs: STILL_DECODE_TIMEOUT_MS,
        onError: (error) => {
          unreachable = isStorageUnreachable(error);
        },
      },
    );

    try {
      if (unreachable) {
        await this.db.query(PREVIEW_RETRY_REFUND_SQL, [file.key, FIRST_RETRY_MINUTES]);
        this.logger.warn(`Previews will retry for ${file.key}: storage could not be reached`);
        return 'unreachable';
      }
      const still = await this.db.queryOne<{ processing_attempts: number }>(
        PREVIEW_RETRY_LATER_SQL,
        [file.key, retryDelayMinutes(file.processing_attempts), MAX_PREVIEW_ATTEMPTS],
      );
      if (still) {
        const gaveUp = still.processing_attempts >= MAX_PREVIEW_ATTEMPTS;
        this.logger.warn(
          `Previews ${gaveUp ? 'given up' : 'will retry'} for ${file.key} after try ${still.processing_attempts}`,
        );
      }
    } catch (error) {
      // The lease runs out by itself, so the file comes round again anyway.
      this.logger.warn(
        `Could not schedule the next preview try for ${file.key}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return unreachable ? 'unreachable' : 'done';
  }
}
