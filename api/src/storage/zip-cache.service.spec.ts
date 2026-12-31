import { mkdtemp, readdir, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

// archiver is ESM-only; what is under test here is the cache around it.
jest.mock('archiver', () => {
  const { PassThrough } = require('node:stream');
  class ZipArchive extends PassThrough {
    private pending: Promise<void>[] = [];
    append(s: NodeJS.ReadableStream) {
      this.pending.push(
        new Promise<void>((resolve) => {
          s.on('data', (c) => this.write(c));
          s.on('end', () => {
            // zipInto paces itself on this, as on the real archiver.
            this.emit('entry', {});
            resolve();
          });
        }),
      );
    }
    async finalize() {
      await Promise.all(this.pending);
      this.end();
    }
    abort() {
      this.destroy();
    }
  }
  return { ZipArchive };
});

import { MemoryZipStore } from '../../test/memory-zip-store';
import type { DownloadCacheService } from './download-cache.service';
import type { DownloadDutyService } from './download-duty.service';
import { etaSeconds, ZipCacheService, ZipQueueFullError } from './zip-cache.service';
import type { ZipFile, ZipState, ZipStore } from './zip-store';

type Open = (key: string) => Promise<Readable>;

const files = [
  { key: 'a', name: 'a.jpg' },
  { key: 'b', name: 'b.jpg' },
];
const many = (p: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ key: `${p}${i}`, name: `${p}${i}` }));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The zips one process builds and hands out. The list it shares with the
 * others is MemoryZipStore here; zip-store.spec.ts tries the real one.
 */
describe('ZipCacheService', () => {
  let dir: string;
  let zips: string;
  let store: MemoryZipStore;
  let running: ZipCacheService[];

  beforeEach(async () => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    dir = await mkdtemp(join(tmpdir(), 'zipcache-'));
    zips = join(dir, '_zips');
    store = new MemoryZipStore();
    running = [];
  });
  afterEach(async () => {
    await Promise.all(running.map((svc) => svc.close()));
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  /** One process: a worker, or the API when `duty.mine` is false. */
  function make(
    open: Open,
    over: Record<string, string> = {},
    duty = { id: 'b1', mine: true },
    openFrom = async (_key: string, _from: number) => Readable.from([]),
  ) {
    const cfg: Record<string, string> = {
      DOWNLOAD_CACHE_DIR: dir,
      DOWNLOAD_ZIP_MIN_FREE_GB: '0',
      DOWNLOAD_ZIP_RETRY_DELAY_MS: '0',
      ...over,
    };
    const svc = new ZipCacheService(
      { get: (k: string, d?: string) => cfg[k] ?? d } as unknown as ConfigService,
      store as unknown as ZipStore,
      {
        open: async (key: string) => ({ stream: await open(key), hit: false }),
        openFrom,
      } as unknown as DownloadCacheService,
      duty as unknown as DownloadDutyService,
    );
    running.push(svc);
    return svc;
  }

  const contents: Open = async (k) => Readable.from([Buffer.from(k.repeat(1000))]);
  const stateOf = (id: string) => store.rows.get(id)?.state;

  async function until(entry: { id: string }, state: ZipState | undefined) {
    for (let i = 0; i < 300 && stateOf(entry.id) !== state; i++) await wait(10);
    expect(stateOf(entry.id)).toBe(state);
  }

  /** Storage that answers once the test lets each zip go, by its keys' first letter. */
  function gated() {
    const release: Record<string, () => void> = {};
    const gates: Record<string, Promise<void>> = {};
    const gate = (p: string) => (gates[p] ??= new Promise((r) => (release[p] = r)));
    const started: string[] = [];
    const open: Open = async (k) => {
      started.push(k);
      await gate(k[0]);
      return Readable.from([Buffer.from(k)]);
    };
    const letGo = (...ps: string[]) => ps.forEach((p) => (void gate(p), release[p]()));
    return { open, started, letGo };
  }

  it('builds a zip on disk with a known size and reuses it for the same files', async () => {
    const open = jest.fn(contents);
    const svc = make(open);
    const e1 = await svc.request('o1', 'x.zip', files);
    expect(e1.state).toBe('queued');
    await until(e1, 'ready');

    const e2 = await svc.request('o1', 'x.zip', files);
    expect(e2).toMatchObject({ id: e1.id, state: 'ready', done: 2, total: 2 });
    expect(e2.bytes).toBeGreaterThan(0);
    expect((await stat(e2.path)).size).toBe(e2.bytes);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('builds a zip again when its file has gone', async () => {
    const svc = make(contents);
    const e = await svc.request('o1', 'x.zip', files);
    await until(e, 'ready');
    await unlink(e.path);

    expect((await svc.request('o1', 'x.zip', files)).state).not.toBe('ready');
    await until(e, 'ready');
    expect((await stat(e.path)).size).toBeGreaterThan(0);
  });

  it('does not cache a zip that had an unreadable entry', async () => {
    const svc = make(async (k) => {
      if (k === 'b') throw new Error('gone');
      return Readable.from([Buffer.from('data')]);
    });
    await until(await svc.request('o1', 'x.zip', files), 'failed');
    expect(await readdir(zips)).toEqual([]);
  });

  it('carries on a read that broke from the byte it reached', async () => {
    const openFrom = jest.fn(async (_key: string, _from: number) => Readable.from([Buffer.from('rest')]));
    const breaks: Open = async () => {
      const s = new PassThrough();
      s.write('start');
      setImmediate(() => s.destroy(new Error('connection reset')));
      return s;
    };
    const svc = make(breaks, {}, undefined, openFrom);
    const e = await svc.request('o1', 'x.zip', [files[0]]);
    await until(e, 'ready');
    expect(openFrom).toHaveBeenCalledWith('a', 5);
    expect(await readFile(e.path, 'utf8')).toBe('startrest');
  });

  describe('with other processes', () => {
    it('leaves building to the workers, and sends what they built', async () => {
      const api = make(contents, {}, { id: 'api', mine: false });
      const worker = make(contents);
      const e = await api.request('o1', 'x.zip', files);
      await wait(30);
      expect(stateOf(e.id)).toBe('queued');

      await worker.fill();
      await until(e, 'ready');
      const sent = await api.request('o1', 'x.zip', files);
      expect((await stat(sent.path)).size).toBe(sent.bytes);
    });

    it('shares the line between workers, one zip each', async () => {
      const { open, started, letGo } = gated();
      const one = { DOWNLOAD_ZIP_BUILDS_MAX: '1' };
      const a = make(open, one, { id: 'a', mine: true });
      const b = make(open, one, { id: 'b', mine: true });
      const first = await a.request('o1', 'f.zip', many('f', 1));
      const second = await a.request('o2', 's.zip', many('s', 1));
      await b.fill();
      await until(first, 'building');
      await until(second, 'building');
      for (let i = 0; i < 100 && started.length < 2; i++) await wait(10);
      expect(started.sort()).toEqual(['f0', 's0']);
      letGo('f', 's');
      await until(first, 'ready');
      await until(second, 'ready');
    });

    it('hands its zips back at once when it stops, for another to build', async () => {
      const { open, letGo } = gated();
      const stopping = make(open, {}, { id: 'a', mine: true });
      const e = await stopping.request('o1', 'x.zip', many('x', 2));
      await until(e, 'building');
      await wait(30);
      const closed = stopping.close();
      letGo('x');
      await closed;
      expect(stateOf(e.id)).toBe('queued');
      expect(await readdir(zips)).toEqual([]);

      await make(contents, {}, { id: 'b', mine: true }).fill();
      await until(e, 'ready');
    });

    it('leaves a zip alone that another builder was given meanwhile', async () => {
      const { open, letGo } = gated();
      const slow = make(open, {}, { id: 'slow', mine: true });
      const e = await slow.request('o1', 'x.zip', many('x', 1));
      await until(e, 'building');
      store.backdate(e.id, 'leaseUntil', 61);
      await make(contents, {}, { id: 'other', mine: true }).fill();
      await until(e, 'ready');
      const { mtimeMs, size } = await stat(e.path);

      letGo('x');
      await slow.close();
      expect(stateOf(e.id)).toBe('ready');
      expect(await stat(e.path)).toMatchObject({ mtimeMs, size });
      expect(await readdir(zips)).toEqual([`${e.id}.zip`]);
    });
  });

  it('removes idle zips after their lifetime but keeps one being downloaded', async () => {
    const svc = make(contents);
    const busy = await svc.request('o1', 'busy.zip', files);
    const idle = await svc.request('o1', 'idle.zip', [{ key: 'c', name: 'c' }]);
    for (const e of [busy, idle]) {
      await until(e, 'ready');
      store.backdate(e.id, 'usedAt', 7 * 3600);
      store.backdate(e.id, 'heldUntil', 7 * 3600);
    }
    svc.hold(busy)();
    await svc.sweep();
    expect(await readdir(zips)).toEqual([`${busy.id}.zip`]);
  });

  it('sweeps away files that belong to nobody, once they are old', async () => {
    const svc = make(contents);
    await until(await svc.request('o1', 'x.zip', files), 'ready');
    const old = new Date(Date.now() - 2 * 3_600_000);
    for (const name of ['dead.zip', 'dead.zip.b9.part', 'new.zip', 'new.zip.b9.part']) {
      await writeFile(join(zips, name), 'x');
      if (name.startsWith('dead')) await utimes(join(zips, name), old, old);
    }
    await svc.sweep();
    const left = await readdir(zips);
    expect(left).toHaveLength(3);
    expect(left).toEqual(expect.arrayContaining(['new.zip', 'new.zip.b9.part']));
  });

  it('queues beyond the limit, runs small zips first and spreads owners', async () => {
    const { open, started, letGo } = gated();
    const svc = make(open, { DOWNLOAD_ZIP_BUILDS_MIN: '2', DOWNLOAD_ZIP_BUILDS_MAX: '2' });
    const first = await svc.request('o1', 'first.zip', many('f', 1));
    const second = await svc.request('o1', 'second.zip', many('h', 1));
    await until(first, 'building');
    await until(second, 'building');
    const bigSame = await svc.request('o1', 'big.zip', many('g', 5));
    const smallSame = await svc.request('o1', 'small.zip', many('s', 2));
    const other = await svc.request('o2', 'other.zip', many('x', 8));
    const place = async (e: typeof first) => (await svc.progress(e)).position;
    expect([await place(other), await place(smallSame), await place(bigSame)]).toEqual([1, 2, 3]);
    // o1 still has a worker, so the other owner's zip goes first, biggest as it is.
    letGo('f');
    await until(other, 'building');
    expect(stateOf(smallSame.id)).toBe('queued');
    expect(stateOf(bigSame.id)).toBe('queued');
    // Now the other owner holds a worker: o1's smallest goes next, ahead of its big one.
    letGo('h');
    await until(smallSame, 'building');
    expect(stateOf(bigSame.id)).toBe('queued');
    letGo('x', 's', 'g');
    for (const e of [other, bigSame, smallSame]) await until(e, 'ready');
    expect(started.indexOf('x0')).toBeLessThan(started.indexOf('s0'));
    expect(started.indexOf('s0')).toBeLessThan(started.indexOf('g0'));
  });

  it('keeps a queued zip through a phone in the background, then drops it', async () => {
    const { open, letGo } = gated();
    const svc = make(open, { DOWNLOAD_ZIP_BUILDS_MAX: '1' });
    const building = await svc.request('o1', 'a.zip', files);
    await until(building, 'building');
    const waiting = await svc.request('o2', 'b.zip', [{ key: 'c', name: 'c' }]);
    // Ten minutes in Messenger: still in line.
    store.backdate(waiting.id, 'polledAt', 600);
    await svc.dropStale();
    expect((await svc.progress(waiting)).position).toBe(1);
    store.backdate(waiting.id, 'polledAt', 1300);
    await svc.dropStale();
    expect(stateOf(waiting.id)).toBeUndefined();
    expect((await svc.progress(waiting)).position).toBe(0);
    letGo('a', 'b');
    await until(building, 'ready');
  });

  it('stops a build nobody has asked about for half an hour, and forgets it', async () => {
    const svc = make(async () => new PassThrough());
    const e = await svc.request('o1', 'x.zip', files);
    await until(e, 'building');
    await wait(30);
    store.backdate(e.id, 'polledAt', 1700);
    await svc.reportBuilds();
    expect(stateOf(e.id)).toBe('building');
    store.backdate(e.id, 'polledAt', 200);
    await svc.reportBuilds();
    await until(e, undefined);
    expect(await readdir(zips)).toEqual([]);
  });

  it('counts progress in bytes when the sizes are known, and files only once written', async () => {
    const sources: PassThrough[] = [];
    const svc = make(async () => {
      const s = new PassThrough();
      s.write(Buffer.alloc(2 * 1024 ** 2));
      sources.push(s);
      return s;
    });
    const sized: ZipFile[] = files.map((f) => ({ ...f, size: 2 * 1024 ** 2 }));
    const ask = async () => svc.progress(await svc.request('o1', 'sized.zip', sized));
    expect((await ask()).totalBytes).toBe(4 * 1024 ** 2);
    let p = await ask();
    for (let i = 0; i < 100 && p.bytes < 2 * 1024 ** 2; i++) {
      await wait(10);
      await svc.reportBuilds();
      p = await ask();
    }
    expect(p.bytes).toBeGreaterThanOrEqual(2 * 1024 ** 2);
    // Both files are open, but neither has finished: none is done.
    expect(p).toMatchObject({ done: 0, total: 2, totalBytes: 4 * 1024 ** 2 });
    sources.forEach((s) => s.end());
    const e = await svc.request('o1', 'sized.zip', sized);
    await until(e, 'ready');
  });

  it('leaves the total in bytes unknown when any size is missing', async () => {
    const svc = make(contents);
    const e = await svc.request('o1', 'partly.zip', [
      { key: 'a', name: 'a', size: 10 },
      { key: 'b', name: 'b' },
    ]);
    expect(e.totalBytes).toBeNull();
    expect((await svc.progress(e)).totalBytes).toBeUndefined();
    await until(e, 'ready');
  });

  it('stops a stalled build without taking the process down', async () => {
    // Storage that answers and then sends nothing more.
    const svc = make(async () => {
      const s = new PassThrough();
      s.write('x');
      return s;
    });
    const e = await svc.request('o1', 'stuck.zip', files);
    await until(e, 'building');
    await wait(30);
    const realNow = Date.now;
    try {
      // The first pass notes the bytes so far; one more than three minutes
      // later finds nothing has moved.
      Date.now = () => realNow() + 60_000;
      await svc.reportBuilds();
      expect(stateOf(e.id)).toBe('building');
      Date.now = () => realNow() + 5 * 60_000;
      await svc.reportBuilds();
    } finally {
      Date.now = realNow;
    }
    // Once, stopping it was an unhandled 'error' event: an uncaught exception
    // that ended the API, every download with it.
    await until(e, 'failed');
    expect(svc.concurrency).toBe(1);
  });

  it('cuts concurrency after a storage failure', async () => {
    const svc = make(
      async () => {
        throw new Error('timeout');
      },
      { DOWNLOAD_ZIP_BUILDS_MIN: '1', DOWNLOAD_ZIP_BUILDS_MAX: '3' },
    );
    expect(svc.concurrency).toBe(2);
    await until(await svc.request('o1', 'x.zip', files), 'failed');
    await wait(20);
    expect(svc.concurrency).toBe(1);
  });

  it('does not start a zip twice when it could not report in for a while', async () => {
    const { open, started, letGo } = gated();
    const svc = make(open);
    const e = await svc.request('o1', 'x.zip', many('x', 1));
    await until(e, 'building');
    await wait(20);
    store.backdate(e.id, 'leaseUntil', 120);
    await svc.fill();
    await wait(20);
    expect(started).toEqual(['x0']);
    letGo('x');
    await until(e, 'ready');
  });

  it('goes on building while the list cannot be reached', async () => {
    const { open, letGo } = gated();
    const svc = make(open);
    const e = await svc.request('o1', 'x.zip', many('x', 1));
    await until(e, 'building');
    jest.spyOn(store, 'report').mockRejectedValueOnce(new Error('database restarting'));
    await svc.reportBuilds();
    letGo('x');
    await until(e, 'ready');
  });

  // Every selection and part link is its own zip: one link must not be able
  // to queue builds without end.
  it('refuses an owner an eleventh waiting zip, and lets another owner in', async () => {
    const { open, letGo } = gated();
    const svc = make(open, { DOWNLOAD_ZIP_BUILDS_MAX: '1' });
    const one = (i: number) => [{ key: `k${i}`, name: `k${i}` }];
    const building = await svc.request('o1', 'r.zip', one(0));
    await until(building, 'building');
    const waiting = [];
    for (let i = 1; i <= 10; i++) waiting.push(await svc.request('o1', `${i}.zip`, one(i)));
    await expect(svc.request('o1', '11.zip', one(11))).rejects.toThrow(ZipQueueFullError);
    // Asking again for one already waiting is not a new zip.
    await expect(svc.request('o1', '3.zip', one(3))).resolves.toMatchObject({ state: 'queued' });
    const theirs = await svc.request('o2', 'x.zip', one(99));
    letGo('k');
    for (const e of [building, ...waiting, theirs]) await until(e, 'ready');
  });

  it('makes room from the same owner first, never another owner’s fresh zip', async () => {
    // Room for two of these zips, not three.
    const svc = make(contents, { DOWNLOAD_ZIP_MAX_GB: String(2600 / 1024 ** 3) });
    const built = async (owner: string, name: string) => {
      const e = await svc.request(owner, `${name}.zip`, [{ key: name, name }]);
      await until(e, 'ready');
      store.backdate(e.id, 'heldUntil', 300);
      return e;
    };
    const others = await built('o2', 'q');
    await built('o1', 'a');
    const newer = await built('o1', 'b');
    await wait(30);
    expect((await readdir(zips)).sort()).toEqual([`${others.id}.zip`, `${newer.id}.zip`].sort());
  });

  it('fails a zip there is no room for', async () => {
    const svc = make(
      async () => {
        const s = new PassThrough();
        s.write(Buffer.alloc(200_000));
        return s;
      },
      { DOWNLOAD_ZIP_MAX_GB: String(50_000 / 1024 ** 3) },
    );
    const e = await svc.request('o1', 'x.zip', files);
    // As the timer does: the first report may come before the bytes do.
    const reports = setInterval(() => void svc.reportBuilds(), 20);
    await until(e, 'failed').finally(() => clearInterval(reports));
    expect(await readdir(zips)).toEqual([]);
  });
});

describe('etaSeconds', () => {
  const zip = {
    state: 'building' as const,
    buildingSeconds: 60,
    bytes: 100 * 1024 ** 2,
    totalBytes: 400 * 1024 ** 2,
    done: 1,
    total: 10,
  };

  it('goes by bytes when the sizes are known', () => {
    expect(etaSeconds(zip)).toBe(180);
    // One film can be most of an album: nothing to go by yet.
    expect(etaSeconds({ ...zip, buildingSeconds: 3 })).toBeUndefined();
    expect(etaSeconds({ ...zip, bytes: 1000 })).toBeUndefined();
  });

  it('goes by files when they are not, once two are done', () => {
    expect(etaSeconds({ ...zip, totalBytes: null })).toBeUndefined();
    expect(etaSeconds({ ...zip, totalBytes: null, done: 2 })).toBe(240);
  });

  it('says nothing about one that is waiting', () => {
    expect(etaSeconds({ ...zip, state: 'queued', buildingSeconds: null })).toBeUndefined();
  });
});
