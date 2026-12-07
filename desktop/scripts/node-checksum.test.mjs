// node --test scripts/node-checksum.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { assertSha256, expectedSha256 } from './node-checksum.mjs';

const archive = Buffer.from('pretend this is node-v22.0.0-darwin-x64.tar.gz');
const archiveSum = createHash('sha256').update(archive).digest('hex');
const otherSum = 'a'.repeat(64);

// The shape nodejs.org publishes: two spaces, one file per line.
const shasums = [
  `${otherSum}  node-v22.0.0-darwin-arm64.tar.gz`,
  `${archiveSum}  node-v22.0.0-darwin-x64.tar.gz`,
  `${otherSum}  node-v22.0.0-darwin-x64.tar.xz`,
  '',
].join('\n');

test('finds the listed hash for the exact file name', () => {
  assert.equal(expectedSha256(shasums, 'node-v22.0.0-darwin-x64.tar.gz'), archiveSum);
});

test('reads CRLF and upper-case hex', () => {
  const crlf = shasums.replace(archiveSum, archiveSum.toUpperCase()).split('\n').join('\r\n');
  assert.equal(expectedSha256(crlf, 'node-v22.0.0-darwin-x64.tar.gz'), archiveSum);
});

test('a file that is not listed is an error, not a pass', () => {
  assert.throws(() => expectedSha256(shasums, 'node-v22.0.0-linux-x64.tar.gz'), /no entry/);
});

test('a file listed twice is an error', () => {
  const twice = `${shasums}${otherSum}  node-v22.0.0-darwin-x64.tar.gz\n`;
  assert.throws(() => expectedSha256(twice, 'node-v22.0.0-darwin-x64.tar.gz'), /more than once/);
});

test('matching bytes pass', () => {
  assert.doesNotThrow(() => assertSha256(archive, archiveSum, 'archive'));
});

test('tampered bytes fail', () => {
  const tampered = Buffer.concat([archive, Buffer.from('!')]);
  assert.throws(() => assertSha256(tampered, archiveSum, 'archive'), /does not match/);
});
