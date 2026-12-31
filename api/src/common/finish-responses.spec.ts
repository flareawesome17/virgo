import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { finishResponses } from './finish-responses';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('finishResponses', () => {
  let server: http.Server;
  let responses: http.ServerResponse[];

  beforeEach(async () => {
    responses = [];
    server = http.createServer((_req, res) => {
      responses.push(res);
      res.write('first');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => server.closeAllConnections());

  const port = () => (server.address() as AddressInfo).port;

  /** A download under way. `body` settles with it, or fails when it is cut. */
  async function download(agent: http.Agent | false = false) {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) =>
      http.get({ host: '127.0.0.1', port: port(), agent }, resolve).on('error', reject),
    );
    const body = new Promise<string>((resolve, reject) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => resolve(text));
      res.on('error', reject);
    });
    body.catch(() => undefined);
    return { body };
  }

  it('lets what is being sent finish, and takes nothing new meanwhile', async () => {
    const { body } = await download();
    const at = port();
    const finishing = finishResponses(server, 5_000);
    await wait(20);
    await expect(
      new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: at }, resolve).on('error', reject)),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });

    responses[0].end(' and last');
    expect(await finishing).toBe(0);
    expect(await body).toBe('first and last');
  });

  it('cuts off what is still going when the time is up, and says how many', async () => {
    const bodies = [await download(), await download()];
    expect(await finishResponses(server, 50)).toBe(2);
    for (const { body } of bodies) await expect(body).rejects.toThrow();
  });

  it('does not wait for a connection kept open after its answer', async () => {
    const agent = new http.Agent({ keepAlive: true });
    const { body } = await download(agent);
    responses[0].end();
    await body;
    const began = Date.now();
    expect(await finishResponses(server, 5_000)).toBe(0);
    expect(Date.now() - began).toBeLessThan(1_000);
    agent.destroy();
  });

  it('does not wait for one that finishes on a connection kept open', async () => {
    const agent = new http.Agent({ keepAlive: true });
    const { body } = await download(agent);
    const began = Date.now();
    const finishing = finishResponses(server, 5_000);
    responses[0].end();
    await body;
    expect(await finishing).toBe(0);
    expect(Date.now() - began).toBeLessThan(1_000);
    agent.destroy();
  });
});
