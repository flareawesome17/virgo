import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { Readable } from 'node:stream';
import { NodeHttpHandler, type NodeHttpHandlerOptions } from '@smithy/node-http-handler';
import { StorageAgent, type StorageAgentOptions } from './storage-agent';
import { isStorageUnreachable } from './storage-outage';

/**
 * The real S3 client and real TLS, against a bucket whose connections can be
 * left to hang. A shared key stands in for a certificate, so that no private
 * key has to live in the repository.
 */
const KEY = Buffer.from('for these tests only, not a secret');
const TLS = { ciphers: 'PSK-AES256-GCM-SHA384', maxVersion: 'TLSv1.2' as const };
/** Long enough that a healthy handshake on a busy machine is well inside it. */
const ANOTHER = 400;

class Line {
  private readonly front: Server;
  private readonly bucket: HttpsServer;
  private readonly sockets = new Set<Socket>();
  /** Connections opened, whether or not they came to anything. */
  opened = 0;
  /** The most open at any one time. */
  most = 0;
  /** What becomes of each new connection, in order; after these, all is well. */
  next: ('stuck' | 'dropped' | number)[] = [];
  readonly bodies: Buffer[] = [];
  answer = (_req: IncomingMessage, res: ServerResponse) => void res.end('hello');

  constructor() {
    this.bucket = createHttpsServer({ ...TLS, pskCallback: () => KEY }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        this.bodies.push(Buffer.concat(chunks));
        this.answer(req, res);
      });
    });
    this.bucket.on('tlsClientError', () => undefined);
    this.front = createServer((socket) => {
      this.opened += 1;
      this.sockets.add(socket);
      this.most = Math.max(this.most, this.sockets.size);
      socket.on('error', () => undefined);
      socket.on('close', () => this.sockets.delete(socket));
      const fate = this.next.shift();
      if (fate === 'stuck') return void socket.resume();
      if (fate === 'dropped') return void socket.destroy();
      setTimeout(() => this.bucket.emit('connection', socket), fate ?? 0);
    });
  }
  get open(): number {
    return this.sockets.size;
  }
  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.front.listen(0, '127.0.0.1', resolve));
    return `https://127.0.0.1:${(this.front.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => this.front.close(resolve));
  }
}

const until = async (check: () => boolean, ms = 2_000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  return check();
};

describe('StorageAgent', () => {
  let line: Line;
  let client: S3Client;
  const onSlow = jest.fn();

  const connect = async (
    agent: Partial<StorageAgentOptions> = {},
    handler: Partial<NodeHttpHandlerOptions> = {},
  ) => {
    client = new S3Client({
      endpoint: await line.start(),
      region: 'us-west-004',
      credentials: { accessKeyId: 'test-key-id', secretAccessKey: 'test-application-key' },
      forcePathStyle: true,
      maxAttempts: 1, // what is being tested is one try of the SDK's
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 4_000,
        requestTimeout: 6_000,
        ...handler,
        httpsAgent: new StorageAgent({
          keepAlive: true,
          maxSockets: 4,
          onSlow,
          anotherAfterMs: ANOTHER,
          giveUpAfterMs: 4_000,
          ...TLS,
          pskCallback: () => ({ psk: KEY, identity: 'virgo' }),
          checkServerIdentity: () => undefined,
          ...agent,
        }),
      }),
    });
  };
  const get = async (abortSignal?: AbortSignal) => {
    const { Body } = await client.send(new GetObjectCommand({ Bucket: 'b', Key: 'k' }), { abortSignal });
    return Body!.transformToString();
  };
  const timed = async <T>(work: Promise<T>) => {
    const started = Date.now();
    const result = await work.then(
      (value) => ({ value, error: undefined }),
      (error: unknown) => ({ value: undefined, error }),
    );
    return { ...result, ms: Date.now() - started };
  };
  const stuck = (count: number) => Array<'stuck'>(count).fill('stuck');

  beforeEach(() => {
    line = new Line();
    onSlow.mockReset();
  });
  afterEach(async () => {
    client.destroy();
    await line.stop();
  });

  it('opens one connection, and uses it again, when nothing is wrong', async () => {
    await connect();
    expect(await get()).toBe('hello');
    expect(await get()).toBe('hello');
    expect(line.opened).toBe(1);
    expect(onSlow).not.toHaveBeenCalled();
  });

  it('opens another beside one that never opens, and closes the one it did not need', async () => {
    line.next = stuck(2);
    await connect();
    const { value, ms } = await timed(get());
    expect(value).toBe('hello');
    expect(line.opened).toBe(3);
    expect(line.bodies).toHaveLength(1);
    expect(ms).toBeLessThan(ANOTHER * 2 + 1_000);
    expect(onSlow).toHaveBeenCalledTimes(2);
    expect(await until(() => line.open === 1)).toBe(true);
  });

  it('keeps a slow connection, and has it for the next request at once', async () => {
    // Slower than the wait for another, as every connection on a slow line is.
    line.next = Array<number>(9).fill(ANOTHER * 1.5);
    await connect();
    expect(await get()).toBe('hello');
    expect(line.opened).toBe(2);
    expect(await until(() => line.open === 1)).toBe(true);

    expect(await get()).toBe('hello');
    expect(line.opened).toBe(2);
  });

  it.each([
    ['bytes', () => Buffer.alloc(400_000, 5)],
    ['a stream', () => Readable.from([Buffer.alloc(400_000, 5)])],
  ])('sends the whole of an upload of %s, once', async (_what, body) => {
    line.next = stuck(1);
    await connect();
    await client.send(new PutObjectCommand({ Bucket: 'b', Key: 'k', Body: body(), ContentLength: 400_000 }));
    expect(line.opened).toBe(2);
    expect(line.bodies).toHaveLength(1);
    expect(line.bodies[0].filter((byte) => byte === 5).length).toBeGreaterThanOrEqual(400_000);
  });

  it('fails when the time for a connection is up, as storage that cannot be reached', async () => {
    line.next = stuck(9);
    await connect({ giveUpAfterMs: 2_200 }, { connectionTimeout: 2_000 });
    const { error, ms } = await timed(get());
    expect(isStorageUnreachable(error)).toBe(true);
    expect(ms).toBeLessThan(2_800);
    expect(line.opened).toBe(4); // and no more than that
    expect(await until(() => line.open === 0)).toBe(true);
  });

  it('says so at once when the connection is refused', async () => {
    await connect();
    await line.stop();
    const { error, ms } = await timed(get());
    expect(String(error)).toContain('ECONNREFUSED');
    expect(ms).toBeLessThan(ANOTHER);
  });

  it('never has more connections than it may, however many ask at once', async () => {
    line.answer = (_req, res) => void setTimeout(() => res.end('hello'), 20);
    await connect({ maxSockets: 2 });
    const answers = await Promise.all(Array.from({ length: 12 }, () => get()));
    expect(answers).toEqual(Array(12).fill('hello'));
    expect(line.most).toBe(2);
  });

  it('does not take waiting for a free connection for a slow one', async () => {
    let first = true;
    line.answer = (_req, res) => {
      setTimeout(() => res.end('hello'), first ? ANOTHER * 2 : 0);
      first = false;
    };
    await connect({ maxSockets: 1 });
    expect(await Promise.all([get(), get(), get()])).toEqual(['hello', 'hello', 'hello']);
    expect(line.opened).toBe(1);
    expect(onSlow).not.toHaveBeenCalled();
  });

  it('lets the queue go on after a connection that came to nothing', async () => {
    line.next = stuck(4);
    await connect({ maxSockets: 1, giveUpAfterMs: 1_800 }, { connectionTimeout: 1_700 });
    const failed = get().catch(() => 'failed');
    await new Promise((r) => setTimeout(r, 600));
    expect(await get()).toBe('hello');
    expect(await failed).toBe('failed');
  });

  it('fails each request in the queue once when no connection can be made', async () => {
    line.next = Array<'dropped'>(5_000).fill('dropped');
    await connect({ maxSockets: 1 });
    const asked = Array.from({ length: 5 }, () => get().catch(() => 'failed'));
    expect(await Promise.all(asked)).toEqual(Array(5).fill('failed'));

    // One connection each, and none for a request that has been told already.
    await new Promise((r) => setTimeout(r, 200));
    expect(line.opened).toBe(5);

    line.next = [];
    expect(await get()).toBe('hello');
  });

  it('leaves alone a request another connection took over, when its own comes to nothing', async () => {
    let asked = 0;
    line.answer = (_req, res) => void setTimeout(() => res.end('hello'), [600, 1_500][asked++] ?? 0);
    // The first is answered after 600 ms. The second is dropped, and the one
    // opened for the request waiting in the queue never opens.
    line.next = [0, 'dropped', ...stuck(4)];
    await connect({ maxSockets: 2, giveUpAfterMs: 1_200 });
    const first = get();
    expect(await until(() => line.bodies.length === 1)).toBe(true);
    const second = get().catch(() => 'failed');
    const third = get();

    expect(await second).toBe('failed');
    expect(await first).toBe('hello');
    expect(await third).toBe('hello');
    expect(line.bodies).toHaveLength(2);
  });

  it('sends nothing, and leaves nothing open, when whoever asked has gone', async () => {
    line.next = stuck(9);
    await connect({ giveUpAfterMs: 1_500 });
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 100);
    const { error, ms } = await timed(get(gone.signal));
    expect(error).toMatchObject({ name: 'AbortError' });
    expect(ms).toBeLessThan(600);
    expect(await until(() => line.opened > 1 && line.open === 0, 4_000)).toBe(true);
    expect(line.bodies).toHaveLength(0);
  });

  it('stops opening connections when it is closed', async () => {
    line.next = stuck(9);
    await connect();
    const read = get().catch(() => 'closed');
    expect(await until(() => line.open === 1)).toBe(true);
    client.destroy();
    expect(await read).toBe('closed');
    await new Promise((r) => setTimeout(r, ANOTHER * 2));
    expect(line.opened).toBe(1);
    expect(await until(() => line.open === 0)).toBe(true);
  });
});
