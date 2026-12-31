import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DisplayBackfillService } from './display-backfill.service';
import { FilmPosterService } from './film-poster.service';
import { FilmShapeSweepService } from './film-shape-sweep.service';
import { HeicSweepService } from './heic/heic-sweep.service';
import { HlsService } from './hls.service';
import { MediaDutyService } from './media-duty.service';
import { FILM_SLOTS, MediaProcessingService } from './media-processing.service';
import { PreviewRetryService } from './preview-retry.service';
import { ThumbnailQueueService } from './thumbnail-queue.service';
import { PHOTO_SLOTS } from './thumbnails.service';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** Somebody has just uploaded it and is looking at the album. */
const PHOTOS_EVERY = SECOND;

/** A film takes minutes, so a few seconds more before it starts is nothing. */
const FILMS_EVERY = 10 * SECOND;

/**
 * Per worker, when MEDIA_WORKER_PHOTOS and MEDIA_WORKER_FILMS are not set.
 *
 * Two workers of these together do four photographs and two films at once.
 * Two films are what fills the production machine (FILM_SLOTS), and each
 * photograph downloads its whole original over the same line.
 */
const WORKER_PHOTOS = 2;
const WORKER_FILMS = 1;

/**
 * Runs every job that makes something out of an uploaded file: previews,
 * films' playback copies and posters, streaming ladders, and the sweeps that
 * redo or repair them.
 *
 * The same list runs in the API and in a media worker, and only the one on
 * duty (MediaDutyService) does anything. Timers of its own rather than @Cron,
 * because a worker must run these jobs and no others: with no scheduler in
 * its process, a daily email or a billing sweep cannot run there however it
 * comes to be loaded.
 *
 * Each job already skips a run while its last one is going, and claims every
 * file it touches, so two processes can run all of them.
 */
@Injectable()
export class MediaJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MediaJobsService.name);
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly photoSlots: number;
  private readonly filmSlots: number;

  constructor(
    private readonly duty: MediaDutyService,
    private readonly photos: ThumbnailQueueService,
    private readonly films: MediaProcessingService,
    private readonly posters: FilmPosterService,
    private readonly ladders: HlsService,
    private readonly heics: HeicSweepService,
    private readonly displays: DisplayBackfillService,
    private readonly retries: PreviewRetryService,
    private readonly shapes: FilmShapeSweepService,
    config: ConfigService,
  ) {
    const setting = (name: string, fallback: number) => {
      const value = Number(config.get<string>(name));
      return Number.isInteger(value) && value > 0 ? value : fallback;
    };
    this.photoSlots = duty.worker ? setting('MEDIA_WORKER_PHOTOS', WORKER_PHOTOS) : PHOTO_SLOTS;
    this.filmSlots = duty.worker ? setting('MEDIA_WORKER_FILMS', WORKER_FILMS) : FILM_SLOTS;
  }

  onApplicationBootstrap(): void {
    const mine = () => this.duty.mine;
    this.every(PHOTOS_EVERY, 'photos', () => this.photos.tick(this.photoSlots, mine));
    this.every(FILMS_EVERY, 'films', () => this.films.processPending(this.filmSlots, mine));
    this.every(MINUTE, 'photos given up', () => this.photos.giveUp());
    this.every(MINUTE, 'ladders', () => {
      // Two workers would otherwise add two ladders to their two films, on a
      // machine two films fill. A ladder is only for smoother streaming of a
      // film that already plays, so it waits until this worker has no film.
      if (this.duty.worker && this.films.busy) return;
      return this.ladders.processPending();
    });
    this.every(MINUTE, 'HEICs', () => this.heics.tick());
    this.every(MINUTE, 'display copies', () => this.displays.refreshPending());
    this.every(MINUTE, 'preview retries', () => this.retries.retryFailed());
    this.every(MINUTE, 'film shapes', () => this.shapes.tick());
    this.every(2 * MINUTE, 'posters', () => this.posters.backfill());
  }

  private every(ms: number, name: string, job: () => void | Promise<void>): void {
    const run = async () => {
      if (!this.duty.mine) return;
      try {
        await job();
      } catch (error) {
        this.logger.warn(
          `${name} stopped: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    };
    this.timers.push(setInterval(() => void run(), ms));
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearInterval(timer);
  }
}
