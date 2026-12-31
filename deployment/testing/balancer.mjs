/**
 * Runs a balancer's nginx.conf on the image production runs, in front of
 * stand-ins for the API and the workers (stand-in.mjs). For
 * deployment/downloads/test.mjs and deployment/uploads/test.mjs.
 *
 * Needs Docker. Everything started is named virgo-lbtest-* and removed at the
 * end.
 */
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const NGINX = 'nginx:1.27-alpine';
const NODE = 'node:22-alpine';
const NET = 'virgo-lbtest';
const PORT = 18080;
const here = dirname(fileURLToPath(import.meta.url));

export const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const started = new Set();

function run(name, args, ...rest) {
  docker('run', '-d', '--name', `virgo-lbtest-${name}`, '--network', NET, ...args, ...rest);
  started.add(name);
}

export function remove(name) {
  docker('rm', '-f', `virgo-lbtest-${name}`);
  started.delete(name);
}

/** A stand-in for the API or a worker, answering to `alias`. */
export function standIn(name, alias) {
  run(
    name,
    ['--network-alias', alias, '-e', `WHO=${name}`, '-v', `${here}:/t:ro`],
    NODE,
    'node',
    '/t/stand-in.mjs',
  );
}

/** What a stand-in has counted: /open, /sent or /taken. */
export const inside = (name, what) =>
  JSON.parse(docker('exec', `virgo-lbtest-${name}`, 'wget', '-qO-', `http://127.0.0.1:3000/${what}`));

/** One request; `body` waits for the whole answer. */
export function ask(path, headers = {}, { method = 'GET', send } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path, headers, method, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      const body = new Promise((ok, fail) => {
        res.on('end', () => (res.complete ? ok(Buffer.concat(chunks).toString()) : fail(new Error('cut short'))));
        res.on('error', fail);
      });
      body.catch(() => undefined);
      resolve({ req, res, status: res.statusCode, who: res.headers['x-who'], body });
    });
    // Refused before all of it was sent: the answer is on its way.
    req.on('error', (error) => (send && error.code === 'EPIPE' ? undefined : reject(error)));
    req.end(send);
  });
}

export async function until(what, check, seconds = 20) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await check().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Never happened: ${what}`);
}

/** Everything nginx has written, once it has: the log is held for 5 s. */
export async function log() {
  await sleep(6000);
  return execFileSync('sh', ['-c', 'docker logs virgo-lbtest-nginx 2>&1'], { encoding: 'utf8' });
}

/** Starts nginx with the config in `folder`, runs the tests in order, and exits. */
export async function runTests(folder, tests) {
  let failed = 0;
  try {
    docker('network', 'create', NET);
    standIn('api', 'api');
    run('nginx', ['-p', `127.0.0.1:${PORT}:80`, '-v', `${folder}:/etc/nginx/conf.d:ro`], NGINX);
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
}
