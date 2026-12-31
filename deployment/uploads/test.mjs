/**
 * Tries nginx.conf on the real image, with stand-ins for the API and the
 * upload workers, and checks what the apps get.
 *
 *   node deployment/uploads/test.mjs
 *
 * Needs Docker. CI runs it on every pull request.
 */
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ask, docker, inside, log, remove, runTests, standIn, until } from '../testing/balancer.mjs';

const KEY = 'users/someone/albums/2026/12/photo.jpg';
const CONFIRM = '/storage/confirm';

const post = (path, headers = {}, send = JSON.stringify({ key: KEY })) =>
  ask(path, { 'content-type': 'application/json', ...headers }, { method: 'POST', send });
const answeredBy = async (path = CONFIRM) => (await post(path)).who;

const tests = {
  async 'starts with no worker there, and sends uploads to the API'() {
    await until('the API answers', async () => (await answeredBy()) === 'api');
  },

  async 'finds workers that arrive later'() {
    standIn('w1', 'upload-worker');
    standIn('w2', 'upload-worker');
    const seen = new Set();
    await until('both workers are used', async () => {
      seen.add(await answeredBy());
      return seen.has('w1') && seen.has('w2');
    });
  },

  async 'sends uploads to workers and anything else to the API'() {
    for (const path of ['upload-url', 'handoffs', 'handoffs/finish', 'multipart/part-url', 'uploads/check', 'replace']) {
      assert.match(await answeredBy(`/storage/${path}`), /^w/, path);
    }
    for (const path of ['/storage/delete', '/storage/wipe', '/storage/confirm/x', '/x/storage/confirm', '/auth/login', '/']) {
      assert.equal(await answeredBy(path), 'api', path);
    }
  },

  async 'passes a request on whole'() {
    const { body } = await post(`${CONFIRM}?echo`, {
      host: 'api.virgo.test',
      authorization: 'Bearer abc',
      origin: 'https://web.virgo.test',
      'cf-connecting-ip': '203.0.113.7',
    });
    const got = JSON.parse(await body);
    assert.equal(got.method, 'POST');
    assert.deepEqual(JSON.parse(got.body), { key: KEY });
    assert.equal(got.headers.host, 'api.virgo.test');
    assert.equal(got.headers.authorization, 'Bearer abc');
    assert.equal(got.headers.origin, 'https://web.virgo.test');
    assert.equal(got.headers['cf-connecting-ip'], '203.0.113.7');
  },

  async 'passes on the question a browser asks first'() {
    const { body, who } = await ask(
      `${CONFIRM}?echo`,
      { origin: 'https://web.virgo.test', 'access-control-request-method': 'POST' },
      { method: 'OPTIONS' },
    );
    assert.match(who, /^w/);
    const got = JSON.parse(await body);
    assert.deepEqual([got.method, got.headers['access-control-request-method']], ['OPTIONS', 'POST']);
  },

  async 'leaves what a worker answers as it is'() {
    for (const status of [400, 401, 403, 429, 500, 502, 503]) {
      const { status: got, who } = await post(`${CONFIRM}?status=${status}`);
      assert.equal(got, status);
      // Not asked of the API as well: a worker's own 502 is an answer.
      assert.match(who, /^w/, String(status));
    }
  },

  async 'shares slow requests out evenly'() {
    const slow = await Promise.all(Array.from({ length: 10 }, () => post(`${CONFIRM}?slow=even`)));
    const count = (who) => slow.filter((r) => r.who === who).length;
    assert.deepEqual([count('w1'), count('w2')], [5, 5]);
  },

  async 'takes no more than the apps send'() {
    assert.equal((await post(CONFIRM, {}, Buffer.alloc(100_000))).status, 200);
    assert.equal((await post(CONFIRM, {}, Buffer.alloc(2_000_000))).status, 413);
  },

  async 'fails no upload when a worker dies'() {
    // Some are with the worker when it goes, some arrive while it is still
    // thought to be there, and some while the list of workers changes.
    const asked = [];
    const again = (path) => asked.push(post(path).then(async (r) => `${r.status} ${await r.body}`));
    // One for each worker. An edit is never saved twice, so w1's is lost.
    const saves = [1, 2].map((n) => post(`/storage/replace?slow=save-${n}`));
    await sleep(100);
    for (let i = 0; i < 6; i++) again(`${CONFIRM}?slow=held-${i}`);
    await sleep(400);
    docker('kill', 'virgo-lbtest-w1');
    for (let i = 0; i < 40; i++) {
      again(CONFIRM);
      await sleep(200);
    }
    assert.deepEqual([...new Set(await Promise.all(asked))], ['200 ok']);
    const statuses = (await Promise.all(saves)).map((r) => r.status);
    assert.deepEqual(statuses.sort(), [200, 502]);
    // What w1 had was asked of the API, apart from the save.
    const taken = inside('api', 'taken');
    assert.ok(taken.some((what) => what.startsWith('held-')), 'w1 had none of them');
    assert.ok(!taken.some((what) => what.startsWith('save-')), 'an edit was saved twice');
    for (let i = 0; i < 5; i++) assert.equal(await answeredBy(), 'w2');
  },

  async 'falls back to the API when both are gone, and returns to them'() {
    docker('kill', 'virgo-lbtest-w2');
    for (let i = 0; i < 10; i++) assert.equal(await answeredBy(), 'api');
    remove('w2');
    standIn('w2', 'upload-worker');
    await until('the new worker is used', async () => (await answeredBy()) === 'w2', 30);
  },

  async 'goes on asking the API as soon as it is back from a restart'() {
    remove('w2');
    docker('stop', '-t', '0', 'virgo-lbtest-api');
    for (let i = 0; i < 3; i++) assert.ok([502, 504].includes((await post(CONFIRM)).status));
    docker('start', 'virgo-lbtest-api');
    // Sooner than the 10 s a server that failed is otherwise left alone for.
    await until('the API answers again', async () => (await answeredBy()) === 'api', 9);
  },

  async 'logs who answered, and nothing of what was asked'() {
    const lines = await log();
    assert.match(lines, / 200 POST \/storage\/confirm \S+:3000 200 /);
    assert.ok(!lines.includes(KEY) && !lines.includes('Bearer'), 'the log has more than it should');
  },
};

await runTests(dirname(fileURLToPath(import.meta.url)), tests);
