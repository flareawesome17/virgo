import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AT_ONCE, DownloadFailed, DownloadStopped, downloadParts, PartsRefused, planParts } from './download-parts.ts';

const MB = 1024 * 1024;

/**
 * A storage holding one object of `size` bytes, and a phone fetching from it.
 * `misbehave(index, nth, url)` answers in place of storage for the nth
 * request of a part; undefined leaves it to answer properly.
 */
function world(size, misbehave = () => undefined, { renew } = {}) {
  const asked = {};
  const seen = { appended: [], ranges: [], waits: [], most: 0, cancelled: 0, urls: [] };
  let running = 0;
  const device = {
    fetch(index, url, range, onBytes) {
      const nth = (asked[index] = (asked[index] ?? 0) + 1);
      seen.ranges.push(range);
      seen.urls.push(url);
      running += 1;
      seen.most = Math.max(seen.most, running);
      let cancelled = false;
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = Number(from);
      const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
      const proper = { status: 206, contentRange: `bytes ${start}-${end}/${size}`, etag: '"v1"', bytes: end - start + 1 };
      const answer = (async () => {
        // Later parts first, so order has to be put right by the appending.
        await new Promise((r) => setTimeout(r, 1 + ((7 - index) % 4) * 3));
        running -= 1;
        if (cancelled) return null;
        const odd = await misbehave(index, nth, url);
        if (odd instanceof Error) throw odd;
        const given = odd === undefined ? proper : odd && { ...proper, ...odd };
        if (given) onBytes(given.bytes, given.expected ?? given.bytes);
        return given;
      })();
      return { answer, cancel: () => ((cancelled = true), (seen.cancelled += 1)) };
    },
    append: async (index) => {
      seen.appended.push(index);
    },
    wait: async (ms) => {
      seen.waits.push(ms);
    },
    renew,
  };
  return { device, seen, asked };
}

const run = (size, w, options) => downloadParts('https://storage/a', planParts(size), w.device, options);

test('small files are fetched whole, photographs in four, films in 16 MB', () => {
  assert.equal(planParts(0), null);
  assert.equal(planParts(1 * MB), null);
  assert.equal(planParts(NaN), null);
  assert.deepEqual(planParts(12 * MB), { count: 4, length: 3 * MB });
  assert.deepEqual(planParts(160 * MB), { count: 10, length: 16 * MB });
  // Never more parts than this, however long the film.
  assert.equal(planParts(8000 * MB).count, 64);
});

test('every byte is asked for once, and the parts are put together in order', async () => {
  const size = 100 * MB + 7;
  const w = world(size);
  assert.equal(await run(size, w), size);
  assert.deepEqual(w.seen.appended, [0, 1, 2, 3, 4, 5, 6]);

  const { length } = planParts(size);
  let next = 0;
  for (const range of w.seen.ranges) {
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range);
    assert.equal(Number(from), next);
    next = to === '' ? size : Number(to) + 1;
    if (to !== '') assert.equal(Number(to) - Number(from) + 1, length);
  }
  assert.equal(next, size);
  assert.equal(w.seen.most, AT_ONCE);
});

test('they can all be handed over at once', async () => {
  const w = world(160 * MB);
  await run(160 * MB, w, { started: 10 });
  assert.equal(w.seen.most, 10);
  assert.deepEqual(w.seen.appended, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('a part that is cut off is asked for again, alone', async () => {
  const w = world(12 * MB, (index, nth) => {
    if (index === 1 && nth === 1) return new Error('network');
    if (index === 2 && nth === 1) return { bytes: 1000 };
    if (index === 3 && nth === 1) return { status: 503, contentRange: undefined };
  });
  assert.equal(await run(12 * MB, w), 12 * MB);
  assert.deepEqual(w.asked, { 0: 1, 1: 2, 2: 2, 3: 2 });
  assert.deepEqual(w.seen.appended, [0, 1, 2, 3]);
});

test('it gives up after four tries, and stops the rest', async () => {
  const slow = () => new Promise((resolve) => setTimeout(resolve, 150));
  const w = world(160 * MB, (index) => (index === 1 ? new Error('network') : slow()));
  await assert.rejects(run(160 * MB, w), DownloadFailed);
  assert.equal(w.asked[1], 4);
  // The three beside it are stopped, and the six after never started.
  assert.equal(w.seen.cancelled, 3);
  assert.equal(Object.keys(w.asked).length, 4);
  assert.deepEqual(w.seen.waits, [1000, 2000, 3000]);
});

test('a link that has run out is replaced once, for every part', async () => {
  let renewals = 0;
  const w = world(160 * MB, (_i, _n, url) => (url === 'https://storage/a' ? { status: 403, contentRange: undefined } : undefined), {
    renew: async () => {
      renewals += 1;
      return 'https://storage/fresh';
    },
  });
  assert.equal(await run(160 * MB, w), 160 * MB);
  assert.equal(renewals, 1);
});

test('a refusal is final without a way to renew, or when renewing does not help', async () => {
  const refuse = () => ({ status: 403, contentRange: undefined });
  await assert.rejects(run(12 * MB, world(12 * MB, refuse)), (e) => e instanceof DownloadFailed && e.status === 403);

  let n = 0;
  const w = world(12 * MB, refuse, { renew: async () => `https://storage/${(n += 1)}` });
  await assert.rejects(run(12 * MB, w), DownloadFailed);
  assert.equal(n, 5);

  const offline = world(12 * MB, refuse, { renew: async () => Promise.reject(new Error('offline')) });
  await assert.rejects(run(12 * MB, offline), /offline/);
});

test('a file that is gone is not asked for again', async () => {
  const w = world(12 * MB, () => ({ status: 404, contentRange: undefined }));
  await assert.rejects(run(12 * MB, w), (e) => e instanceof DownloadFailed && e.status === 404);
  assert.equal(w.asked[0], 1);
});

test('storage that ignores ranges, or holds another file, is refused', async () => {
  // Shown by the first progress, before the whole of it has come four times.
  await assert.rejects(run(12 * MB, world(12 * MB, () => ({ status: 200, expected: 12 * MB }))), PartsRefused);
  await assert.rejects(run(12 * MB, world(12 * MB, () => ({ status: 200 }))), PartsRefused);
  // Replaced between two parts.
  await assert.rejects(run(12 * MB, world(12 * MB, (i) => (i === 2 ? { etag: '"v2"' } : undefined))), PartsRefused);
  // Shorter now than the album says: the ranges past its end are refused.
  await assert.rejects(
    run(12 * MB, world(5 * MB, (i) => (i >= 2 ? { status: 416, contentRange: 'bytes */5242880' } : undefined))),
    PartsRefused,
  );
});

test('longer now than the album says, and it is all still fetched', async () => {
  const w = world(13 * MB);
  assert.equal(await run(12 * MB, w), 13 * MB);
  assert.deepEqual(w.seen.appended, [0, 1, 2, 3]);
});

test('a failure to put a part in place ends it', async () => {
  const w = world(160 * MB);
  w.device.append = async (index) => {
    if (index === 1) throw new Error('no space');
  };
  await assert.rejects(run(160 * MB, w), /no space/);
});

test('stopping it ends what is running, asks for nothing more, and says so', async () => {
  const size = 160 * MB;
  const stop = new AbortController();
  const w = world(size, (index) => {
    if (index === 1) stop.abort();
    return undefined;
  });
  await assert.rejects(run(size, w, { signal: stop.signal }), DownloadStopped);
  const asked = w.seen.ranges.length;
  assert.ok(w.seen.cancelled > 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(w.seen.ranges.length, asked);
  assert.ok(asked < planParts(size).count);

  const early = world(size);
  await assert.rejects(run(size, early, { signal: AbortSignal.abort() }), DownloadStopped);
  assert.equal(early.seen.ranges.length, 0);
});
