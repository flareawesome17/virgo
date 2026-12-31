/**
 * Runs nginx.conf on the image production runs, in front of stand-ins for the
 * API and the download workers, and checks what clients get.
 *
 *   node deployment/downloads/test.mjs
 *
 * Needs Docker. CI runs it on every pull request; everything it starts is
 * named virgo-lbtest-* and removed at the end.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const NGINX = 'nginx:1.27-alpine';
const NODE = 'node:22-alpine';
const NET = 'virgo-lbtest';
const PORT = 18080;
const TOKEN = 'secret-token-of-a-gallery';
const here = dirname(fileURLToPath(import.meta.url));

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const started = new Set();

function run(name, args, ...rest) {
  docker('run', '-d', '--name', `virgo-lbtest-${name}`, '--network', NET, ...args, ...rest);
  started.add(name);
}

function remove(name) {
  docker('rm', '-f', `virgo-lbtest-${name}`);
  started.delete(name);
}

/** A stand-in for the API or a worker. See stand-in.mjs. */
function standIn(name, alias) {
  run(
    name,
    ['--network-alias', alias, '-e', `WHO=${name}`, '-v', `${here}:/t:ro`],
    NODE,
    'node',
    '/t/stand-in.mjs',
  );
}

/** One request; `body` waits for the whole answer. */
function ask(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      const body = new Promise((ok, fail) => {
        res.on('end', () => (res.complete ? ok(Buffer.concat(chunks).toString()) : fail(new Error('cut short'))));
        res.on('error', fail);
      });
      body.catch(() => undefined);
      resolve({ req, res, status: res.statusCode, who: res.headers['x-who'], body });
    });
    req.on('error', reject);
  });
}

async function until(what, check, seconds = 20) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await check().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Never happened: ${what}`);
}

const FILE = `/s/${TOKEN}/files/7b0c/download`;
const servedBy = async (path = FILE) => (await ask(path)).who;

const tests = {
  async 'starts with no worker there, and sends downloads to the API'() {
    await until('the API answers', async () => (await servedBy('/')) === 'api');
    assert.equal(await servedBy(), 'api');
  },

  async 'finds workers that arrive later'() {
    standIn('w1', 'download-worker');
    standIn('w2', 'download-worker');
    const seen = new Set();
    await until('both workers are used', async () => {
      seen.add(await servedBy());
      return seen.has('w1') && seen.has('w2');
    });
  },

  async 'sends downloads to workers and the rest to the API'() {
    for (const path of ['zip', 'download.zip', 'picks/zip', 'picks.zip', 'zip?wait=1&p=5']) {
      assert.match(await servedBy(`/s/${TOKEN}/${path}`), /^w/, path);
    }
    assert.match(await servedBy(`${FILE}?page=1`), /^w/);
    assert.match(await servedBy('/storage/zip/abc'), /^w/);
    for (const path of ['', '/data?offset=0', '/picks', '/files/x/preview', '/zip/more']) {
      assert.equal(await servedBy(`/s/${TOKEN}${path}`), 'api', path);
    }
  },

  async 'sends each new download to the worker with the fewest'() {
    const running = [];
    for (let i = 0; i < 10; i++) running.push(await ask(`${FILE}?hold`));
    const count = (who) => running.filter((r) => r.who === who).length;
    assert.deepEqual([count('w1'), count('w2')], [5, 5]);
    // Three of one worker's end: the next three are its own.
    running.filter((r) => r.who === 'w1').slice(0, 3).forEach((r) => r.req.destroy());
    await sleep(500);
    const next = [];
    for (let i = 0; i < 3; i++) next.push(await ask(`${FILE}?hold`));
    assert.deepEqual(next.map((r) => r.who), ['w1', 'w1', 'w1']);
    for (const r of [...running, ...next]) r.req.destroy();
  },

  async 'passes on what the limits and resumed downloads need'() {
    const { body } = await ask(`${FILE}?echo`, {
      host: 'client.virgo.test',
      range: 'bytes=5-',
      'cf-connecting-ip': '203.0.113.7',
      'x-forwarded-for': '203.0.113.7',
    });
    const got = JSON.parse(await body);
    assert.equal(got.url, `${FILE}?echo`);
    assert.equal(got.headers.host, 'client.virgo.test');
    assert.equal(got.headers.range, 'bytes=5-');
    assert.equal(got.headers['cf-connecting-ip'], '203.0.113.7');
    assert.equal(got.headers['x-forwarded-for'], '203.0.113.7');
  },

  async 'leaves a redirect and a 503 as they are'() {
    const moved = await ask(`${FILE}?status=302`);
    assert.equal(moved.res.headers.location, 'https://storage.test/signed?x=1');
    const waiting = await ask(`${FILE}?status=503`);
    assert.deepEqual([waiting.status, waiting.res.headers['retry-after']], [503, '3']);
    // Not taken for a broken worker: both are still in use.
    const seen = new Set();
    for (let i = 0; i < 12; i++) seen.add(await servedBy());
    assert.deepEqual([...seen].sort(), ['w1', 'w2']);
  },

  async 'takes no more than a gallery sends'() {
    const post = (bytes) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: PORT, path: '/s/x/picks', method: 'POST', agent: false },
          (res) => resolve(res.resume().statusCode),
        );
        // Refused before all of it was sent.
        req.on('error', (error) => (error.code === 'EPIPE' ? undefined : reject(error)));
        req.end(Buffer.alloc(bytes));
      });
    assert.equal(await post(100_000), 200);
    assert.equal(await post(2_000_000), 413);
  },

  async 'lets go of the worker when the client leaves'() {
    const { req, who } = await ask(`${FILE}?hold`);
    const open = async () => JSON.parse(docker('exec', `virgo-lbtest-${who}`, 'wget', '-qO-', 'http://127.0.0.1:3000/open'));
    assert.equal(await open(), 1);
    req.destroy();
    await until('the worker hears of it', async () => (await open()) === 0, 5);
  },

  async 'does not send faster than the client takes it'() {
    const { req, res, who } = await ask(`${FILE}?endless`);
    res.pause();
    await sleep(3000);
    const sent = Number(docker('exec', `virgo-lbtest-${who}`, 'wget', '-qO-', 'http://127.0.0.1:3000/sent'));
    req.destroy();
    // What the sockets on the way hold, and no more.
    assert.ok(sent < 40 * 1024 ** 2, `${sent} bytes went out to a client that took none`);
  },

  async 'does not pass off a download cut short as a whole one'() {
    const { body } = await ask(`${FILE}?die`);
    await assert.rejects(body);
  },

  async 'fails no new download when a worker dies'() {
    docker('kill', 'virgo-lbtest-w1');
    // One waits 3 s for the dead worker, and the list of workers is read again
    // every 5 s. Asking all through that has some of them wait while it changes.
    const asked = [];
    for (let i = 0; i < 40; i++) {
      asked.push(ask(FILE).then(async (r) => `${r.status} ${await r.body}`));
      await sleep(200);
    }
    assert.deepEqual([...new Set(await Promise.all(asked))], ['200 ok']);
    // And the one that is left takes them again.
    for (let i = 0; i < 5; i++) assert.equal(await servedBy(), 'w2');
  },

  async 'falls back to the API when both are gone, and returns to them'() {
    docker('kill', 'virgo-lbtest-w2');
    for (let i = 0; i < 10; i++) assert.equal(await servedBy(), 'api');
    remove('w2');
    standIn('w2', 'download-worker');
    await until('the new worker is used', async () => (await servedBy()) === 'w2', 30);
  },

  async 'goes on asking the API as soon as it is back from a restart'() {
    docker('stop', '-t', '0', 'virgo-lbtest-api');
    for (let i = 0; i < 3; i++) assert.ok([502, 504].includes((await ask('/')).status));
    docker('start', 'virgo-lbtest-api');
    // Sooner than the 10 s a server that failed is otherwise left alone for.
    await until('the API answers again', async () => (await servedBy('/')) === 'api', 9);
  },

  async 'never writes a gallery token to its log'() {
    // After the 5 s the log is held for.
    await sleep(6000);
    const log = execFileSync('sh', ['-c', 'docker logs virgo-lbtest-nginx 2>&1'], { encoding: 'utf8' });
    assert.match(log, / 200 GET \S+:3000 200 /);
    assert.ok(!log.includes(TOKEN), 'the token is in the log');
  },
};

let failed = 0;
try {
  docker('network', 'create', NET);
  standIn('api', 'api');
  run(
    'nginx',
    ['-p', `127.0.0.1:${PORT}:80`, '-v', `${here}:/etc/nginx/conf.d:ro`],
    NGINX,
  );
  for (const [name, test] of Object.entries(tests)) {
    try {
      await test();
      console.log(`ok      ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAILED  ${name}\n${error.stack}`);
    }
  }
  if (failed) console.error(docker('logs', 'virgo-lbtest-nginx'));
} finally {
  for (const name of started) docker('rm', '-f', `virgo-lbtest-${name}`);
  docker('network', 'rm', NET);
}
process.exit(failed ? 1 : 0);
