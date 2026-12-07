// Run: node --experimental-strip-types --test src/lib/fetch-with-progress.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DownloadInterrupted, HttpError, fetchWithProgress } from './fetch-with-progress.ts';

const MB = 1024 * 1024;

/** A body that sends `chunks`, then ends, or fails if `fail` is set. */
function body(chunks, fail) {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at < chunks.length) controller.enqueue(chunks[at++]);
      else if (fail) controller.error(fail);
      else controller.close();
    },
  });
}

/** A fetch that answers with `response`, and remembers what it was asked. */
function answering(response) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return response;
  };
  return { fetchImpl, calls };
}

describe('fetchWithProgress', () => {
  it('returns the whole file and counts it in', async () => {
    const chunks = [new Uint8Array(MB), new Uint8Array(MB), new Uint8Array(MB)];
    const { fetchImpl, calls } = answering(
      new Response(body(chunks), { headers: { 'content-length': String(3 * MB), 'content-type': 'image/jpeg' } }),
    );
    const seen = [];
    const blob = await fetchWithProgress('https://b2.example/x.jpg', 0, (p) => seen.push(p), fetchImpl);
    assert.equal(blob.size, 3 * MB);
    assert.equal(blob.type, 'image/jpeg');
    assert.deepEqual(seen, [33, 66, 99]);
    assert.equal(calls[0].init.credentials, 'omit');
  });

  it('counts against the stored size when the storage gives no length', async () => {
    const { fetchImpl } = answering(new Response(body([new Uint8Array(50), new Uint8Array(50)])));
    const seen = [];
    const blob = await fetchWithProgress('https://b2.example/x', 100, (p) => seen.push(p), fetchImpl);
    assert.equal(blob.size, 100);
    assert.deepEqual(seen, [50, 99]);
  });

  it('throws HttpError for a refusal', async () => {
    const { fetchImpl } = answering(new Response('expired', { status: 403 }));
    await assert.rejects(fetchWithProgress('https://b2.example/x', 10, () => {}, fetchImpl), (e) => e instanceof HttpError && e.status === 403);
  });

  // Was: the stream's own error, which Save took for "the page may not read
  // this", so it downloaded the file again in a hidden frame and said Saved.
  it('throws DownloadInterrupted when the body breaks off', async () => {
    const { fetchImpl } = answering(
      new Response(body([new Uint8Array(MB)], new TypeError('network error')), { headers: { 'content-length': String(4 * MB) } }),
    );
    await assert.rejects(
      fetchWithProgress('https://b2.example/x', 4 * MB, () => {}, fetchImpl),
      (e) => e instanceof DownloadInterrupted && e.received === MB && e.expected === 4 * MB && e.cause instanceof TypeError,
    );
  });

  // Was: a short Blob, handed over and called Saved.
  it('throws DownloadInterrupted when the body ends short of its length', async () => {
    const { fetchImpl } = answering(new Response(body([new Uint8Array(MB)]), { headers: { 'content-length': String(2 * MB) } }));
    await assert.rejects(fetchWithProgress('https://b2.example/x', 2 * MB, () => {}, fetchImpl), DownloadInterrupted);
  });

  it('lets a fetch that never answered through as it was, for the frame fallback', async () => {
    const blocked = new TypeError('Failed to fetch');
    const fetchImpl = async () => {
      throw blocked;
    };
    await assert.rejects(fetchWithProgress('https://b2.example/x', 10, () => {}, fetchImpl), (e) => e === blocked);
  });
});
