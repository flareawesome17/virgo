import type { ConfigService } from '@nestjs/config';
import type { DisplayBackfillService } from './display-backfill.service';
import type { FilmPosterService } from './film-poster.service';
import type { FilmShapeSweepService } from './film-shape-sweep.service';
import type { HeicSweepService } from './heic/heic-sweep.service';
import type { HlsService } from './hls.service';
import type { MediaDutyService } from './media-duty.service';
import { MediaJobsService } from './media-jobs.service';
import type { MediaProcessingService } from './media-processing.service';
import type { PreviewRetryService } from './preview-retry.service';
import type { ThumbnailQueueService } from './thumbnail-queue.service';

function jobs(worker: boolean, settings: Record<string, string> = {}) {
  const duty = { mine: true, worker };
  const photos = { tick: jest.fn(), giveUp: jest.fn() };
  const films = { processPending: jest.fn(async () => undefined), busy: false };
  const ladders = { processPending: jest.fn(async () => undefined) };
  const sweep = jest.fn(async () => undefined);
  const service = new MediaJobsService(
    duty as unknown as MediaDutyService,
    photos as unknown as ThumbnailQueueService,
    films as unknown as MediaProcessingService,
    { backfill: sweep } as unknown as FilmPosterService,
    ladders as unknown as HlsService,
    { tick: sweep } as unknown as HeicSweepService,
    { refreshPending: sweep } as unknown as DisplayBackfillService,
    { retryFailed: sweep } as unknown as PreviewRetryService,
    { tick: sweep } as unknown as FilmShapeSweepService,
    { get: (name: string) => settings[name] } as unknown as ConfigService,
  );
  service.onApplicationBootstrap();
  return { service, duty, photos, films, ladders, sweep };
}

const MINUTES = 60_000;

describe('MediaJobsService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('does nothing while the work is somebody else\'s, and starts when it is not', async () => {
    const { service, duty, photos, films, ladders, sweep } = jobs(false);
    duty.mine = false;
    await jest.advanceTimersByTimeAsync(5 * MINUTES);
    for (const job of [photos.tick, photos.giveUp, films.processPending, ladders.processPending, sweep]) {
      expect(job).not.toHaveBeenCalled();
    }
    duty.mine = true;
    await jest.advanceTimersByTimeAsync(2 * MINUTES);
    for (const job of [photos.tick, photos.giveUp, films.processPending, ladders.processPending, sweep]) {
      expect(job).toHaveBeenCalled();
    }
    service.onModuleDestroy();
  });

  it('gives a worker a smaller share than the API standing in for all of them', async () => {
    const api = jobs(false);
    const worker = jobs(true);
    const set = jobs(true, { MEDIA_WORKER_PHOTOS: '4', MEDIA_WORKER_FILMS: 'many' });
    await jest.advanceTimersByTimeAsync(10_000);
    const slots = (from: typeof api) => [
      from.photos.tick.mock.calls[0][0],
      (from.films.processPending.mock.calls as unknown[][])[0][0],
    ];
    expect([slots(api), slots(worker), slots(set)]).toEqual([
      [3, 2],
      [2, 1],
      [4, 1],
    ]);
    for (const each of [api, worker, set]) each.service.onModuleDestroy();
  });

  it('starts no streaming ladder in a worker that has a film', async () => {
    const { service, films, ladders } = jobs(true);
    films.busy = true;
    await jest.advanceTimersByTimeAsync(3 * MINUTES);
    expect(ladders.processPending).not.toHaveBeenCalled();
    films.busy = false;
    await jest.advanceTimersByTimeAsync(MINUTES);
    expect(ladders.processPending).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
  });

  it('carries on after a job threw, and stops when told to', async () => {
    const { service, photos } = jobs(true);
    photos.tick.mockImplementationOnce(() => {
      throw new Error('gone');
    });
    await jest.advanceTimersByTimeAsync(3_000);
    expect(photos.tick).toHaveBeenCalledTimes(3);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(3_000);
    expect(photos.tick).toHaveBeenCalledTimes(3);
  });
});
