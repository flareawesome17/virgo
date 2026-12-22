import type { DatabaseService } from '../database/database.service';
import type { FilmPosterService } from './film-poster.service';
import type { MediaLinkService } from './media-link.service';
import {
  afterFailure,
  CLAIM_FAILED_SQL,
  CLAIM_PENDING_SQL,
  MAX_TOTAL_ATTEMPTS,
  MediaProcessingService,
} from './media-processing.service';
import type { StorageService } from './storage.service';
import type { ThumbnailsService } from './thumbnails.service';

type Done = (err: Error | null, out?: unknown) => void;

/** Probes that have started and not been answered, by the file they read. */
const probes = new Map<string, Done>();

jest.mock('node:child_process', () => ({
  execFile: jest.fn((_cmd: string, args: string[], _opts: unknown, done: Done) => {
    probes.set(args[args.length - 1].replace('https://b2/', ''), done);
  }),
}));

const settle = () => new Promise((resolve) => setImmediate(resolve));

function finish(key: string): Promise<unknown> {
  probes.get(key)?.(null, { stdout: JSON.stringify({ streams: [], format: {} }), stderr: '' });
  probes.delete(key);
  return settle();
}

function breakOff(key: string): Promise<unknown> {
  probes.get(key)?.(new Error('Connection timed out'));
  probes.delete(key);
  return settle();
}

interface Row {
  key: string;
  attempts?: number;
  type?: string;
}

function queue(pending: Row[], failed: Row[] = []) {
  const claim = (rows: Row[]) => {
    const row = rows.shift();
    return row
      ? {
          key: row.key,
          content_type: row.type ?? 'video/mp4',
          poster_key: null,
          processing_attempts: (row.attempts ?? 0) + 1,
        }
      : null;
  };
  const updates: { sql: string; params: unknown[] }[] = [];
  const claims = { failed: 0 };
  const db = {
    queryOne: jest.fn(async (sql: string) => {
      if (sql === CLAIM_PENDING_SQL) return claim(pending);
      if (sql === CLAIM_FAILED_SQL) {
        claims.failed += 1;
        return claim(failed);
      }
      return null;
    }),
    query: jest.fn(async (sql: string, params: unknown[]) => {
      updates.push({ sql, params });
      return [];
    }),
  };
  const thumbs = { busy: false };
  const service = new MediaProcessingService(
    db as unknown as DatabaseService,
    { mediaUrl: async (key: string) => `https://b2/${key}` } as unknown as StorageService,
    { isConfigured: false } as unknown as MediaLinkService,
    { attach: jest.fn() } as unknown as FilmPosterService,
    thumbs as ThumbnailsService,
  );
  return { service, db, thumbs, updates, claims };
}

beforeEach(() => probes.clear());

describe('MediaProcessingService slots', () => {
  it('gives a free slot the next file without waiting for the other slot', async () => {
    const { service } = queue([{ key: 'long' }, { key: 'short' }, { key: 'third' }]);
    const tick = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['long', 'short']);

    await finish('short');
    expect([...probes.keys()]).toEqual(['long', 'third']);

    await finish('third');
    await finish('long');
    await tick;
    expect(service.busy).toBe(false);
  });

  it('never works on more than two, however many minutes pass', async () => {
    const { service } = queue(['a', 'b', 'c', 'd'].map((key) => ({ key })));
    const ticks = [service.processPending(), service.processPending()];
    await settle();
    ticks.push(service.processPending());
    await settle();
    expect(probes.size).toBe(2);
    expect(service.busy).toBe(true);
    for (const key of ['a', 'b', 'c', 'd']) await finish(key);
    await Promise.all(ticks);
  });

  it('fills the empty slot on the next minute while a long film runs', async () => {
    const pending: Row[] = [{ key: 'long' }];
    const { service } = queue(pending);
    const first = service.processPending();
    await settle();
    pending.push({ key: 'new' });
    const second = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['long', 'new']);
    await finish('new');
    await finish('long');
    await Promise.all([first, second]);
  });

  it('opens its slots again after the database went away', async () => {
    const { service, db } = queue([{ key: 'a' }]);
    db.queryOne.mockRejectedValueOnce(new Error('gone')).mockRejectedValueOnce(new Error('gone'));
    await expect(service.processPending()).resolves.toBeUndefined();
    const tick = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['a']);
    await finish('a');
    await tick;
  });
});

describe('MediaProcessingService later tries', () => {
  it('tries a failed film again once nothing is waiting, and makes it ready', async () => {
    const { service, updates } = queue([], [{ key: 'old', attempts: 3 }]);
    const tick = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['old']);
    await finish('old');
    await tick;
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toContain("processing_status = 'ready'");
    expect(updates[0].params[0]).toBe('old');
  });

  it('takes one at a time, and leaves the other slot for uploads', async () => {
    const pending: Row[] = [];
    const { service } = queue(pending, [
      { key: 'old-1', attempts: 3 },
      { key: 'old-2', attempts: 3 },
    ]);
    const first = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['old-1']);

    pending.push({ key: 'upload' });
    const second = service.processPending();
    await settle();
    expect([...probes.keys()]).toEqual(['old-1', 'upload']);

    // The upload is still going, so the second old film waits.
    await finish('old-1');
    expect([...probes.keys()]).toEqual(['upload']);
    await finish('upload');
    expect([...probes.keys()]).toEqual(['old-2']);
    await finish('old-2');
    await Promise.all([first, second]);
  });

  it('waits while uploads are being read back for thumbnails', async () => {
    const { service, thumbs, claims } = queue([], [{ key: 'old', attempts: 3 }]);
    thumbs.busy = true;
    await service.processPending();
    expect(claims.failed).toBe(0);
  });

  it('writes down when to come back', async () => {
    const { service, updates } = queue([{ key: 'film', attempts: 2 }]);
    const tick = service.processPending();
    await settle();
    await breakOff('film');
    await tick;
    expect(updates[0].params).toEqual(['film', 'failed', 60]);
  });
});

describe('afterFailure', () => {
  it('waits minutes at first, then hours, then stops', () => {
    const film = [1, 2, 3, 4, 5, 6].map((n) => afterFailure(n, 'video/mp4'));
    expect(film).toEqual([
      { status: 'pending', delayMinutes: 5 },
      { status: 'pending', delayMinutes: 10 },
      { status: 'failed', delayMinutes: 60 },
      { status: 'failed', delayMinutes: 360 },
      { status: 'failed', delayMinutes: 1440 },
      { status: 'failed', delayMinutes: null },
    ]);
    expect(MAX_TOTAL_ATTEMPTS).toBe(6);
  });

  it('leaves the later tries of a photograph to PreviewRetryService', () => {
    expect(afterFailure(3, 'image/jpeg')).toEqual({ status: 'failed', delayMinutes: null });
    expect(afterFailure(3, null)).toEqual({ status: 'failed', delayMinutes: null });
    expect(afterFailure(3, 'audio/mpeg').delayMinutes).toBe(60);
  });
});
