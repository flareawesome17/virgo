import { writeFileSync } from 'node:fs';
import type { DatabaseService } from '../database/database.service';
import {
  FilmPosterService,
  isHdrTransfer,
  MAX_POSTER_ATTEMPTS,
  posterArgs,
  posterKeyFor,
  posterSeconds,
  TONEMAP_FILTER,
} from './film-poster.service';
import type { StorageService } from './storage.service';

/** What the fake ffprobe reports, and whether the fake ffmpeg refuses a tonemap. */
const tools = { transfer: 'bt709' as string | undefined, tonemapFails: false, calls: [] as string[][] };

jest.mock('node:child_process', () => ({
  // ffmpeg, as far as the service can tell: the frame lands at the last argument.
  execFile: jest.fn(
    (cmd: string, args: string[], _opts: unknown, done: (err: Error | null, out?: unknown) => void) => {
      tools.calls.push([cmd, ...args]);
      if (cmd === 'ffprobe') {
        done(null, { stdout: JSON.stringify({ streams: [{ color_transfer: tools.transfer }] }), stderr: '' });
        return;
      }
      if (tools.tonemapFails && args.join(' ').includes('zscale')) {
        done(new Error('No such filter: zscale'));
        return;
      }
      writeFileSync(args[args.length - 1], 'frame');
      done(null, { stdout: '', stderr: '' });
    },
  ),
}));
jest.mock('./blur', () => ({ blurDataUrl: jest.fn(async () => 'data:blur') }));

interface Row {
  poster_key: string | null;
  content_type: string | null;
  duration_ms: number | null;
  processing_status: string | null;
}

function make(row: Row | null, backlog: { key: string }[] = []) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const db = {
    queryOne: jest.fn(async () => row),
    query: jest.fn(async (sql: string, params: unknown[]) => {
      writes.push({ sql, params });
      return /set poster_next_at/.test(sql) ? backlog : [];
    }),
  } as unknown as DatabaseService;
  const storage = {
    mediaUrl: jest.fn(async () => 'https://b2/clip.mp4'),
    putDerived: jest.fn(async () => undefined),
  };
  const service = new FilmPosterService(db, storage as unknown as StorageService);
  return { service, db, storage, writes };
}

const film = (over: Partial<Row> = {}): Row => ({
  poster_key: null,
  content_type: 'video/mp4',
  duration_ms: 42_000,
  processing_status: 'ready',
  ...over,
});

const ffmpegRuns = () => tools.calls.filter(([cmd]) => cmd === 'ffmpeg');
const recorded = (writes: { sql: string; params: unknown[] }[]) =>
  writes.filter((w) => w.sql.includes('set poster_key = $2'));
const counted = (writes: { sql: string; params: unknown[] }[]) =>
  writes.filter((w) => w.sql.includes('poster_attempts + 1'));

beforeEach(() => {
  tools.transfer = 'bt709';
  tools.tonemapFails = false;
  tools.calls = [];
});

describe('posterKeyFor', () => {
  it('places a poster beside its film without changing the ownership prefix', () => {
    expect(posterKeyFor('users/u/albums/2026/08/clip.mov')).toBe(
      'users/u/albums/2026/08/clip-poster.webp',
    );
  });
});

describe('poster frame', () => {
  it('is taken a tenth of the way in, never past one second', () => {
    expect(posterSeconds(4_000)).toBe('0.40');
    expect(posterSeconds(600_000)).toBe('1.00');
    expect(posterSeconds(null)).toBe('1.00');
  });

  it('knows PQ and HLG films as HDR', () => {
    expect(isHdrTransfer('smpte2084')).toBe(true);
    expect(isHdrTransfer('arib-std-b67')).toBe(true);
    expect(isHdrTransfer('bt709')).toBe(false);
    expect(isHdrTransfer(null)).toBe(false);
  });

  it('scales an SDR film from its decoded, upright frame, and tonemaps an HDR one first', () => {
    const sdr = posterArgs('https://b2/clip.mov', 30_000, false, '/tmp/p.webp');
    const vf = sdr[sdr.indexOf('-vf') + 1];
    // From the frame ffmpeg decoded (already turned upright), long edge 1280.
    expect(vf).toContain('1280/max(iw,ih)');
    expect(vf).not.toContain('zscale');
    // Seek before the input; one frame of the first video stream; no -noautorotate.
    expect(sdr.indexOf('-ss')).toBeLessThan(sdr.indexOf('-i'));
    expect(sdr).toEqual(expect.arrayContaining(['-map', '0:v:0', '-frames:v', '1']));
    expect(sdr).not.toContain('-noautorotate');
    expect(sdr[sdr.length - 1]).toBe('/tmp/p.webp');

    const hdr = posterArgs('https://b2/clip.mov', 30_000, true, '/tmp/p.webp');
    expect(hdr[hdr.indexOf('-vf') + 1].startsWith(`${TONEMAP_FILTER},`)).toBe(true);
  });
});

describe('FilmPosterService.ensure', () => {
  it('makes, stores and records the poster of a finished film', async () => {
    const { service, storage, writes } = make(film());

    await expect(service.ensure('users/u/clip.mp4')).resolves.toBe('users/u/clip-poster.webp');

    expect(storage.putDerived).toHaveBeenCalledWith(
      'users/u/clip-poster.webp',
      Buffer.from('frame'),
      'image/webp',
    );
    expect(recorded(writes)[0]?.params).toEqual(['users/u/clip.mp4', 'users/u/clip-poster.webp', 'data:blur']);
  });

  it('asks ffprobe whether the film is HDR when nobody has said', async () => {
    tools.transfer = 'arib-std-b67';
    const { service } = make(film());
    await service.ensure('users/u/clip.mp4');
    expect(tools.calls[0][0]).toBe('ffprobe');
    expect(ffmpegRuns()[0].join(' ')).toContain('tonemap=tonemap=hable');
  });

  it('returns a poster that already exists without making another', async () => {
    const { service, storage } = make(film({ poster_key: 'users/u/clip-poster.webp' }));
    await expect(service.ensure('users/u/clip.mp4')).resolves.toBe('users/u/clip-poster.webp');
    expect(storage.putDerived).not.toHaveBeenCalled();
  });

  it('makes nothing for a film the media worker has not finished with', async () => {
    const { service, storage } = make(film({ processing_status: 'pending' }));
    await expect(service.ensure('users/u/clip.mp4')).resolves.toBeNull();
    expect(storage.mediaUrl).not.toHaveBeenCalled();
  });

  it('makes nothing for a photograph', async () => {
    const { service, storage } = make(film({ content_type: 'image/jpeg' }));
    await expect(service.ensure('users/u/a.jpg')).resolves.toBeNull();
    expect(storage.mediaUrl).not.toHaveBeenCalled();
  });

  it('answers null and counts the attempt when the frame cannot be stored', async () => {
    const { service, storage, writes } = make(film());
    storage.putDerived.mockRejectedValueOnce(new Error('B2 is down'));
    await expect(service.ensure('users/u/clip.mp4')).resolves.toBeNull();
    expect(recorded(writes)).toHaveLength(0);
    expect(counted(writes)[0]?.params).toEqual(['users/u/clip.mp4']);
  });

  it('makes one poster for two posts of the same film at once', async () => {
    const { service, storage } = make(film());
    const [a, b] = await Promise.all([service.ensure('users/u/clip.mp4'), service.ensure('users/u/clip.mp4')]);
    expect(a).toBe(b);
    expect(storage.putDerived).toHaveBeenCalledTimes(1);
  });
});

describe('FilmPosterService.attach', () => {
  it('uses the worker’s source and probe, without asking ffprobe again', async () => {
    const { service, storage, writes } = make(null);
    await expect(
      service.attach('users/u/clip.mov', 'https://b2/src.mov', 8_000, 'bt709'),
    ).resolves.toBe('users/u/clip-poster.webp');
    expect(tools.calls.some(([cmd]) => cmd === 'ffprobe')).toBe(false);
    expect(ffmpegRuns()[0]).toContain('https://b2/src.mov');
    expect(storage.mediaUrl).not.toHaveBeenCalled();
    expect(recorded(writes)).toHaveLength(1);
  });

  it('tonemaps an HDR film', async () => {
    const { service } = make(null);
    await service.attach('users/u/clip.mov', 'https://b2/src.mov', 8_000, 'smpte2084');
    expect(ffmpegRuns()).toHaveLength(1);
    expect(ffmpegRuns()[0].join(' ')).toContain('zscale=t=linear');
  });

  it('still gives an HDR film a frame when ffmpeg cannot tonemap', async () => {
    tools.tonemapFails = true;
    const { service, writes } = make(null);
    await expect(
      service.attach('users/u/clip.mov', 'https://b2/src.mov', 8_000, 'arib-std-b67'),
    ).resolves.toBe('users/u/clip-poster.webp');
    expect(ffmpegRuns()).toHaveLength(2);
    expect(ffmpegRuns()[1].join(' ')).not.toContain('zscale');
    expect(counted(writes)).toHaveLength(0);
  });
});

describe('FilmPosterService.backfill', () => {
  it('asks for films without a poster that have not failed too often, newest first', async () => {
    const { service, writes } = make(film(), []);
    await service.backfill();
    const select = writes.find((w) => /set poster_next_at/.test(w.sql));
    expect(select?.sql).toContain('poster_key is null');
    expect(select?.sql).toContain("processing_status = 'ready'");
    expect(select?.sql).toContain("content_type like 'video/%'");
    expect(select?.sql).toContain('order by created_at desc');
    expect(select?.params).toEqual([10, MAX_POSTER_ATTEMPTS, 15]);
    // Claimed, so two media workers never make the same poster.
    expect(select?.sql).toContain('for update skip locked');
  });

  it('gives each of them a poster, one at a time', async () => {
    const { service, storage } = make(film(), [{ key: 'users/u/a.mp4' }, { key: 'users/u/b.mov' }]);
    await service.backfill();
    expect(storage.putDerived.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      'users/u/a-poster.webp',
      'users/u/b-poster.webp',
    ]);
  });

  it('keeps going past a film that fails', async () => {
    const { service, storage, writes } = make(film(), [{ key: 'users/u/a.mp4' }, { key: 'users/u/b.mov' }]);
    storage.putDerived.mockRejectedValueOnce(new Error('B2 is down'));
    await service.backfill();
    expect(counted(writes).map((w) => w.params[0])).toEqual(['users/u/a.mp4']);
    expect(recorded(writes).map((w) => w.params[0])).toEqual(['users/u/b.mov']);
  });

  it('does not run twice at once', async () => {
    const { service, db } = make(film(), [{ key: 'users/u/a.mp4' }]);
    await Promise.all([service.backfill(), service.backfill()]);
    const selects = (db.query as jest.Mock).mock.calls.filter(([sql]) => /set poster_next_at/.test(sql));
    expect(selects).toHaveLength(1);
  });
});
