// Run: node --experimental-strip-types --no-warnings --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/native-finder.test.mjs
//
// The desktop app's subject finder, with a stand-in for onnxruntime-node so
// nothing native or 224 MB is needed: the route's refusals, the runtime being
// missing, a download that comes up short, and a find from start to end.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'virgo-native-finder-'));
const modelsDir = join(root, 'models');
const fakeRuntime = join(root, 'runtime');
process.env.NEXT_PUBLIC_VIRGO_DESKTOP = '1';
process.env.VIRGO_EDITOR_MODELS_DIR = modelsDir;
process.env.VIRGO_EDITOR_RUNTIME_DIR = join(root, 'nothing-here');

// A stand-in that answers "subject" (a large logit) left of centre and
// "background" right of it, and counts the sessions it opens.
mkdirSync(join(fakeRuntime, 'node_modules', 'onnxruntime-node'), { recursive: true });
writeFileSync(
  join(fakeRuntime, 'node_modules', 'onnxruntime-node', 'index.js'),
  `
globalThis.__sessions = 0;
class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
module.exports = {
  Tensor,
  InferenceSession: {
    async create(path, options) {
      globalThis.__sessions++;
      globalThis.__options = options;
      return {
        inputNames: ['input_image'],
        outputNames: ['output_image'],
        async run(feeds) {
          const side = feeds.input_image.dims[2];
          const out = new Float32Array(side * side);
          for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) out[y * side + x] = x < side / 2 ? 12 : -12;
          return { output_image: { data: out } };
        },
        async release() {},
      };
    },
  },
};
`,
);

const { FinderError, findSubject, NATIVE_INPUT_BYTES, NATIVE_MODEL } = await import('./native-finder.ts');
const { POST } = await import('../../app/desktop-editor/subject/route.ts');

let server;
let served = Buffer.alloc(10);
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Length': served.length });
    res.end(served);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.NEXT_PUBLIC_EDITOR_MODELS_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

function ask({ headers = {}, width = '1024', height = '640', body = new Uint8Array(NATIVE_INPUT_BYTES) } = {}) {
  return POST(
    new Request(`http://127.0.0.1:41730/desktop-editor/subject?width=${width}&height=${height}`, {
      method: 'POST',
      headers: { host: '127.0.0.1:41730', 'x-virgo-editor': '1', 'sec-fetch-site': 'same-origin', 'content-length': String(body.length), ...headers },
      body,
    }),
  );
}

describe('the desktop subject route', () => {
  it('answers only the app’s own page', async () => {
    assert.equal((await ask({ headers: { 'x-virgo-editor': '' } })).status, 403);
    assert.equal((await ask({ headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    // A name that only resolves to this computer (DNS rebinding).
    assert.equal((await ask({ headers: { host: 'evil.example:41730' } })).status, 403);
  });

  it('refuses a matte size or a photo it can’t use', async () => {
    assert.equal((await ask({ width: '0' })).status, 400);
    assert.equal((await ask({ height: '4096' })).status, 400);
    assert.equal((await ask({ body: new Uint8Array(10) })).status, 413);
  });

  it('is not there outside the desktop build', async () => {
    process.env.NEXT_PUBLIC_VIRGO_DESKTOP = '';
    try {
      assert.equal((await ask()).status, 404);
    } finally {
      process.env.NEXT_PUBLIC_VIRGO_DESKTOP = '1';
    }
  });

  it('streams a plain failure when this computer has no runtime', async () => {
    const response = await ask();
    assert.equal(response.status, 200);
    const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(lines.at(-1), { type: 'failed', message: 'Finding the subject isn’t available on this computer yet.' });
  });
});

describe('finding the subject natively', () => {
  const input = new Uint8Array(NATIVE_INPUT_BYTES).fill(128);
  const out = { width: 64, height: 40 };

  it('says so, without downloading, when the runtime is missing', async () => {
    await assert.rejects(findSubject(input, out, () => {}), (err) => err instanceof FinderError && /isn’t available/.test(err.message));
    assert.equal(existsSync(modelsDir), false);
  });

  it('throws away a download that comes up short, and leaves nothing behind', async () => {
    // The stand-in storage sends its 10 bytes whatever range is asked for.
    process.env.VIRGO_EDITOR_RUNTIME_DIR = fakeRuntime;
    const phases = [];
    await assert.rejects(findSubject(input, out, (p) => phases.push(p.phase)), /didn’t download correctly/);
    assert.equal(phases[0], 'download');
    assert.deepEqual(readdirSync(modelsDir), []);
  });

  it('finds the matte with a checked model, on the processor, and keeps the session', async () => {
    // A checked model is one of the right size in the folder: a file only
    // gets its name once its hash matched. Sized, not written, so the test
    // doesn't write 224 MB.
    const path = join(modelsDir, NATIVE_MODEL.file);
    writeFileSync(path, '');
    truncateSync(path, NATIVE_MODEL.bytes);

    const phases = [];
    const matte = await findSubject(input, out, (p) => phases.push(p.phase));
    assert.deepEqual(phases, ['prepare', 'find']);
    assert.equal(matte.length, out.width * out.height);
    assert.ok(matte[5 * out.width + 4] > 250, 'left of centre is the subject');
    assert.ok(matte[5 * out.width + 60] < 5, 'right of centre is not');
    assert.deepEqual(globalThis.__options.executionProviders, ['cpu']);
    assert.equal(globalThis.__options.enableCpuMemArena, false);

    const again = [];
    await findSubject(input, out, (p) => again.push(p.phase));
    assert.deepEqual(again, ['find'], 'the loaded model is used again');
    assert.equal(globalThis.__sessions, 1);
  });

  it('answers the route with the matte, as lines of JSON', async () => {
    const response = await ask({ width: '64', height: '40' });
    const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    const done = lines.at(-1);
    assert.equal(done.type, 'done');
    assert.equal(done.width, 64);
    assert.equal(Buffer.from(done.matte, 'base64').length, 64 * 40);
  });
});
