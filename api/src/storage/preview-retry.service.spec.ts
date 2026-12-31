import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import type { MediaLinkService } from './media-link.service';
import {
  FIRST_RETRY_MINUTES,
  MAX_PREVIEW_ATTEMPTS,
  PREVIEW_RETRY_CLAIM_SQL,
  PREVIEW_RETRY_LATER_SQL,
  PREVIEW_RETRY_REFUND_SQL,
  PreviewRetryService,
  retryDelayMinutes,
  type PreviewRetryRow,
} from './preview-retry.service';
import type { StorageConfig } from './storage.config';
import type { ThumbnailsService } from './thumbnails.service';

function row(key: string, attempts = 1): PreviewRetryRow {
  return {
    key,
    content_type: 'image/jpeg',
    size_bytes: '7236626',
    thumb_key: null,
    display_widths: null,
    blur_data_url: null,
    processing_attempts: attempts,
  };
}

/**
 * The job over a queue of claims, with the database and the thumbnail
 * service faked. `stillFailed` lists the keys that are still failed after
 * `generate`, and the try count the row then holds.
 */
function harness({
  claims = [] as (PreviewRetryRow | null)[],
  stillFailed = {} as Record<string, number>,
  perMinute,
  mediaHost = true,
  busy = false,
  generate = jest.fn().mockResolvedValue('thumb.webp'),
}: {
  claims?: (PreviewRetryRow | null)[];
  stillFailed?: Record<string, number>;
  perMinute?: string;
  mediaHost?: boolean;
  busy?: boolean;
  generate?: jest.Mock;
} = {}) {
  const queue = [...claims];
  const later: unknown[][] = [];
  const queryOne = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql === PREVIEW_RETRY_CLAIM_SQL) return queue.shift() ?? null;
    later.push(params);
    const key = params[0] as string;
    return key in stillFailed ? { processing_attempts: stillFailed[key] } : null;
  });
  const thumbs = { generate, busy };
  const query = jest.fn().mockResolvedValue([]);
  const service = new PreviewRetryService(
    { queryOne, query } as unknown as DatabaseService,
    thumbs as unknown as ThumbnailsService,
    { isConfigured: mediaHost } as unknown as MediaLinkService,
    { isConfigured: true } as unknown as StorageConfig,
    {
      get: (key: string, fallback?: string) =>
        key === 'PREVIEW_RETRY_PER_MINUTE' && perMinute !== undefined ? perMinute : fallback,
    } as unknown as ConfigService,
  );
  return { service, queryOne, query, generate, thumbs, later };
}

describe('the preview retry claim', () => {
  it('chooses only failed photographs that are due, and leases the one it takes', () => {
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain("processing_status = 'failed'");
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain("content_type like 'image/%'");
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain('processing_attempts < $2');
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain("coalesce(next_processing_at, '-infinity') <= now()");
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain(
      "coalesce(processed_at, created_at) <= now() - ($3 * interval '1 minute')",
    );
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain("key !~ '^users/[^/]+/(avatars|covers|showcases)/'");
    expect(PREVIEW_RETRY_CLAIM_SQL).toMatch(
      /order by processed_at desc nulls last, key\s+for update skip locked\s+limit 1/,
    );
    expect(PREVIEW_RETRY_CLAIM_SQL).toContain('processing_attempts = f.processing_attempts + 1');
  });

  it('puts back the wait only on a row that is still failed', () => {
    expect(PREVIEW_RETRY_LATER_SQL).toContain("where key = $1 and processing_status = 'failed'");
    expect(PREVIEW_RETRY_LATER_SQL).toContain('when processing_attempts >= $3 then null');
  });

  it('gives back a try only on a row that is still failed, and never below none', () => {
    expect(PREVIEW_RETRY_REFUND_SQL).toContain('greatest(processing_attempts - 1, 0)');
    expect(PREVIEW_RETRY_REFUND_SQL).toContain("where key = $1 and processing_status = 'failed'");
  });

  it('passes the lease, the try limit and the first wait', async () => {
    const { service, queryOne } = harness();

    await service.retryFailed();

    expect(queryOne).toHaveBeenCalledWith(PREVIEW_RETRY_CLAIM_SQL, [
      15,
      MAX_PREVIEW_ATTEMPTS,
      FIRST_RETRY_MINUTES,
    ]);
  });
});

describe('retryDelayMinutes', () => {
  it('waits a quarter of an hour, then four times longer each time', () => {
    expect([1, 2, 3, 4].map(retryDelayMinutes)).toEqual([15, 60, 240, 960]);
    expect(retryDelayMinutes(0)).toBe(15);
  });
});

describe('PreviewRetryService.retryFailed', () => {
  it('runs the upload’s own preview work again, keeping what the file has', async () => {
    const file = { ...row('users/u/albums/2026/12/a.heic'), content_type: 'image/heic', thumb_key: 't.webp' };
    const { service, generate } = harness({ claims: [file] });

    await service.retryFailed();

    expect(generate).toHaveBeenCalledWith(
      'users/u/albums/2026/12/a.heic',
      'image/heic',
      7_236_626,
      { thumbKey: 't.webp', displayWidths: null, blurDataUrl: null },
      { stillDecodeTimeoutMs: 60_000, onError: expect.any(Function) },
    );
  });

  /** `generate`, failing for every file with `error` the way the real one does. */
  const failingWith = (error: unknown) =>
    jest.fn(async (...args: Parameters<ThumbnailsService['generate']>) => {
      args[4]?.onError?.(error);
      return null;
    });

  it('hands the try back when storage could not be reached, and leaves the rest for later', async () => {
    const { service, generate, query, later } = harness({
      claims: [row('users/u/albums/2026/12/a.jpg', 5), row('users/u/albums/2026/12/b.jpg', 5)],
      stillFailed: { 'users/u/albums/2026/12/a.jpg': 5, 'users/u/albums/2026/12/b.jpg': 5 },
      generate: failingWith(
        Object.assign(
          new Error('@smithy/node-http-handler - the request socket did not establish a connection with the server'),
          { name: 'TimeoutError' },
        ),
      ),
    });

    await service.retryFailed();

    expect(query).toHaveBeenCalledWith(PREVIEW_RETRY_REFUND_SQL, [
      'users/u/albums/2026/12/a.jpg',
      FIRST_RETRY_MINUTES,
    ]);
    expect(later).toEqual([]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('still counts a try at a photograph that cannot be decoded, and goes on to the next', async () => {
    const { service, generate, query, later } = harness({
      claims: [row('users/u/albums/2026/12/a.jpg', 5), row('users/u/albums/2026/12/b.jpg', 1)],
      stillFailed: { 'users/u/albums/2026/12/a.jpg': 5, 'users/u/albums/2026/12/b.jpg': 1 },
      generate: failingWith(new Error('Input buffer contains unsupported image format')),
    });

    await service.retryFailed();

    expect(query).not.toHaveBeenCalled();
    expect(later.map(([key]) => key)).toEqual(['users/u/albums/2026/12/a.jpg', 'users/u/albums/2026/12/b.jpg']);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('reschedules a file that failed again, later by its try count', async () => {
    const { service, later } = harness({
      claims: [row('users/u/albums/2026/12/a.jpg', 2)],
      stillFailed: { 'users/u/albums/2026/12/a.jpg': 2 },
    });

    await service.retryFailed();

    expect(later).toEqual([['users/u/albums/2026/12/a.jpg', 60, MAX_PREVIEW_ATTEMPTS]]);
  });

  it('stops at the per-minute limit, and does nothing at 0', async () => {
    const claims = () => Array.from({ length: 5 }, (_, i) => row(`users/u/albums/2026/12/${i}.jpg`));

    const two = harness({ claims: claims() });
    await two.service.retryFailed();
    expect(two.generate).toHaveBeenCalledTimes(2);

    const four = harness({ claims: claims(), perMinute: '4' });
    await four.service.retryFailed();
    expect(four.generate).toHaveBeenCalledTimes(4);

    const off = harness({ claims: claims(), perMinute: '0' });
    await off.service.retryFailed();
    expect(off.queryOne).not.toHaveBeenCalled();
  });

  it('claims nothing while an upload is being processed', async () => {
    const { service, queryOne } = harness({ claims: [row('users/u/albums/2026/12/a.jpg')], busy: true });

    await service.retryFailed();

    expect(queryOne).not.toHaveBeenCalled();
  });

  it('claims nothing without the media host', async () => {
    const { service, queryOne } = harness({ claims: [row('users/u/albums/2026/12/a.jpg')], mediaHost: false });

    await service.retryFailed();

    expect(queryOne).not.toHaveBeenCalled();
  });

  it('stops for the minute when the claim itself fails', async () => {
    const { service, queryOne, generate } = harness();
    queryOne.mockRejectedValueOnce(new Error('connection refused'));

    await expect(service.retryFailed()).resolves.toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
  });
});
