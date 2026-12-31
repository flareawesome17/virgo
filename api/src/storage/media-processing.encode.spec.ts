import { Logger } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { FilmPosterService } from './film-poster.service';
import type { MediaLinkService } from './media-link.service';
import { CLAIM_PENDING_SQL, MediaProcessingService } from './media-processing.service';
import type { StorageService } from './storage.service';
import type { ThumbnailsService } from './thumbnails.service';

/** How the fake ffmpeg ends. Null is a finished encode. */
let encode: Error | null = null;

jest.mock('node:child_process', () => ({
  execFile: jest.fn(
    (cmd: string, _args: string[], _opts: unknown, done: (err: Error | null, out?: unknown) => void) => {
      if (cmd === 'ffmpeg') return done(encode, { stdout: '', stderr: '' });
      const streams = [{ codec_type: 'video', codec_name: 'hevc', width: 3840, height: 2160 }];
      return done(null, { stdout: JSON.stringify({ streams, format: { duration: '1800' } }), stderr: '' });
    },
  ),
}));

/** Processes one film on its `attempt`th try and returns what was written. */
async function process(attempt: number): Promise<{ sql: string; params: unknown[] }> {
  const due = [
    { key: 'users/u/film.mov', content_type: 'video/quicktime', poster_key: 'p', processing_attempts: attempt },
  ];
  const writes: { sql: string; params: unknown[] }[] = [];
  const service = new MediaProcessingService(
    {
      queryOne: async (sql: string) => (sql === CLAIM_PENDING_SQL ? (due.shift() ?? null) : null),
      query: async (sql: string, params: unknown[]) => {
        writes.push({ sql, params });
        return [];
      },
    } as unknown as DatabaseService,
    { mediaUrl: async () => 'https://b2/source' } as unknown as StorageService,
    {
      isConfigured: true,
      stagePathFor: async () => 'no-such-folder/film.mp4.part',
      publish: async () => undefined,
    } as unknown as MediaLinkService,
    {} as FilmPosterService,
    { busy: false } as ThumbnailsService,
  );
  await service.processPending(1);
  expect(writes).toHaveLength(1);
  return writes[0];
}

const timedOut = () => Object.assign(new Error('Command failed: ffmpeg'), { killed: true, signal: 'SIGTERM' });
const outOfMemory = () => Object.assign(new Error('Command failed: ffmpeg'), { killed: false, signal: 'SIGKILL' });
const cannotDecode = () => Object.assign(new Error('Invalid data found'), { killed: false, signal: null, code: 1 });

beforeEach(() => {
  encode = null;
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('MediaProcessingService playback copies', () => {
  it('records the copy of a film it finished', async () => {
    const { sql, params } = await process(1);
    expect(sql).toContain("processing_status = 'ready'");
    expect(params[1]).toEqual(expect.any(String));
  });

  it.each([
    ['ran out of time', timedOut],
    ['was killed for its memory', outOfMemory],
  ])('tries again when the encode %s', async (_what, error) => {
    encode = error();
    const { params } = await process(1);
    expect(params.slice(0, 2)).toEqual(['users/u/film.mov', 'pending']);
  });

  it('lets the film be seen without a copy when that happens twice', async () => {
    encode = timedOut();
    const { sql, params } = await process(2);
    expect(sql).toContain("processing_status = 'ready'");
    expect(params[1]).toBeNull();
  });

  it('does not try again a film ffmpeg cannot read', async () => {
    encode = cannotDecode();
    const { sql, params } = await process(1);
    expect(sql).toContain("processing_status = 'ready'");
    expect(params[1]).toBeNull();
  });
});
