import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Readable } from 'node:stream';
import { closeWhenIdle, StorageStalledError } from './idle-read';
import { StorageConfig } from './storage.config';
import { StorageService } from './storage.service';

/**
 * Reads from storage, with the real S3 client against a server standing in
 * for the bucket: what is being tested is which connections are held, and
 * that is not something a fake client has.
 */

/** Far more than a socket buffers, so an unread body leaves its connection open. */
const BIG = Buffer.alloc(8 * 1024 * 1024, 7);

class Bucket {
  private readonly server: Server;
  readonly sockets = new Set<Socket>();
  /** Answers each request; replaced by the tests that need storage to misbehave. */
  answer = (_req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(200, { 'content-length': BIG.length });
    res.end(BIG);
  };
  asked = 0;

  constructor() {
    this.server = createServer((req, res) => {
      this.asked += 1;
      this.answer(req, res);
    });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => this.sockets.delete(socket));
    });
  }
  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }
}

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

const until = async (check: () => boolean, ms = 3_000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  return check();
};

describe('reading from storage', () => {
  let bucket: Bucket;
  let storage: StorageService;
  const left: Readable[] = [];

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    bucket = new Bucket();
    storage = storageAt(await bucket.start());
  });
  afterEach(async () => {
    for (const stream of left.splice(0)) stream.destroy();
    await bucket.stop();
    jest.restoreAllMocks();
  });

  it('still reads for a download when every connection for the background is held', async () => {
    // Fifty reads nobody reads: what production had on 2026-12-31.
    left.push(...(await Promise.all(Array.from({ length: 50 }, (_, i) => storage.readStream(`users/u/albums/${i}.jpg`)))));
    expect(bucket.sockets.size).toBe(50);

    const stream = await storage.readStream('users/u/albums/wanted.jpg', 0, { forDownload: true });
    let bytes = 0;
    for await (const chunk of stream) bytes += (chunk as Buffer).length;
    expect(bytes).toBe(BIG.length);
  });

  it('stops asking as soon as whoever asked has gone', async () => {
    bucket.answer = () => undefined; // never answers
    const gone = new AbortController();
    const read = storage.readStream('users/u/albums/a.jpg', 0, { forDownload: true, signal: gone.signal });
    const failed = expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(await until(() => bucket.asked === 1)).toBe(true);

    gone.abort();
    await failed;
    expect(await until(() => bucket.sockets.size === 0)).toBe(true);
  });

  it('lets go of the connection when they leave part way through', async () => {
    const gone = new AbortController();
    const stream = await storage.readStream('users/u/albums/a.jpg', 0, { forDownload: true, signal: gone.signal });
    expect(bucket.sockets.size).toBe(1);

    gone.abort();
    expect(await until(() => stream.destroyed && bucket.sockets.size === 0)).toBe(true);
  });

  it('uses a connection again once its read is finished', async () => {
    bucket.answer = (_req, res) => {
      res.writeHead(200, { 'content-length': 5 });
      res.end('hello');
    };
    for (let i = 0; i < 3; i++) {
      const stream = await storage.readStream(`users/u/albums/${i}.jpg`, 0, { forDownload: true });
      for await (const chunk of stream) expect(String(chunk)).toBe('hello');
    }
    expect(bucket.asked).toBe(3);
    expect(bucket.sockets.size).toBe(1);
  });
});

describe('closeWhenIdle', () => {
  let bucket: Bucket;
  let storage: StorageService;
  beforeEach(async () => {
    bucket = new Bucket();
    storage = storageAt(await bucket.start());
  });
  afterEach(() => bucket.stop());

  const read = () => storage.readStream('users/u/albums/a.jpg', 0, { forDownload: true });

  it('closes a body nobody reads, and says so', async () => {
    const body = await read();
    const failure = new Promise<Error>((resolve) => body.on('error', resolve));
    const stalled = jest.fn();
    closeWhenIdle(body, 60, stalled);

    expect(await failure).toBeInstanceOf(StorageStalledError);
    expect(stalled).toHaveBeenCalledTimes(1);
    expect(await until(() => bucket.sockets.size === 0)).toBe(true);
  });

  it('closes a body storage has stopped sending', async () => {
    bucket.answer = (_req, res) => {
      res.writeHead(200, { 'content-length': 100 });
      res.write('some');
    };
    const body = await read();
    closeWhenIdle(body, 60);

    await expect(
      (async () => {
        for await (const chunk of body) void chunk;
      })(),
    ).rejects.toBeInstanceOf(StorageStalledError);
  });

  it('leaves alone one that is read slowly but steadily', async () => {
    bucket.answer = async (_req, res) => {
      res.writeHead(200, { 'content-length': 8 });
      for (let i = 0; i < 8; i++) {
        res.write('x');
        await new Promise((r) => setTimeout(r, 40));
      }
      res.end();
    };
    const body = await read();
    closeWhenIdle(body, 200);

    let bytes = 0;
    for await (const chunk of body) bytes += (chunk as Buffer).length;
    expect(bytes).toBe(8);
  });
});
