import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import type { DownloadAllowanceService } from '../../quota/download-allowance.service';
import type { DownloadCacheService } from '../../storage/download-cache.service';
import { DownloadSlotsService } from '../../storage/download-slots.service';
import type { ZipCacheService } from '../../storage/zip-cache.service';
import type { VisitsService } from '../../visits/visits.service';
import { PublicAlbumController } from './album-share.controller';
import type { AlbumShareService } from './album-share.service';

// archiver ships as ESM, which this jest setup does not transform; no zip is
// built here.
jest.mock('archiver', () => ({ ZipArchive: class {} }));

/**
 * A client who leaves while storage is still answering.
 *
 * Production, 2026-12-23 to 12-31: each one left its read from storage open
 * for ever. The client's connection had closed before the code listened for
 * that, so nothing ever closed the read. Fifty of them took every connection
 * the API may hold to storage, and from then on every download, zip and
 * thumbnail failed.
 */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A photograph that has plenty left to send, as one half read is. */
function endless() {
  return new Readable({
    read() {
      this.push(Buffer.alloc(64 * 1024));
    },
  });
}

describe('a client who leaves a single download', () => {
  let server: http.Server;
  let opened: { stream: Readable }[];
  /** What storage was given to be stopped with, from the moment it was asked. */
  let signal: AbortSignal | undefined;
  let openTakesMs: number;
  let openFails: Error | null;
  let recordSent: jest.Mock;
  let downloadLocation: jest.Mock;
  let settled: number;

  beforeEach(async () => {
    opened = [];
    signal = undefined;
    openTakesMs = 120;
    openFails = null;
    settled = 0;
    recordSent = jest.fn(async () => undefined);
    downloadLocation = jest.fn(async () => 'https://b2.test/signed');
    const controller = new PublicAlbumController(
      {
        downloadTarget: async () => ({
          key: 'users/u/albums/a.jpg',
          name: 'Wedding - 001.jpg',
          ownerId: 'owner',
          sizeBytes: 6_000_000,
        }),
        downloadLocation,
      } as unknown as AlbumShareService,
      {} as unknown as VisitsService,
      {
        enabled: true,
        lookup: async () => null,
        open: async (_key: string, options?: { signal?: AbortSignal }) => {
          signal = options?.signal;
          await wait(openTakesMs);
          if (openFails) throw openFails;
          const stream = endless();
          opened.push({ stream });
          return { stream, hit: false };
        },
      } as unknown as DownloadCacheService,
      { enabled: false } as unknown as ZipCacheService,
      {
        mayDownload: async () => true,
        meter: () => undefined,
        recordSent,
        recordDelivered: jest.fn(async () => undefined),
      } as unknown as DownloadAllowanceService,
      new DownloadSlotsService(),
    );
    const app = express();
    app.get('/file', (req, res) => {
      void controller.downloadOne('token', 'file', req, res).finally(() => (settled += 1));
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
  });

  afterEach(async () => {
    for (const { stream } of opened) stream.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const get = (path = '/file') =>
    http.get({ port: (server.address() as AddressInfo).port, host: '127.0.0.1', path, agent: false });

  it('closes the read when they leave before storage has answered', async () => {
    const request = get();
    request.on('error', () => undefined);
    await wait(40);
    request.destroy();
    await wait(250);

    expect(opened).toHaveLength(1);
    expect(opened[0].stream.destroyed).toBe(true);
    // The route has let go too, and charged nobody for a file never sent.
    expect(settled).toBe(1);
    expect(recordSent).not.toHaveBeenCalled();
  });

  it('closes the read when they leave part way through the file', async () => {
    openTakesMs = 0;
    const request = get();
    request.on('error', () => undefined);
    await new Promise<void>((resolve) =>
      request.once('response', (res) => {
        res.on('error', () => undefined);
        res.once('data', () => resolve());
      }),
    );
    request.destroy();
    await wait(150);

    expect(opened[0].stream.destroyed).toBe(true);
    expect(settled).toBe(1);
  });

  it('tells storage to stop as soon as they leave, not once it has answered', async () => {
    openTakesMs = 400;
    const request = get();
    request.on('error', () => undefined);
    await wait(60);
    expect(signal?.aborted).toBe(false);
    request.destroy();
    await wait(100);

    expect(opened).toHaveLength(0);
    expect(signal?.aborted).toBe(true);
    await wait(350);
  });

  it('sends a browser to the storage link when the host cannot read the file', async () => {
    openTakesMs = 0;
    openFails = new Error('storage timed out');
    const response = await new Promise<http.IncomingMessage>((resolve) => get().once('response', resolve));
    response.resume();

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe('https://b2.test/signed');
  });

  it('asks the page’s own script to try again instead, which cannot follow that link', async () => {
    // The page may only fetch from its own address, and the bucket answers no
    // script from the client link's: the redirect failed on every iPhone.
    openTakesMs = 0;
    openFails = new Error('storage timed out');
    const response = await new Promise<http.IncomingMessage>((resolve) => get('/file?page=1').once('response', resolve));
    response.resume();

    expect(response.statusCode).toBe(503);
    // Storage's trouble, not a place in line: this does use up a try.
    expect(response.headers['x-in-line']).toBeUndefined();
    expect(response.headers.location).toBeUndefined();
    expect(downloadLocation).not.toHaveBeenCalled();
    expect(recordSent).not.toHaveBeenCalled();
  });
});
