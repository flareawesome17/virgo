import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageConfig } from './storage.config';
import { StorageService } from './storage.service';

/**
 * StorageService on a line that loses connections: about one in five of the
 * server's new connections to B2 opened no further than this on 2027-01-01.
 */

function storageAt(endpoint: string): StorageService {
  const values: Record<string, string> = {
    B2_BUCKET_NAME: 'virgo-public',
    B2_MEDIA_BUCKET_NAME: 'virgo-media',
    B2_ENDPOINT: endpoint,
    B2_REGION: 'us-west-004',
    B2_KEY_ID: 'test-key-id',
    B2_APPLICATION_KEY: 'test-application-key',
    B2_FORCE_PATH_STYLE: 'true',
  };
  const config = new StorageConfig({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as unknown as ConfigService);
  const Service = StorageService as unknown as new (...args: unknown[]) => StorageService;
  return new Service(config);
}

const until = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return check();
};

beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('a connection to storage that never opens', () => {
  /** Accepts, and never says a word: the secure handshake waits for ever. */
  let silent: Server;
  let opened = 0;
  const sockets = new Set<Socket>();
  let storage: StorageService;

  beforeEach(async () => {
    opened = 0;
    silent = createServer((socket) => {
      opened += 1;
      socket.resume(); // or it would not notice being closed
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    storage = storageAt(`https://127.0.0.1:${(silent.address() as AddressInfo).port}`);
  });
  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
  });

  it.each([
    ['a download', true],
    ['work in the background', false],
  ])('has another opened beside it for %s within seconds', async (_what, forDownload) => {
    const gone = new AbortController();
    const read = storage.readStream('users/u/albums/a.jpg', 0, { forDownload, signal: gone.signal });
    const ended = read.then(
      () => undefined,
      (error: unknown) => error,
    );
    const another = await until(() => opened === 2, 4_000);
    gone.abort();

    expect(another).toBe(true);
    expect(await ended).toMatchObject({ name: 'AbortError' });
  });
});

describe('putDerivedFile', () => {
  let bucket: HttpServer;
  let folder: string;
  let file: string;
  const FILM = Buffer.alloc(300_000, 9);
  const received: Buffer[] = [];
  /** How many uploads to turn away before one is let through. */
  let refuse = 0;
  let status = 200;

  beforeEach(async () => {
    received.length = 0;
    refuse = 0;
    status = 200;
    bucket = createHttpServer((req, res) => {
      if (refuse > 0) {
        refuse -= 1;
        // B2's way of saying "try another connection".
        req.resume().once('end', () => res.writeHead(503).end());
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push(Buffer.concat(chunks));
        res.writeHead(status, { etag: '"e"' });
        res.end();
      });
    });
    await new Promise<void>((resolve) => bucket.listen(0, '127.0.0.1', resolve));
    folder = await mkdtemp(join(tmpdir(), 'virgo-put-'));
    file = join(folder, 'film.mp4');
    await writeFile(file, FILM);
  });
  afterEach(async () => {
    bucket.closeAllConnections();
    await new Promise((resolve) => bucket.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });

  const put = () =>
    storageAt(`http://127.0.0.1:${(bucket.address() as AddressInfo).port}`).putDerivedFile(
      'users/u/albums/film.mp4',
      file,
      'video/mp4',
    );

  it('sends the film again, from its start, when storage could not take it', async () => {
    refuse = 2;
    await put();
    expect(received).toHaveLength(1);
    // The SDK wraps a stream in chunks with a checksum, so look inside.
    expect(received[0].includes(FILM.subarray(0, 60_000))).toBe(true);
    expect(received[0].filter((byte) => byte === 9).length).toBeGreaterThanOrEqual(FILM.length);
  });

  it('gives up after three tries', async () => {
    refuse = 99;
    await expect(put()).rejects.toBeDefined();
    expect(refuse).toBe(96);
  });

  it('lets go of the connection when storage answers before it has read the film', async () => {
    await writeFile(file, Buffer.alloc(30_000_000, 9));
    const connections = new Set<Socket>();
    bucket.on('connection', (socket: Socket) => {
      connections.add(socket);
      socket.once('close', () => connections.delete(socket));
    });
    bucket.removeAllListeners('request');
    bucket.on('request', (req, res) => {
      req.pause();
      res.writeHead(503).end();
    });

    await expect(put()).rejects.toBeDefined();
    // Read what was sent, or the server would not notice it was closed.
    for (const socket of connections) socket.resume();
    expect(await until(() => connections.size === 0, 2_000)).toBe(true);
  });

  it('does not ask twice when storage refused the film', async () => {
    status = 403;
    await expect(put()).rejects.toBeDefined();
    expect(received).toHaveLength(1);
  });
});
