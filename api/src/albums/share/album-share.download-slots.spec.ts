import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { DownloadAllowanceService } from '../../quota/download-allowance.service';
import type { DownloadCacheService } from '../../storage/download-cache.service';
import { DOWNLOADS_PER_VISITOR, DownloadSlotsService } from '../../storage/download-slots.service';
import type { ZipCacheService } from '../../storage/zip-cache.service';
import type { VisitsService } from '../../visits/visits.service';
import { PublicAlbumController } from './album-share.controller';
import type { AlbumShareService } from './album-share.service';

// archiver ships as ESM, which this jest setup does not transform; no zip is
// built here.
jest.mock('archiver', () => ({ ZipArchive: class {} }));

/**
 * One visitor with more downloads running than anybody needs.
 *
 * Every download read from storage holds one of the 64 connections kept for
 * them, for as long as its client takes. Sixty-four slow ones from one person
 * would leave everybody else waiting.
 */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Until `done` says so, or a second has gone by. */
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await wait(10);
}

describe('single downloads from one visitor', () => {
  let server: http.Server;
  let slots: DownloadSlotsService;
  /** The reads from storage, still going until the test ends them. */
  let reads: Readable[];
  /** Files this host has on disk already. */
  let onDisk: Set<string>;
  let dir: string;

  beforeEach(async () => {
    reads = [];
    onDisk = new Set();
    slots = new DownloadSlotsService();
    dir = await mkdtemp(join(tmpdir(), 'virgo-slots-'));
    await writeFile(join(dir, 'cached'), 'from disk');
    const controller = new PublicAlbumController(
      {
        downloadTarget: async (_token: string, id: string) => ({
          key: `users/u/albums/${id}.jpg`,
          name: `${id}.jpg`,
          ownerId: 'owner',
          sizeBytes: 6_000_000,
        }),
        downloadLocation: async () => 'https://b2.test/signed',
      } as unknown as AlbumShareService,
      {} as unknown as VisitsService,
      {
        enabled: true,
        lookup: async (key: string) =>
          onDisk.has(key) ? { path: join(dir, 'cached'), size: 9 } : null,
        open: async () => {
          const stream = new Readable({ read: () => undefined });
          stream.push('first bytes');
          reads.push(stream);
          return { stream, hit: false };
        },
      } as unknown as DownloadCacheService,
      { enabled: false } as unknown as ZipCacheService,
      {
        mayDownload: async () => true,
        meter: () => undefined,
        recordSent: async () => undefined,
        recordDelivered: async () => undefined,
      } as unknown as DownloadAllowanceService,
      slots,
    );
    const app = express();
    app.set('trust proxy', 1);
    app.get('/:id', (req, res) => void controller.downloadOne('token', req.params.id, req, res));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
  });

  afterEach(async () => {
    reads.forEach((read) => read.destroy());
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  /** Asks for a file; `answer` settles when its headers arrive. */
  function get(path: string, visitor = '203.0.113.7') {
    const request = http.get({
      port: (server.address() as AddressInfo).port,
      host: '127.0.0.1',
      path,
      agent: false,
      headers: { 'cf-connecting-ip': visitor },
    });
    request.on('error', () => undefined);
    let status: number | undefined;
    const answer = new Promise<http.IncomingMessage>((resolve) =>
      request.once('response', (response) => {
        response.on('error', () => undefined);
        response.resume();
        status = response.statusCode;
        resolve(response);
      }),
    );
    return { request, answer, status: () => status };
  }

  /** As many as one visitor may have, all of them under way. */
  async function busy(visitor?: string) {
    const running = Array.from({ length: DOWNLOADS_PER_VISITOR }, (_, i) => get(`/busy-${i}`, visitor));
    for (const { answer } of running) expect((await answer).statusCode).toBe(200);
    return running;
  }

  it('sends a browser past the limit to storage, holding no connection for it', async () => {
    await busy();
    const response = await get('/one-more').answer;

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('https://b2.test/signed');
    expect(reads).toHaveLength(DOWNLOADS_PER_VISITOR);
  });

  it('leaves everybody else’s downloads alone', async () => {
    await busy();

    expect((await get('/theirs', '198.51.100.4').answer).statusCode).toBe(200);
  });

  it('has the page’s own script wait its turn, and then sends the file', async () => {
    await busy();
    const next = get('/one-more?page=1');
    await wait(80);
    expect(next.status()).toBeUndefined();
    expect(reads).toHaveLength(DOWNLOADS_PER_VISITOR);

    reads[0].push(null);
    expect((await next.answer).statusCode).toBe(200);
    expect(reads).toHaveLength(DOWNLOADS_PER_VISITOR + 1);
  });

  it('asks the page’s script to try again when its turn never came', async () => {
    jest.spyOn(slots, 'take').mockResolvedValue(null);
    const response = await get('/one-more?page=1').answer;

    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('5');
    // Which is what keeps it from counting as a failed try.
    expect(response.headers['x-in-line']).toBe('1');
    expect(reads).toHaveLength(0);
  });

  it('waits less than the page does before it gives up on a file', async () => {
    const take = jest.spyOn(slots, 'take');
    const { answer } = get('/a?page=1');
    await answer;

    // FIRST_MS in the gallery's script, less the twenty seconds one try at
    // storage may take.
    expect(take.mock.calls[0][1]?.waitMs).toBeLessThanOrEqual(45_000 - 20_000);
  });

  it('gives the place of one who leaves to the next', async () => {
    const running = await busy();
    const next = get('/one-more?page=1');
    await wait(40);
    running[0].request.destroy();

    expect((await next.answer).statusCode).toBe(200);
  });

  it('keeps no place for one who leaves while waiting', async () => {
    const running = await busy();
    const impatient = get('/one-more?page=1');
    await wait(40);
    impatient.request.destroy();
    await wait(40);
    running.forEach(({ request }) => request.destroy());
    await until(() => slots.visitors === 0);

    expect(slots.visitors).toBe(0);
    expect(reads).toHaveLength(DOWNLOADS_PER_VISITOR);
  });

  it('lets go when storage fails to answer', async () => {
    const open = jest.fn(async () => {
      throw new Error('storage timed out');
    });
    const controller = new PublicAlbumController(
      {
        downloadTarget: async () => ({ key: 'k', name: 'n.jpg', ownerId: 'owner', sizeBytes: 1 }),
        downloadLocation: async () => 'https://b2.test/signed',
      } as unknown as AlbumShareService,
      {} as unknown as VisitsService,
      { enabled: true, lookup: async () => null, open } as unknown as DownloadCacheService,
      { enabled: false } as unknown as ZipCacheService,
      {
        mayDownload: async () => true,
        recordSent: async () => undefined,
        recordDelivered: async () => undefined,
      } as unknown as DownloadAllowanceService,
      slots,
    );
    const app = express();
    app.get('/', (req, res) => void controller.downloadOne('token', 'file', req, res));
    server.close();
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));

    expect((await get('/').answer).statusCode).toBe(302);
    expect(open).toHaveBeenCalled();
    expect(slots.visitors).toBe(0);
  });

  it('does not count files already on this host’s disk', async () => {
    onDisk.add('users/u/albums/cached.jpg');
    await busy();

    // Not one connection to storage between them, so nobody is kept waiting.
    const response = await get('/cached').answer;
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-length']).toBe('9');
  });
});
