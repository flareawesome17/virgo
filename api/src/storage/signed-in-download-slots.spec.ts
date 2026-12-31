import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { HttpException } from '@nestjs/common';
import { PhotoEditsController } from '../photo-edits/photo-edits.controller';
import type { PhotoEditsService } from '../photo-edits/photo-edits.service';
import type { PhotoFindService } from '../photo-edits/finder/photo-find.service';
import type { PhotoReplaceService } from './photo-replace.service';
import { DOWNLOADS_PER_VISITOR, DownloadSlotsService } from './download-slots.service';
import type { StorageConfig } from './storage.config';
import { StorageController } from './storage.controller';
import type { StorageService } from './storage.service';
import type { ThumbnailQueueService } from './thumbnail-queue.service';
import type { ThumbnailsService } from './thumbnails.service';
import type { UploadHandoffService } from './upload-handoff.service';
import { streamZip } from './zip';

// A zip that has sent its first bytes and has plenty left, so it is running
// until its client goes.
jest.mock('./zip', () => ({
  streamZip: jest.fn(async (res: express.Response) => {
    res.write('PK');
  }),
}));

/**
 * The two signed-in routes that read from storage through this server: a
 * selection as one zip, and an original for the photo editor. They use the
 * same connections as client links, so one account is held to the same limit.
 */
describe('signed-in downloads through this server', () => {
  let server: http.Server;
  let slots: DownloadSlotsService;
  let opened: Readable[];

  beforeEach(async () => {
    jest.mocked(streamZip).mockClear();
    opened = [];
    slots = new DownloadSlotsService();
    const storage = new StorageController(
      {
        redeemZipTicket: async (token: string) => ({
          userId: token.split('-')[0],
          zipName: 'Wedding.zip',
          files: [],
        }),
      } as unknown as StorageService,
      {} as unknown as ThumbnailsService,
      {} as unknown as StorageConfig,
      {} as unknown as UploadHandoffService,
      {} as unknown as PhotoReplaceService,
      slots,
      {} as unknown as ThumbnailQueueService,
    );
    const editor = new PhotoEditsController(
      {
        source: async () => {
          const stream = new Readable({ read: () => undefined });
          stream.push('first bytes');
          opened.push(stream);
          return { stream, contentType: 'image/jpeg' };
        },
      } as unknown as PhotoEditsService,
      {} as unknown as PhotoFindService,
      slots,
    );
    const app = express();
    app.get('/zip/:token', (req, res) => void storage.zip(req.params.token, res));
    app.get('/source/:user', (req, res) => {
      editor.source(req.params.user, { key: 'k' }, res).catch((err: HttpException) => {
        res.status(err.getStatus()).send(err.message);
      });
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
  });

  afterEach(async () => {
    opened.forEach((stream) => stream.destroy());
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  function get(path: string) {
    const request = http.get({ port: (server.address() as AddressInfo).port, host: '127.0.0.1', path, agent: false });
    request.on('error', () => undefined);
    let text = '';
    const answer = new Promise<http.IncomingMessage>((resolve) =>
      request.once('response', (response) => {
        response.on('error', () => undefined);
        response.on('data', (chunk: Buffer) => (text += chunk.toString()));
        resolve(response);
      }),
    );
    return { request, answer, text: () => text };
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function zipsRunning(user: string) {
    const running = Array.from({ length: DOWNLOADS_PER_VISITOR }, (_, i) => get(`/zip/${user}-${i}`));
    for (const { answer } of running) expect((await answer).statusCode).toBe(200);
    return running;
  }

  it('says so when an account has as many zips running as it may', async () => {
    await zipsRunning('ana');
    const refused = get('/zip/ana-more');

    expect((await refused.answer).statusCode).toBe(429);
    await wait(20);
    expect(refused.text()).toBe('You already have 6 downloads running. Wait for one to finish, then try again.');
    expect(streamZip).toHaveBeenCalledTimes(DOWNLOADS_PER_VISITOR);
  });

  it('counts accounts, not the office line they share', async () => {
    await zipsRunning('ana');

    expect((await get('/zip/ben-1').answer).statusCode).toBe(200);
  });

  it('counts a zip until its client has gone, not until it has been handed over', async () => {
    const running = await zipsRunning('ana');
    // streamZip has long returned for all of them.
    await wait(20);
    expect((await get('/zip/ana-more').answer).statusCode).toBe(429);

    running[0].request.destroy();
    await wait(40);
    expect((await get('/zip/ana-more').answer).statusCode).toBe(200);
  });

  it('has the editor wait for one of them to finish', async () => {
    const running = await zipsRunning('ana');
    const original = get('/source/ana');
    await wait(60);
    expect(opened).toHaveLength(0);

    running[0].request.destroy();
    expect((await original.answer).statusCode).toBe(200);
    expect(opened).toHaveLength(1);
  });

  it('tells the editor when none did', async () => {
    jest.spyOn(slots, 'take').mockResolvedValue(null);

    expect((await get('/source/ana').answer).statusCode).toBe(429);
    expect(opened).toHaveLength(0);
  });

  it('lets go once the editor has the photo', async () => {
    const original = get('/source/ana');
    await original.answer;
    // Still being read from storage, so still counted.
    await wait(40);
    expect(slots.visitors).toBe(1);
    opened[0].push(null);
    await wait(40);

    expect(slots.visitors).toBe(0);
  });
});
