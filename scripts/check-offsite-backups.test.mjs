// Tests for check-offsite-backups.mjs. B2 and GitHub are replaced by a fake
// fetch; nothing here touches the network.
//
//   node --test scripts/check-offsite-backups.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assess, main, syncIssue } from './check-offsite-backups.mjs';

const NOW = Date.UTC(2026, 11, 18, 6, 0, 0); // 14:00 in Manila
const H = 3600 * 1000;
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function bucket({ nightlyAge = 3, uploadAge = 2.5, drillAge = 24 * 4, preDeploy = 2, now = NOW } = {}) {
  const files = [];
  if (nightlyAge !== null) {
    for (const extra of [48, 24, 0]) {
      const t = now - (nightlyAge + extra) * H;
      const d = new Date(t + 8 * H).toISOString();
      files.push({ fileName: `nightly/virgo-postgres-${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}.sql.gz`, uploadTimestamp: t + 0.5 * H, fileInfo: { src_last_modified_millis: String(t) }, action: 'upload' });
    }
  }
  if (uploadAge !== null) for (const extra of [24, 12, 0]) files.push({ fileName: `heartbeat/upload-${stamp(now - (uploadAge + extra) * H)}.json`, uploadTimestamp: now, action: 'upload' });
  if (drillAge !== null) files.push({ fileName: `heartbeat/drill-${stamp(now - drillAge * H)}.json`, uploadTimestamp: now, action: 'upload' });
  for (let i = 0; i < preDeploy; i++) files.push({ fileName: `pre-deploy/virgo-prod-before-v1.20.8${i}-x.dump`, uploadTimestamp: now, action: 'upload' });
  return files;
}

test('a healthy bucket has no problems', () => {
  const r = assess(bucket(), NOW);
  assert.deepEqual(r.problems, []);
  assert.equal(r.signature, '');
  assert.match(r.facts.join('\n'), /Pre-deploy dumps in the bucket: 2/);
});

test('one failed upload is tolerated, two in a row are not', () => {
  assert.deepEqual(assess(bucket({ uploadAge: 14.5 }), NOW).problems, []);
  assert.equal(assess(bucket({ uploadAge: 26.5 }), NOW).signature, 'upload-stale');
});

test('a nightly dump that stopped being made is caught even when uploads succeed', () => {
  const r = assess(bucket({ nightlyAge: 31 }), NOW);
  assert.equal(r.signature, 'nightly-stale');
  assert.match(r.problems[0].text, /made 31 hours ago/);
});

test('the dump time comes from the file, not the upload', () => {
  const files = bucket({ nightlyAge: 31 });
  for (const f of files) if (f.fileName.startsWith('nightly/')) f.uploadTimestamp = NOW; // re-uploaded just now
  assert.equal(assess(files, NOW).signature, 'nightly-stale', 'a fresh upload of an old dump is still an old dump');
  for (const f of files) if (f.fileName.startsWith('nightly/')) delete f.fileInfo; // no file time: fall back
  assert.deepEqual(assess(files, NOW).problems, []);
});

test('a missed weekly drill and an empty bucket are caught', () => {
  assert.equal(assess(bucket({ drillAge: 24 * 8 + 1 }), NOW).signature, 'drill-stale');
  assert.equal(assess([], NOW).signature, 'drill-missing,nightly-missing,upload-missing');
});

test('hidden files and stray names are ignored', () => {
  const files = bucket({ uploadAge: 30 });
  files.push({ fileName: `heartbeat/upload-${stamp(NOW)}.json`, uploadTimestamp: NOW, action: 'hide' });
  files.push({ fileName: 'heartbeat/upload-latest.json', uploadTimestamp: NOW, action: 'upload' });
  assert.equal(assess(files, NOW).signature, 'upload-stale');
});

// --- the GitHub side -------------------------------------------------------

function fakeGitHub({ issues = [], comments = {} } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const path = url.replace('https://api.github.com', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const json = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
    if (method === 'GET' && path.startsWith('/repos/o/r/issues?')) return json(200, issues);
    const m = /^\/repos\/o\/r\/issues\/(\d+)\/comments/.exec(path);
    if (m && method === 'GET') return json(200, comments[m[1]] ?? []);
    if (method === 'POST' && path === '/repos/o/r/labels') return json(422, { message: 'already_exists' });
    return json(201, { number: 7 });
  };
  return { fetch, calls };
}

const bad = assess(bucket({ uploadAge: 30 }), NOW);
const good = assess(bucket(), NOW);
const args = (fetch, result) => ({ result, body: 'report', repo: 'o/r', owner: 'o', token: 't', fetch });

test('a new problem opens one labelled issue that mentions the owner', async () => {
  const gh = fakeGitHub();
  assert.equal(await syncIssue(args(gh.fetch, bad)), 'opened');
  const created = gh.calls.filter((c) => c.method === 'POST' && c.path === '/repos/o/r/issues');
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].body.labels, ['offsite-backups']);
  assert.match(created[0].body.body, /^@o report/);
  assert.match(created[0].body.body, /<!-- offsite-signature: upload-stale -->/);
});

test('the same problem again changes nothing; a different one comments', async () => {
  const issue = { number: 7, body: 'x <!-- offsite-signature: upload-stale -->' };
  let gh = fakeGitHub({ issues: [issue] });
  assert.equal(await syncIssue(args(gh.fetch, bad)), 'unchanged');
  assert.equal(gh.calls.filter((c) => c.method !== 'GET').length, 0);

  const worse = assess(bucket({ uploadAge: 30, drillAge: 24 * 9 }), NOW);
  gh = fakeGitHub({ issues: [issue] });
  assert.equal(await syncIssue(args(gh.fetch, worse)), 'updated');
  assert.match(gh.calls.at(-1).body.body, /drill-stale,upload-stale/);

  // The newest signature wins: after a comment saying both, "both" is unchanged.
  gh = fakeGitHub({ issues: [issue], comments: { 7: [{ body: '<!-- offsite-signature: drill-stale,upload-stale -->' }] } });
  assert.equal(await syncIssue(args(gh.fetch, worse)), 'unchanged');
});

test('recovery comments and closes the issue; with no issue it does nothing', async () => {
  let gh = fakeGitHub({ issues: [{ number: 9, pull_request: {} }, { number: 7, body: '<!-- offsite-signature: upload-stale -->' }] });
  assert.equal(await syncIssue(args(gh.fetch, good)), 'closed');
  assert.deepEqual(gh.calls.at(-1), { method: 'PATCH', path: '/repos/o/r/issues/7', body: { state: 'closed', state_reason: 'completed' } });
  gh = fakeGitHub();
  assert.equal(await syncIssue(args(gh.fetch, good)), 'none');
  assert.equal(gh.calls.length, 1);
});

// --- main, with B2 faked too ----------------------------------------------

function fakeAll({ files, authStatus = 200, buckets = [{ id: 'b1', name: 'virgo-db-backups-x' }], gh = fakeGitHub() }) {
  const b2Calls = [];
  const fetch = async (url, init = {}) => {
    if (url.startsWith('https://api.github.com')) return gh.fetch(url, init);
    b2Calls.push({ url, init });
    const json = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => '' });
    if (url.endsWith('b2_authorize_account')) return json(authStatus, { authorizationToken: 'tok', apiInfo: { storageApi: { apiUrl: 'https://api005.example', allowed: { buckets } } } });
    const { prefix, startFileName, bucketId } = JSON.parse(init.body);
    assert.equal(bucketId, 'b1');
    const matching = files.filter((f) => f.fileName.startsWith(prefix)).sort((a, b) => a.fileName.localeCompare(b.fileName));
    // Two pages per prefix, to exercise nextFileName.
    const half = Math.ceil(matching.length / 2);
    if (!startFileName) return json(200, { files: matching.slice(0, half), nextFileName: matching[half]?.fileName ?? null });
    return json(200, { files: matching.slice(matching.findIndex((f) => f.fileName === startFileName)), nextFileName: null });
  };
  return { fetch, b2Calls, gh };
}

const env = { OFFSITE_BACKUP_BUCKET: 'virgo-db-backups-x', B2_MONITOR_KEY_ID: 'kid', B2_MONITOR_KEY: 'k', GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' };
const quiet = { log: () => {} };

test('not set up yet: passes without calling anything', async () => {
  const f = fakeAll({ files: [] });
  assert.equal(await main({ GITHUB_REPOSITORY: 'o/r' }, f.fetch, quiet), 0);
  assert.equal(f.b2Calls.length + f.gh.calls.length, 0);
});

test('main reads every page of the bucket and passes when healthy', async () => {
  const f = fakeAll({ files: bucket({ now: Date.now() }) });
  const lines = [];
  assert.equal(await main(env, f.fetch, { log: (l) => lines.push(l) }), 0);
  assert.equal(f.b2Calls.length, 1 + 3 * 2, 'authorize, then two pages for each of the three prefixes');
  assert.match(lines.join('\n'), /are healthy/);
  assert.match(lines.join('\n'), /\(3 in the bucket\)/, 'both pages of nightly/ must be counted');
  assert.equal(f.b2Calls[0].init.headers.Authorization, 'Basic ' + Buffer.from('kid:k').toString('base64'));
});

test('a refused key or a key for another bucket raises an alert, once', async () => {
  for (const opts of [{ authStatus: 401 }, { buckets: [{ id: 'b2', name: 'something-else' }] }, { buckets: [] }]) {
    const f = fakeAll({ files: [], ...opts });
    assert.equal(await main(env, f.fetch, quiet), 1);
    const created = f.gh.calls.find((c) => c.method === 'POST' && c.path === '/repos/o/r/issues');
    assert.match(created.body.body, /could not read the bucket/);
    assert.match(created.body.body, /offsite-signature: monitor-error/);
  }
  const f = fakeAll({ files: [], authStatus: 401, gh: fakeGitHub({ issues: [{ number: 7, body: '<!-- offsite-signature: monitor-error -->' }] }) });
  assert.equal(await main(env, f.fetch, quiet), 0, 'an alert that is already open does not fail the run again');
});

test('missing secrets are an alert, and a GitHub failure fails the run', async () => {
  const f = fakeAll({ files: [] });
  assert.equal(await main({ ...env, B2_MONITOR_KEY: '' }, f.fetch, quiet), 1);
  assert.equal(f.b2Calls.length, 0);
  assert.match(f.gh.calls.find((c) => c.path === '/repos/o/r/issues' && c.method === 'POST').body.body, /secret is missing/);
  const broken = { fetch: async () => ({ ok: false, status: 403, json: async () => ({}), text: async () => 'Resource not accessible by integration' }), calls: [] };
  const g = fakeAll({ files: [], authStatus: 401, gh: broken });
  const lines = [];
  assert.equal(await main(env, g.fetch, { log: (l) => lines.push(l) }), 1);
  assert.match(lines.join('\n'), /::error::Could not open or update the alert issue: GitHub GET .* 403/);
});

// --- the media copy ----------------------------------------------------------

const mediaBeat = (hoursAgo, hidden = 3, of = 11000) => ({ fileName: `heartbeat/media-${stamp(NOW - hoursAgo * H)}-hidden-${hidden}-of-${of}.json`, uploadTimestamp: NOW, action: 'upload' });

test('media checks stay off until the copy is set up', () => {
  assert.deepEqual(assess(bucket(), NOW).problems, []);
  assert.equal(assess(bucket(), NOW, { media: true }).signature, 'media-missing');
});

test('a media check that passed yesterday is fine; one failed day is tolerated; two are not', () => {
  assert.deepEqual(assess([...bucket(), mediaBeat(20)], NOW, { media: true }).problems, []);
  assert.deepEqual(assess([...bucket(), mediaBeat(45)], NOW, { media: true }).problems, []);
  const r = assess([...bucket(), mediaBeat(30), mediaBeat(51)], NOW, { media: true });
  assert.deepEqual(r.problems, [], 'the newest record counts');
  assert.equal(assess([...bucket(), mediaBeat(51)], NOW, { media: true }).signature, 'media-stale');
});

test('an unusual number of hidden copies is reported, ordinary churn is not', () => {
  assert.deepEqual(assess([...bucket(), mediaBeat(5, 90, 1000)], NOW, { media: true }).problems, [], 'under 100 files');
  assert.deepEqual(assess([...bucket(), mediaBeat(5, 500, 11000)], NOW, { media: true }).problems, [], 'under 5% of the copy');
  const r = assess([...bucket(), mediaBeat(5, 700, 11000)], NOW, { media: true });
  assert.equal(r.signature, 'media-mass-hide');
  assert.match(r.problems[0].text, /hid 700 of 11000 copies.*unhide them in Backblaze within 30 days/);
  assert.match(r.facts.join('\n'), /Last passing media copy check: .*hid 700 of 11000/);
  // A newer, ordinary run clears it.
  assert.deepEqual(assess([...bucket(), mediaBeat(30, 700, 11000), mediaBeat(5, 2, 10300)], NOW, { media: true }).problems, []);
});

test('main turns the media checks on with OFFSITE_MEDIA_COPY', async () => {
  const f = fakeAll({ files: bucket({ now: Date.now() }) });
  assert.equal(await main({ ...env, OFFSITE_MEDIA_COPY: 'virgo-media-copy' }, f.fetch, quiet), 1);
  assert.match(f.gh.calls.find((c) => c.method === 'POST' && c.path === '/repos/o/r/issues').body.body, /media copy check has never passed/);
});
