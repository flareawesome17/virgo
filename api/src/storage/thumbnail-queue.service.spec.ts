import { Logger } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import {
  ASK_SQL,
  CLAIM_PHOTO_SQL,
  GIVE_UP_SQL,
  ThumbnailQueueService,
  WAIT_FOR_STORAGE_SQL,
} from './thumbnail-queue.service';
import type { GenerateOptions, ThumbnailsService } from './thumbnails.service';
import { HAND_BACK_SQL } from './upload-queue-sql';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The queue over `waiting`, with each photograph held until `finish`. */
function harness(waiting: string[]) {
  const making = new Map<string, () => void>();
  const options = new Map<string, GenerateOptions>();
  const writes: { sql: string; params: unknown[] }[] = [];
  const db = {
    queryOne: jest.fn(async (_sql: string) => {
      const key = waiting.shift();
      return key ? { key, content_type: 'image/jpeg', size_bytes: '4000000' } : null;
    }),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      writes.push({ sql, params });
      return [] as { key: string }[];
    }),
  };
  const thumbs = {
    generateOnce: jest.fn(
      (key: string, _type: string, _size: number, given: GenerateOptions) =>
        new Promise<string | null>((resolve) => {
          options.set(key, given);
          making.set(key, () => {
            making.delete(key);
            resolve(null);
          });
        }),
    ),
  };
  const queue = new ThumbnailQueueService(
    db as unknown as DatabaseService,
    thumbs as unknown as ThumbnailsService,
  );
  const finish = async (key: string) => {
    making.get(key)?.();
    await settle();
  };
  return { queue, db, thumbs, making, options, writes, finish };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ThumbnailQueueService', () => {
  it('fills its slots from one tick, then takes the next as each finishes', async () => {
    const { queue, making, finish } = harness(['a', 'b', 'c', 'd']);
    queue.tick(2);
    await settle();
    expect([...making.keys()]).toEqual(['a', 'b']);

    await finish('b');
    expect([...making.keys()]).toEqual(['a', 'c']);
    await finish('a');
    await finish('c');
    await finish('d');
    expect(queue.working).toBe(0);
  });

  it('never has more than its slots in hand, however often it is ticked', async () => {
    const { queue, making } = harness(['a', 'b', 'c', 'd']);
    for (let second = 0; second < 5; second++) {
      queue.tick(2);
      await settle();
    }
    expect(making.size).toBe(2);
  });

  it('asks the database once for an idle second', async () => {
    const { queue, db } = harness([]);
    queue.tick(3);
    queue.tick(3);
    await settle();
    expect(db.queryOne).toHaveBeenCalledTimes(1);
  });

  it('stops taking photographs when the duty passes to somebody else', async () => {
    let mine = true;
    const { queue, making, finish } = harness(['a', 'b', 'c']);
    queue.tick(1, () => mine);
    await settle();
    mine = false;
    await finish('a');
    queue.tick(1, () => mine);
    await settle();
    expect(making.size).toBe(0);
  });

  it('carries on after the database went away for a moment', async () => {
    const { queue, db, making } = harness(['a']);
    db.queryOne.mockRejectedValueOnce(new Error('gone'));
    queue.tick(1);
    await settle();
    expect(making.size).toBe(0);
    queue.tick(1);
    await settle();
    expect([...making.keys()]).toEqual(['a']);
  });

  it('puts a photograph back, and waits, when storage cannot be reached', async () => {
    const { queue, options, writes, making, finish } = harness(['a', 'b']);
    queue.tick(1);
    await settle();
    options.get('a')?.onError?.(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }));
    await finish('a');
    expect(writes).toEqual([{ sql: WAIT_FOR_STORAGE_SQL, params: ['a', 60] }]);
    // The next one would only find the same.
    queue.tick(1);
    await settle();
    expect(making.size).toBe(0);
  });

  it('leaves a photograph that cannot be decoded to the retry', async () => {
    const { queue, options, writes, making, finish } = harness(['a', 'b']);
    queue.tick(1);
    await settle();
    options.get('a')?.onError?.(new Error('Input buffer contains unsupported image format'));
    await finish('a');
    expect(writes).toEqual([]);
    expect([...making.keys()]).toEqual(['b']);
  });

  it('hands back what it was making when the process is told to stop', async () => {
    const { queue, writes, making } = harness(['a', 'b', 'c']);
    queue.tick(2);
    await settle();
    await queue.onModuleDestroy();
    expect(writes).toEqual([{ sql: HAND_BACK_SQL, params: [['a', 'b'], 25] }]);
    making.get('a')?.();
    await settle();
    expect([...making.keys()]).toEqual(['b']);
  });

  it('asks again without waiting, and without failing the confirm', async () => {
    const { queue, db } = harness([]);
    db.query.mockRejectedValueOnce(new Error('gone'));
    expect(() => queue.ask('users/u/albums/a.jpg')).not.toThrow();
    expect(db.query).toHaveBeenCalledWith(ASK_SQL, ['users/u/albums/a.jpg']);
    await settle();
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('gone'));
  });

  it('says which photographs it gave up on', async () => {
    const { queue, db } = harness([]);
    db.query.mockResolvedValueOnce([{ key: 'users/u/albums/bad.jpg' }]);
    await queue.giveUp();
    expect(db.query).toHaveBeenCalledWith(GIVE_UP_SQL);
    expect(Logger.prototype.warn).toHaveBeenCalledWith(expect.stringContaining('bad.jpg'));
  });

  it('takes photographs only, and leases what it takes', () => {
    expect(CLAIM_PHOTO_SQL).toContain("content_type like 'image/%'");
    expect(CLAIM_PHOTO_SQL).toContain('for update skip locked');
  });
});
