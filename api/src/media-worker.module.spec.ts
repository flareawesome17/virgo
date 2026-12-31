import { Test } from '@nestjs/testing';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DatabaseService } from './database/database.service';
import { MediaWorkerModule } from './media-worker.module';
import { MediaDutyService } from './storage/media-duty.service';
import { MediaSweepService } from './storage/media-sweep.service';
import { UploadHandoffService } from './storage/upload-handoff.service';
import { ZipCacheService } from './storage/zip-cache.service';

jest.mock('archiver', () => ({ ZipArchive: class {} }));

/**
 * What a media worker is made of. The API's jobs, run once more in every
 * worker, would send each reminder and each bill several times, and the zip
 * cache empties its folder as it starts.
 */
describe('MediaWorkerModule', () => {
  const before = process.env.DATABASE_URL;
  beforeAll(() => {
    process.env.DATABASE_URL = 'postgresql://nobody@127.0.0.1:1/none';
  });
  afterAll(() => {
    if (before === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = before;
  });

  it('starts as a worker, with no scheduler and none of the jobs that must run once', async () => {
    const app = await Test.createTestingModule({ imports: [MediaWorkerModule] })
      .overrideProvider(DatabaseService)
      .useValue({ query: async () => [], queryOne: async () => null })
      .compile();

    expect(app.get(MediaDutyService, { strict: false }).worker).toBe(true);
    for (const kept of [SchedulerRegistry, ZipCacheService, MediaSweepService, UploadHandoffService]) {
      expect(() => app.get(kept, { strict: false })).toThrow();
    }
  });
});
