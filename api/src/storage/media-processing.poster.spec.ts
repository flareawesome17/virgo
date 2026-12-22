import type { DatabaseService } from '../database/database.service';
import type { FilmPosterService } from './film-poster.service';
import type { MediaLinkService } from './media-link.service';
import { CLAIM_PENDING_SQL, MediaProcessingService, PROBE_ENTRIES } from './media-processing.service';
import type { StorageService } from './storage.service';
import type { ThumbnailsService } from './thumbnails.service';

/** What the fake ffprobe reports for the file being processed. */
const probe = { streams: [] as Record<string, unknown>[] };

jest.mock('node:child_process', () => ({
  execFile: jest.fn(
    (_cmd: string, _args: string[], _opts: unknown, done: (err: Error | null, out?: unknown) => void) => {
      done(null, { stdout: JSON.stringify({ streams: probe.streams, format: { duration: '12.0' } }), stderr: '' });
    },
  ),
}));

function worker(row: { key: string; content_type: string; poster_key: string | null }) {
  const updates: unknown[][] = [];
  const due = [{ ...row, processing_attempts: 1 }];
  const db = {
    queryOne: jest.fn(async (sql: string) =>
      sql === CLAIM_PENDING_SQL ? (due.shift() ?? null) : null,
    ),
    query: jest.fn(async (_sql: string, params: unknown[]) => {
      updates.push(params);
      return [];
    }),
  } as unknown as DatabaseService;
  const storage = { mediaUrl: jest.fn(async () => 'https://b2/source') } as unknown as StorageService;
  // No media host: the proxy step returns at once, so only the poster is exercised.
  const mediaLink = { isConfigured: false } as unknown as MediaLinkService;
  const posters = { attach: jest.fn(async () => 'poster-key') };
  const service = new MediaProcessingService(
    db,
    storage,
    mediaLink,
    posters as unknown as FilmPosterService,
    { busy: false } as ThumbnailsService,
  );
  return { service, posters, updates };
}

describe('MediaProcessingService posters', () => {
  it('asks ffprobe for the colour transfer', () => {
    expect(PROBE_ENTRIES).toContain('color_transfer');
  });

  it('gives a film its poster, with the HDR transfer it probed', async () => {
    probe.streams = [
      { codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, color_transfer: 'arib-std-b67', side_data_list: [{}, { rotation: -90 }] },
    ];
    const { service, posters, updates } = worker({ key: 'users/u/a.mov', content_type: 'video/quicktime', poster_key: null });
    await service.processPending();
    expect(posters.attach).toHaveBeenCalledWith('users/u/a.mov', 'https://b2/source', 12_000, 'arib-std-b67');
    // Still finished as ready, measured upright.
    expect(updates[0].slice(0, 4)).toEqual(['users/u/a.mov', null, 1080, 1920]);
  });

  it('keeps the poster a film processed again already has', async () => {
    probe.streams = [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 }];
    const { service, posters } = worker({ key: 'users/u/a.mp4', content_type: 'video/mp4', poster_key: 'users/u/a-poster.webp' });
    await service.processPending();
    expect(posters.attach).not.toHaveBeenCalled();
  });

  it('gives a photograph none', async () => {
    probe.streams = [{ codec_type: 'video', codec_name: 'mjpeg', width: 4000, height: 3000 }];
    const { service, posters } = worker({ key: 'users/u/a.jpg', content_type: 'image/jpeg', poster_key: null });
    await service.processPending();
    expect(posters.attach).not.toHaveBeenCalled();
  });
});
