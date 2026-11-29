import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { hlsPrefixFor, MediaLinkService } from './media-link.service';
import { displayShape, MediaProcessingService, probeMedia } from './media-processing.service';
import { StorageService } from './storage.service';

/**
 * Measures the films stored before rotationOf, and redoes those it finds the
 * wrong shape (migration 119 has the story).
 *
 * Newest first, since those are the deliveries most likely to be watched.
 * A measurement is one ffprobe, a few seconds; most films come out as stored
 * and are only marked. A film that comes out different has its width and
 * height corrected and its playback copy encoded again, its ladder dropped
 * and queued again, and any post it is in copied again. That is minutes of
 * encoding, so a tick redoes one film at most, and none while uploads are
 * being processed.
 *
 * No film is marked as processing at any point: "Getting ready" on every film
 * in every album for the length of the sweep would be worse than the fault.
 */

/** Work started in one tick, at most; see DisplayBackfillService. */
const TICK_BUDGET_MS = 50_000;

/** Films measured a minute when FILM_SHAPE_CHECKS_PER_MINUTE is not set. */
const DEFAULT_PER_MINUTE = 20;

const MAX_SHAPE_ATTEMPTS = 3;

/** Held while a film is measured and, maybe, re-encoded. */
const SHAPE_LEASE_MINUTES = 45;

/** The source URL outlives the encode, as in MediaProcessingService. */
const SOURCE_URL_TTL_SECONDS = 60 * 60;

/** A film as the claim hands it over. */
export interface FilmShapeRow {
  key: string;
  width_px: number | null;
  height_px: number | null;
  proxy_key: string | null;
  shape_attempts: number;
}

/**
 * The claim: the newest film still to measure, leased.
 *
 * Still to measure means not measured by the new code, with a copy to play
 * (the films whose copies the old size could have stretched), done processing
 * (`pending` is MediaProcessingService's, and it measures as it goes), not
 * given up on and not leased to anyone else. One statement, so choosing and
 * leasing cannot be split by another process doing the same.
 */
export const FILM_SHAPE_CLAIM_SQL = `update user_files f
    set shape_attempts = f.shape_attempts + 1,
        shape_next_at = now() + ($1 * interval '1 minute')
  where f.key = (
          select key
            from user_files
           where shape_checked_at is null
             and (proxy_key is not null or hls_prefix is not null)
             and processing_status = 'ready'
             and shape_attempts < $2
             and coalesce(shape_next_at, '-infinity') <= now()
           order by created_at desc, key
           for update skip locked
           limit 1
        )
  returning f.key, f.width_px, f.height_px, f.proxy_key, f.shape_attempts`;

/**
 * The corrected shape, and whatever was built from the old one sent to be
 * built again. In one statement with the new proxy key, so a reader never
 * sees the new size beside the old copy's absence or the other way round.
 *
 * The ladder: only a built one is dropped, and its prefix cleared so players
 * fall back to the corrected proxy until it is rebuilt. A queued ladder
 * builds from the frame anyway, and a failed one stays failed.
 */
export const FILM_SHAPE_FIX_SQL = `with before as (
         select key, hls_status = 'ready' as built
           from user_files
          where key = $1
          for update
       )
  update user_files f
     set width_px = $2,
         height_px = $3,
         proxy_key = coalesce($4, f.proxy_key),
         shape_checked_at = now(),
         shape_next_at = null,
         hls_prefix = case when before.built then null else f.hls_prefix end,
         hls_next_at = case when before.built then now() else f.hls_next_at end,
         hls_attempts = case when before.built then 0 else f.hls_attempts end,
         hls_status = case when before.built then 'pending' else f.hls_status end
    from before
   where f.key = before.key
  returning before.built as ladder_requeued`;

/**
 * Whether a stored size and a measured one disagree about the picture's
 * shape: one landscape and the other portrait (or square). That is the fault
 * this sweep is for, and the only disagreement worth an encode; a size that
 * is merely a few pixels out is corrected in place.
 */
export function shapeFlipped(
  stored: { width: number | null; height: number | null },
  measured: { width: number; height: number },
): boolean {
  if (!stored.width || !stored.height) return false;
  return Math.sign(stored.width - stored.height) !== Math.sign(measured.width - measured.height);
}

/**
 * A post's copy of the film, made at the wrong size too, is made again.
 * While it is, the post shows the album file, which is already corrected.
 */
export const FILM_SHAPE_RECOPY_SQL = `update showcase_items
    set copied_at = null, copy_attempts = 0, next_copy_at = now(), copy_error = null
  where file_key = $1
    and kind = 'video'
    and copied_at is not null
  returning id`;

@Injectable()
export class FilmShapeSweepService {
  private readonly logger = new Logger(FilmShapeSweepService.name);
  private running = false;
  private readonly perMinute: number;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly mediaLink: MediaLinkService,
    private readonly media: MediaProcessingService,
    config: ConfigService,
  ) {
    // 0 stops the sweep without a deploy. New uploads are measured anyway.
    const raw = Number(
      config.get<string>('FILM_SHAPE_CHECKS_PER_MINUTE', String(DEFAULT_PER_MINUTE)),
    );
    this.perMinute = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : DEFAULT_PER_MINUTE;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    if (this.running || !this.mediaLink.isConfigured) return;
    this.running = true;
    const started = Date.now();
    try {
      for (let done = 0; done < this.perMinute; done++) {
        if (Date.now() - started >= TICK_BUDGET_MS) break;
        if (this.media.busy) break;
        const film = await this.db.queryOne<FilmShapeRow>(FILM_SHAPE_CLAIM_SQL, [
          SHAPE_LEASE_MINUTES,
          MAX_SHAPE_ATTEMPTS,
        ]);
        if (!film) break;
        // One re-encode a minute at most: it is minutes of CPU.
        if ((await this.checkOne(film)) === 'redone') break;
      }
    } catch (error) {
      // The claim itself failed — the database, most likely. Next minute.
      this.logger.warn(
        `Film shape sweep stopped: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** Measures one film and redoes it if it is the wrong shape. Never throws. */
  async checkOne(film: FilmShapeRow): Promise<'same' | 'redone' | 'failed'> {
    try {
      const sourceUrl = await this.storage.mediaUrl(film.key, SOURCE_URL_TTL_SECONDS);
      if (!sourceUrl) throw new Error('Storage is not configured');

      const probe = await probeMedia(sourceUrl);
      const video = probe.streams?.find((stream) => stream.codec_type === 'video');
      const { width, height } = displayShape(video);
      const stored = { width: film.width_px, height: film.height_px };
      if (!width || !height || !shapeFlipped(stored, { width, height })) {
        // Right shape. The size is still taken when ffprobe gave one, so a
        // missing or slightly-off size is put right without an encode.
        await this.db.query(
          `update user_files
              set width_px = coalesce($2, width_px),
                  height_px = coalesce($3, height_px),
                  shape_checked_at = now(),
                  shape_next_at = null
            where key = $1`,
          [film.key, width || null, height || null],
        );
        return 'same';
      }

      // A proxy only where there was one: a film without one plays its
      // original, which every player turns upright by itself.
      let proxyKey: string | null = null;
      if (film.proxy_key) {
        proxyKey = await this.media.createProxy(film.key, sourceUrl, width, height);
        if (!proxyKey) throw new Error('The playback copy could not be made again');
      }

      const fixed = await this.db.queryOne<{ ladder_requeued: boolean }>(FILM_SHAPE_FIX_SQL, [
        film.key,
        width,
        height,
        proxyKey,
      ]);
      if (fixed?.ladder_requeued) {
        // Nothing points at it now, and the rebuild writes the same place.
        await this.mediaLink.removeTree(hlsPrefixFor(film.key));
      }
      const recopied = await this.db.query<{ id: string }>(FILM_SHAPE_RECOPY_SQL, [film.key]);

      this.logger.log(
        `Film ${film.key} was stored as ${film.width_px}x${film.height_px} and is ${width}x${height}: ` +
          `playback copy redone${fixed?.ladder_requeued ? ', ladder queued again' : ''}` +
          `${recopied.length > 0 ? `, ${recopied.length} post cop${recopied.length === 1 ? 'y' : 'ies'} queued again` : ''}`,
      );
      return 'redone';
    } catch (error) {
      // Left leased until its next try; the claim stops at MAX_SHAPE_ATTEMPTS.
      const delayMinutes = Math.min(240, 30 * 2 ** (film.shape_attempts - 1));
      await this.db
        .query(
          `update user_files set shape_next_at = now() + ($2 * interval '1 minute') where key = $1`,
          [film.key, delayMinutes],
        )
        .catch(() => undefined);
      this.logger.warn(
        `Film shape check ${film.shape_attempts >= MAX_SHAPE_ATTEMPTS ? 'given up' : 'will retry'} for ${film.key}: ` +
          (error instanceof Error ? error.message : String(error)).slice(0, 240),
      );
      return 'failed';
    }
  }
}
