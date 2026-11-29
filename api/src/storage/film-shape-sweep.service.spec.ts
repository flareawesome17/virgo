import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import {
  FILM_SHAPE_CLAIM_SQL,
  FILM_SHAPE_FIX_SQL,
  FILM_SHAPE_RECOPY_SQL,
  FilmShapeSweepService,
  shapeFlipped,
  type FilmShapeRow,
} from './film-shape-sweep.service';
import { hlsPrefixFor, type MediaLinkService } from './media-link.service';
import { probeMedia, type MediaProcessingService, type ProbeResult } from './media-processing.service';
import type { StorageService } from './storage.service';

jest.mock('./media-processing.service', () => ({
  ...jest.requireActual('./media-processing.service'),
  probeMedia: jest.fn(),
}));

const probe = probeMedia as jest.MockedFunction<typeof probeMedia>;

/** What ffprobe says about an iPhone HDR portrait clip: DOVI record first. */
const IPHONE_HDR_PORTRAIT: ProbeResult = {
  streams: [
    {
      codec_type: 'video',
      codec_name: 'hevc',
      width: 1920,
      height: 1080,
      side_data_list: [{}, { rotation: -90 }],
    },
  ],
};

const LANDSCAPE: ProbeResult = {
  streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080 }],
};

function film(overrides: Partial<FilmShapeRow> = {}): FilmShapeRow {
  return {
    key: 'users/u/albums/2026/11/IMG_0001.mov',
    width_px: 1920,
    height_px: 1080,
    proxy_key: 'users/u/albums/2026/11/IMG_0001-web.mp4',
    shape_attempts: 1,
    ...overrides,
  };
}

function harness({
  claims = [] as (FilmShapeRow | null)[],
  busy = false,
  mediaHost = true,
  proxy = jest.fn().mockResolvedValue('users/u/albums/2026/11/IMG_0001-web.mp4'),
  ladderBuilt = true,
  recopied = [] as { id: string }[],
  perMinute,
}: {
  claims?: (FilmShapeRow | null)[];
  busy?: boolean;
  mediaHost?: boolean;
  proxy?: jest.Mock;
  ladderBuilt?: boolean;
  recopied?: { id: string }[];
  perMinute?: string;
} = {}) {
  const queue = [...claims];
  const queryOne = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql === FILM_SHAPE_CLAIM_SQL) return queue.shift() ?? null;
    if (sql === FILM_SHAPE_FIX_SQL) return { ladder_requeued: ladderBuilt };
    return null;
  });
  const query = jest.fn(async (sql: string, _params?: unknown[]) =>
    sql === FILM_SHAPE_RECOPY_SQL ? recopied : [],
  );
  const removeTree = jest.fn().mockResolvedValue(undefined);
  const service = new FilmShapeSweepService(
    { query, queryOne } as unknown as DatabaseService,
    { mediaUrl: jest.fn().mockResolvedValue('https://b2.example/signed') } as unknown as StorageService,
    { isConfigured: mediaHost, removeTree } as unknown as MediaLinkService,
    { busy, createProxy: proxy } as unknown as MediaProcessingService,
    {
      get: (key: string, fallback?: string) =>
        key === 'FILM_SHAPE_CHECKS_PER_MINUTE' && perMinute !== undefined ? perMinute : fallback,
    } as unknown as ConfigService,
  );
  return { service, query, queryOne, removeTree, proxy };
}

beforeEach(() => probe.mockReset());

describe('shapeFlipped', () => {
  it('is true when the stored size and the picture disagree about the shape', () => {
    expect(shapeFlipped({ width: 1920, height: 1080 }, { width: 1080, height: 1920 })).toBe(true);
    expect(shapeFlipped({ width: 1080, height: 1920 }, { width: 1920, height: 1080 })).toBe(true);
  });

  it('is false for the same shape, even a few pixels out', () => {
    expect(shapeFlipped({ width: 1920, height: 1080 }, { width: 1920, height: 1080 })).toBe(false);
    expect(shapeFlipped({ width: 1920, height: 1088 }, { width: 1920, height: 1080 })).toBe(false);
  });

  it('is false with no stored size, which needs a size and not an encode', () => {
    expect(shapeFlipped({ width: null, height: null }, { width: 1080, height: 1920 })).toBe(false);
  });
});

describe('FilmShapeSweepService.checkOne', () => {
  it('only marks a film whose shape was stored right', async () => {
    probe.mockResolvedValue(LANDSCAPE);
    const { service, query, proxy } = harness();
    await expect(service.checkOne(film())).resolves.toBe('same');
    expect(proxy).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('shape_checked_at = now()');
    expect(query.mock.calls[0][1]).toEqual([film().key, 1920, 1080]);
  });

  it('redoes an iPhone HDR portrait clip that was stored as landscape', async () => {
    probe.mockResolvedValue(IPHONE_HDR_PORTRAIT);
    const { service, queryOne, removeTree, proxy, query } = harness({
      recopied: [{ id: 'piece-1' }],
    });

    await expect(service.checkOne(film())).resolves.toBe('redone');

    // The proxy is encoded again for the upright size.
    expect(proxy).toHaveBeenCalledWith(film().key, 'https://b2.example/signed', 1080, 1920);
    // The size is corrected with the new copy, the built ladder dropped…
    expect(queryOne).toHaveBeenCalledWith(FILM_SHAPE_FIX_SQL, [
      film().key,
      1080,
      1920,
      'users/u/albums/2026/11/IMG_0001-web.mp4',
    ]);
    expect(removeTree).toHaveBeenCalledWith(hlsPrefixFor(film().key));
    // …and the posts it is in are copied again.
    expect(query).toHaveBeenCalledWith(FILM_SHAPE_RECOPY_SQL, [film().key]);
  });

  it('keeps a ladder that was not built yet, since it builds from the frame', async () => {
    probe.mockResolvedValue(IPHONE_HDR_PORTRAIT);
    const { service, removeTree } = harness({ ladderBuilt: false });
    await expect(service.checkOne(film())).resolves.toBe('redone');
    expect(removeTree).not.toHaveBeenCalled();
  });

  it('corrects the size of a film without a proxy, with no encode', async () => {
    probe.mockResolvedValue(IPHONE_HDR_PORTRAIT);
    const { service, queryOne, proxy } = harness();
    await expect(service.checkOne(film({ proxy_key: null }))).resolves.toBe('redone');
    expect(proxy).not.toHaveBeenCalled();
    expect(queryOne).toHaveBeenCalledWith(FILM_SHAPE_FIX_SQL, [film().key, 1080, 1920, null]);
  });

  it('changes nothing and tries later when the proxy cannot be made again', async () => {
    probe.mockResolvedValue(IPHONE_HDR_PORTRAIT);
    const { service, queryOne, query } = harness({ proxy: jest.fn().mockResolvedValue(null) });
    await expect(service.checkOne(film())).resolves.toBe('failed');
    expect(queryOne).not.toHaveBeenCalledWith(FILM_SHAPE_FIX_SQL, expect.anything());
    expect(query.mock.calls[0][0]).toContain('shape_next_at = now()');
    expect(query.mock.calls[0][1]).toEqual([film().key, 30]);
  });

  it('tries later when ffprobe fails', async () => {
    probe.mockRejectedValue(new Error('Server returned 403 Forbidden'));
    const { service, query } = harness();
    await expect(service.checkOne(film({ shape_attempts: 2 }))).resolves.toBe('failed');
    expect(query.mock.calls[0][1]).toEqual([film().key, 60]);
  });
});

describe('FilmShapeSweepService.tick', () => {
  it('measures films until one has to be redone, then stops for the minute', async () => {
    probe
      .mockResolvedValueOnce(LANDSCAPE)
      .mockResolvedValueOnce(IPHONE_HDR_PORTRAIT)
      .mockResolvedValueOnce(LANDSCAPE);
    const { service, proxy, queryOne } = harness({
      claims: [film({ key: 'a.mov' }), film({ key: 'b.mov' }), film({ key: 'c.mov' })],
    });
    await service.tick();
    expect(proxy).toHaveBeenCalledTimes(1);
    expect(proxy.mock.calls[0][0]).toBe('b.mov');
    // a and b were claimed; c waits for the next minute.
    expect(queryOne.mock.calls.filter(([sql]) => sql === FILM_SHAPE_CLAIM_SQL)).toHaveLength(2);
  });

  it('waits while uploads are being encoded', async () => {
    const { service, queryOne } = harness({ claims: [film()], busy: true });
    await service.tick();
    expect(queryOne).not.toHaveBeenCalled();
  });

  it('does nothing without a media host to put copies on', async () => {
    const { service, queryOne } = harness({ claims: [film()], mediaHost: false });
    await service.tick();
    expect(queryOne).not.toHaveBeenCalled();
  });

  it('stops when FILM_SHAPE_CHECKS_PER_MINUTE is 0', async () => {
    const { service, queryOne } = harness({ claims: [film()], perMinute: '0' });
    await service.tick();
    expect(queryOne).not.toHaveBeenCalled();
  });
});
