import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { MemoryZipStore } from '../../test/memory-zip-store';
import { DatabaseService } from '../database/database.service';
import { type NewZip, ZipStore } from './zip-store';

/**
 * The list of zips every download worker shares.
 *
 * Its rules are in SQL, so they are tried on Postgres: TEST_DATABASE_URL names
 * a server that may be written to (CI has one). The same tests run over
 * MemoryZipStore, which the tests of ZipCacheService use, so that one cannot
 * drift from the other.
 */

const [ANA, BEN, CAM] = [randomUUID(), randomUUID(), randomUUID()];

const COLUMNS = {
  queuedAt: 'queued_at',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
  leaseUntil: 'lease_until',
  polledAt: 'polled_at',
  usedAt: 'used_at',
  heldUntil: 'held_until',
} as const;

interface Over {
  store: Pick<ZipStore, keyof ZipStore>;
  /** Moves one of a zip's times into the past. */
  back(id: string, moment: keyof typeof COLUMNS, seconds: number): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;
}

function inMemory(): Promise<Over> {
  const store = new MemoryZipStore();
  return Promise.resolve({
    store,
    back: async (id, moment, seconds) => store.backdate(id, moment, seconds),
    clear: async () => store.rows.clear(),
    close: async () => undefined,
  });
}

/** In a schema of its own, made by the migration itself. */
async function onPostgres(url: string): Promise<Over> {
  const schema = `zip_store_${randomUUID().slice(0, 8)}`;
  const connect = (address: string) =>
    new DatabaseService({
      getOrThrow: () => address,
      get: (_key: string, fallback?: string) => fallback,
    } as unknown as ConfigService);
  const admin = connect(url);
  await admin.query(`create schema ${schema}`);
  const own = new URL(url);
  own.searchParams.set('options', `-c search_path=${schema}`);
  const db = connect(own.toString());
  await db.query('create table users (id uuid primary key)');
  const sql = await readFile(join(__dirname, '../../migrations/144_download_workers.sql'), 'utf8');
  await db.transaction((client) => client.query(sql));
  await db.query('insert into users select unnest($1::uuid[])', [[ANA, BEN, CAM]]);
  return {
    store: new ZipStore(db),
    back: async (id, moment, seconds) => {
      const column = COLUMNS[moment];
      await db.query(
        `update download_zips set ${column} = ${column} - $2 * interval '1 second' where id = $1`,
        [id, seconds],
      );
    },
    clear: async () => {
      await db.query('truncate download_zips');
    },
    close: async () => {
      await db.onModuleDestroy();
      await admin.query(`drop schema ${schema} cascade`);
      await admin.onModuleDestroy();
    },
  };
}

const zip = (id: string, owner: string, files = 1, totalBytes: number | null = null): NewZip => ({
  id,
  owner,
  zipName: `${id}.zip`,
  files: Array.from({ length: files }, (_, i) => ({ key: `${id}/${i}`, name: `${i}.jpg`, size: 5 })),
  totalBytes,
});

const url = process.env.TEST_DATABASE_URL;
const stores: [string, () => Promise<Over>][] = [['in memory', inMemory]];
if (url) stores.push(['on Postgres', () => onPostgres(url)]);

describe.each(stores)('the list of zips, %s', (_label, over) => {
  let on: Over;
  let store: Over['store'];

  beforeAll(async () => {
    on = await over();
    store = on.store;
  });
  afterAll(() => on.close());
  beforeEach(() => on.clear());

  /** Queued, built by `builder` and on disk, last used `idle` seconds ago. */
  async function ready(id: string, owner: string, bytes: number, idle = 0) {
    await store.queue(zip(id, owner), false);
    await claim('b0');
    expect(await store.finish(id, 'b0', async () => bytes)).toBe(true);
    if (idle > 0) {
      await on.back(id, 'usedAt', idle);
      await on.back(id, 'heldUntil', idle);
    }
  }

  /** With nothing in hand, and room for anything, unless said otherwise. */
  const claim = (builder: string, inHand: string[] = [], maxBytes = 1e15) =>
    store.claim(builder, inHand, maxBytes);
  const state = async (id: string) => (await store.ask(id))?.state;

  it('takes a zip from waiting to ready', async () => {
    expect(await store.ask('z')).toBeNull();
    expect(await store.queue(zip('z', ANA, 3, 15), false)).toEqual({
      id: 'z',
      owner: ANA,
      state: 'queued',
      done: 0,
      total: 3,
      bytes: 0,
      totalBytes: 15,
      buildingSeconds: null,
    });

    const claimed = await claim('b1');
    expect(claimed).toEqual({
      id: 'z',
      owner: ANA,
      zipName: 'z.zip',
      files: [...zip('z', ANA, 3).files],
    });
    expect(await claim('b2')).toBeNull();

    const news = await store.report('z', 'b1', 1, 9_000_000_000);
    expect(news?.usedBytes).toBe(9_000_000_000);
    expect(news?.idleSeconds).toBeLessThan(5);
    const building = await store.ask('z');
    expect(building).toMatchObject({ state: 'building', done: 1, bytes: 9_000_000_000 });
    expect(building?.buildingSeconds).toEqual(expect.any(Number));

    expect(await store.finish('z', 'b1', async () => 9_500_000_000)).toBe(true);
    expect(await store.ask('z')).toMatchObject({
      state: 'ready',
      done: 3,
      bytes: 9_500_000_000,
      buildingSeconds: null,
    });
  });

  it('lets one of two who ask at once put it in line', async () => {
    const answers = await Promise.all([
      store.queue(zip('z', ANA), false),
      store.queue(zip('z', ANA), false),
    ]);
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await store.waiting(ANA)).toEqual({ all: 1, owners: 1 });
  });

  it('gives each zip to one builder, however many ask at once', async () => {
    for (let i = 0; i < 6; i++) await store.queue(zip(`z${i}`, ANA), false);
    const claimed = await Promise.all(
      Array.from({ length: 8 }, (_, i) => claim(`b${i}`)),
    );
    const ids = claimed.filter((z) => z !== null).map((z) => z.id);
    expect(ids.sort()).toEqual(['z0', 'z1', 'z2', 'z3', 'z4', 'z5']);
  });

  it('gives builders asking at once to different owners', async () => {
    await store.queue(zip('a1', ANA, 1), false);
    await store.queue(zip('a2', ANA, 1), false);
    await store.queue(zip('b1', BEN, 50), false);
    const claimed = await Promise.all([claim('b1'), claim('b2')]);
    expect(claimed.map((z) => z?.owner).sort()).toEqual([ANA, BEN].sort());
  });

  it('spreads owners, then goes smallest first, then in order', async () => {
    await store.queue(zip('first', ANA, 1), false);
    expect((await claim('b1'))?.id).toBe('first');
    await store.queue(zip('big', ANA, 5), false);
    await store.queue(zip('small', ANA, 2), false);
    await store.queue(zip('small-later', ANA, 2), false);
    await store.queue(zip('other', BEN, 8), false);
    const order = [];
    for (let i = 0; i < 4; i++) order.push((await claim('b2'))?.id);
    expect(order).toEqual(['other', 'small', 'small-later', 'big']);
  });

  it('puts one that has waited long ahead of smaller, newer ones', async () => {
    await store.queue(zip('old', ANA, 900), false);
    await on.back('old', 'queuedAt', 601);
    await store.queue(zip('new', BEN, 1), false);
    expect((await claim('b1'))?.id).toBe('old');
  });

  it('gives a zip whose builder died to another, and nothing the first one does counts', async () => {
    await store.queue(zip('z', ANA), false);
    await claim('b1');
    await on.back('z', 'leaseUntil', 61);
    expect((await claim('b2'))?.id).toBe('z');

    const publish = jest.fn(async () => 5);
    expect(await store.report('z', 'b1', 1, 1)).toBeNull();
    expect(await store.finish('z', 'b1', publish)).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    await store.fail('z', 'b1', 'late');
    await store.forget('z', 'b1');
    await store.handBack('z', 'b1');
    expect(await state('z')).toBe('building');
    expect(await store.report('z', 'b2', 0, 0)).not.toBeNull();
  });

  it('never gives a builder what it has in hand, however late it is', async () => {
    await store.queue(zip('z', ANA), false);
    await claim('b1');
    await on.back('z', 'leaseUntil', 61);
    expect(await claim('b1', ['z'])).toBeNull();
    // It is not lost to anybody else meanwhile: reporting in makes it b1's again.
    expect(await store.report('z', 'b1', 1, 1)).not.toBeNull();
    expect(await claim('b2')).toBeNull();
  });

  it('starts nothing that does not fit beside what is being built', async () => {
    await store.queue(zip('first', ANA, 1, 17), false);
    expect((await claim('b1', [], 30))?.id).toBe('first');
    await store.queue(zip('big', BEN, 1, 17), false);
    await store.queue(zip('small', CAM, 2, 5), false);
    expect((await claim('b2', [], 30))?.id).toBe('small');
    expect(await claim('b2', [], 30)).toBeNull();

    // Waiting long, it keeps newer ones from being started before it.
    await on.back('big', 'queuedAt', 601);
    await store.queue(zip('later', CAM, 1, 1), false);
    expect(await claim('b2', [], 30)).toBeNull();
    await store.finish('first', 'b1', async () => 17);
    expect((await claim('b2', [], 30))?.id).toBe('big');
  });

  it('builds one too big for the limit alone, to find out', async () => {
    await store.queue(zip('huge', ANA, 1, 99), false);
    expect((await claim('b1', [], 30))?.id).toBe('huge');
  });

  it('has only the later of two that do not fit together give way', async () => {
    await store.queue(zip('first', ANA), false);
    await claim('b1');
    await on.back('first', 'startedAt', 9);
    await store.queue(zip('second', BEN), false);
    await claim('b2');
    await store.report('first', 'b1', 0, 17);
    expect((await store.report('second', 'b2', 0, 17))?.usedBytes).toBe(34);
    expect((await store.report('first', 'b1', 0, 18))?.usedBytes).toBe(18);
    const keep = async () => undefined;
    expect(await store.makeRoom({ id: 'first', owner: ANA }, 30, keep)).toBe(true);
    expect(await store.makeRoom({ id: 'second', owner: BEN }, 30, keep)).toBe(false);
  });

  it('gives up on a zip that takes its builder down every time', async () => {
    await store.queue(zip('z', ANA), false);
    for (let i = 0; i < 3; i++) {
      expect((await claim(`b${i}`))?.id).toBe('z');
      await on.back('z', 'leaseUntil', 61);
    }
    expect(await claim('b4')).toBeNull();
    await store.dropStale(1800);
    expect(await state('z')).toBe('failed');
  });

  it('puts a zip back where it was when its builder stops', async () => {
    await store.queue(zip('z', ANA, 4), false);
    await on.back('z', 'queuedAt', 700);
    await store.queue(zip('small', BEN, 1), false);
    for (let i = 0; i < 5; i++) {
      // More stops than a zip may have deaths: a release is not its fault.
      expect((await claim('b1'))?.id).toBe('z');
      await store.report('z', 'b1', 2, 10);
      await store.handBack('z', 'b1');
      expect(await store.ask('z')).toMatchObject({ state: 'queued', done: 0, bytes: 0 });
    }
  });

  it('answers a failure for a minute, and then lets it be tried again', async () => {
    await store.queue(zip('z', ANA), false);
    await claim('b1');
    await store.fail('z', 'b1', 'storage');
    expect(await state('z')).toBe('failed');
    await on.back('z', 'finishedAt', 61);
    expect(await store.ask('z')).toBeNull();
    expect(await store.queue(zip('z', ANA), false)).toMatchObject({ state: 'queued', done: 0 });
    expect((await claim('b1'))?.files).toHaveLength(1);
  });

  it('builds a ready zip again only when its file is gone', async () => {
    await ready('z', ANA, 100);
    expect(await store.queue(zip('z', ANA), false)).toBeNull();
    expect(await store.queue(zip('z', ANA), true)).toMatchObject({ state: 'queued', bytes: 0 });
  });

  it('forgets a build nobody is waiting for', async () => {
    await store.queue(zip('z', ANA), false);
    await claim('b1');
    await on.back('z', 'polledAt', 1801);
    expect((await store.report('z', 'b1', 0, 0))?.idleSeconds).toBeGreaterThan(1800);
    await store.forget('z', 'b1');
    expect(await store.ask('z')).toBeNull();
  });

  it('drops a zip waiting with nobody there, and nothing else', async () => {
    for (const id of ['asked', 'left', 'building']) await store.queue(zip(id, ANA), false);
    await on.back('building', 'queuedAt', 9);
    expect((await claim('b1'))?.id).toBe('building');
    await on.back('asked', 'polledAt', 600);
    await on.back('left', 'polledAt', 1801);
    await on.back('building', 'polledAt', 1801);
    expect(await store.dropStale(1800)).toBe(1);
    expect(await store.ask('left')).toBeNull();
    expect(await state('asked')).toBe('queued');
    expect(await state('building')).toBe('building');
  });

  it('says what waits and what runs, oldest first', async () => {
    await store.queue(zip('a', ANA), false);
    await claim('b1');
    await store.queue(zip('b', BEN), false);
    await claim('b2');
    await on.back('b', 'startedAt', 30);
    await store.queue(zip('c', CAM, 2), false);
    expect(await store.line()).toMatchObject({
      waiting: [{ id: 'c', owner: CAM, files: 2, queuedAt: expect.any(Date) }],
      running: [BEN, ANA],
    });
  });

  describe('making room', () => {
    const removed: string[] = [];
    const remove = async (id: string) => void removed.push(id);
    beforeEach(() => (removed.length = 0));

    it('takes the owner’s own least used first, and stops when it fits', async () => {
      await ready('mine-new', ANA, 100, 200);
      await ready('mine-old', ANA, 100, 400);
      await ready('theirs', BEN, 100, 5000);
      expect(await store.makeRoom({ id: 'x', owner: ANA }, 250, remove)).toBe(true);
      expect(removed).toEqual(['mine-old']);
      expect(await store.ask('mine-old')).toBeNull();
    });

    it('takes another owner’s only once nobody has used it for a while', async () => {
      await ready('fresh', BEN, 100, 1700);
      await ready('forgotten', CAM, 100, 1900);
      expect(await store.makeRoom({ id: 'x', owner: ANA }, 50, remove)).toBe(false);
      expect(removed).toEqual(['forgotten']);
    });

    it('never takes one being sent, or the one it makes room for', async () => {
      await ready('sending', ANA, 100, 9000);
      await store.hold('sending');
      await ready('itself', ANA, 100, 9000);
      expect(await store.makeRoom({ id: 'itself', owner: ANA }, 50, remove)).toBe(false);
      expect(removed).toEqual([]);
    });

    it('counts what is being written too', async () => {
      await ready('old', ANA, 100, 9000);
      await store.queue(zip('new', ANA), false);
      await claim('b1');
      await store.report('new', 'b1', 0, 100);
      expect(await store.makeRoom({ id: 'new', owner: ANA }, 150, remove)).toBe(true);
      expect(removed).toEqual(['old']);
    });
  });

  it('removes zips past their lifetime, but not one being sent', async () => {
    await ready('idle', ANA, 1, 7200);
    await ready('lately', ANA, 1, 1800);
    await ready('sending', ANA, 1, 7200);
    await store.hold('sending');
    const removed: string[] = [];
    await store.dropExpired(3600, async (id) => void removed.push(id));
    expect(removed).toEqual(['idle']);
    expect(await store.ask('idle')).toBeNull();
  });

  it('squares the list with the files, leaving what is just being put in place', async () => {
    await ready('both', ANA, 1);
    await ready('no-file', ANA, 1);
    await on.back('no-file', 'finishedAt', 700);
    await ready('no-file-yet', ANA, 1);
    const spare = await store.reconcile([
      { id: 'both', old: true },
      { id: 'no-row', old: true },
      { id: 'no-row-yet', old: false },
    ]);
    expect(spare).toEqual(['no-row']);
    expect(await store.ask('no-file')).toBeNull();
    expect(await state('no-file-yet')).toBe('ready');
    expect(await state('both')).toBe('ready');
  });
});
