// Run: node --test next.config.test.mjs
//
// Which storage hosts next/image will fetch from, checked with Next's own
// matcher against the config as a build would load it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { matchRemotePattern } from 'next/dist/shared/lib/match-remote-pattern.js';

const CONFIG = new URL('./next.config.ts', import.meta.url).href;

/** The config's remotePatterns, loaded in a fresh process with `env`. */
function patterns(env) {
  const script = `import(${JSON.stringify(CONFIG)}).then((m) => process.stdout.write(JSON.stringify(m.default.images.remotePatterns)))`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('B2_')));
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '-e', script], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { ...clean, NODE_ENV: 'test', ...env },
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

const allowed = (list, url) => list.some((pattern) => matchRemotePattern(pattern, new URL(url)));

const OURS = {
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_BUCKET_NAME: 'virgo-public-test',
  B2_MEDIA_BUCKET_NAME: 'virgo-media-test',
};

describe('next/image storage hosts', () => {
  it('allow only this app\'s buckets when they are named', () => {
    const list = patterns(OURS);
    assert.ok(allowed(list, 'https://cdn.virgo.ph/users/a.jpg'));
    assert.ok(allowed(list, 'https://virgo-media-test.s3.us-east-005.backblazeb2.com/albums/x.jpg?X-Amz-Signature=1'));
    assert.ok(allowed(list, 'https://virgo-public-test.s3.us-east-005.backblazeb2.com/users/a.jpg'));
    assert.ok(allowed(list, 'https://s3.us-east-005.backblazeb2.com/virgo-media-test/albums/x.jpg'));

    assert.ok(!allowed(list, 'https://someone-else.s3.us-east-005.backblazeb2.com/x.jpg'));
    assert.ok(!allowed(list, 'https://s3.us-east-005.backblazeb2.com/someone-else/x.jpg'));
    assert.ok(!allowed(list, 'https://virgo-media-test.s3.us-west-004.backblazeb2.com/x.jpg'));
    assert.ok(!allowed(list, 'https://evil.virgo-media-test.s3.us-east-005.backblazeb2.com/x.jpg'));
    assert.ok(!allowed(list, 'http://virgo-media-test.s3.us-east-005.backblazeb2.com/x.jpg'));
  });

  it('accepts the endpoint as a bare host as well as a URL', () => {
    const list = patterns({ ...OURS, B2_ENDPOINT: 's3.us-east-005.backblazeb2.com/' });
    assert.ok(allowed(list, 'https://virgo-media-test.s3.us-east-005.backblazeb2.com/x.jpg'));
    assert.ok(!allowed(list, 'https://someone-else.s3.us-east-005.backblazeb2.com/x.jpg'));
  });

  it('falls back to the region-wide pattern when the names are not given', () => {
    const list = patterns({});
    assert.ok(allowed(list, 'https://virgo-media-test.s3.us-east-005.backblazeb2.com/x.jpg'));
    assert.ok(allowed(list, 'https://someone-else.s3.us-east-005.backblazeb2.com/x.jpg'));
  });

  it('refuses to build with a value that is not a name', () => {
    assert.throws(() => patterns({ ...OURS, B2_MEDIA_BUCKET_NAME: '*' }), /not a bucket name/);
    assert.throws(() => patterns({ ...OURS, B2_ENDPOINT: '*.backblazeb2.com' }), /not a host name/);
  });
});
