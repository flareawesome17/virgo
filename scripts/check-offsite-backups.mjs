#!/usr/bin/env node
/**
 * Raises the alarm when the off-site database backups stop arriving.
 *
 * The production host copies its dumps to a Backblaze B2 bucket and, after
 * every run that fully succeeds, leaves a small record in the bucket's
 * heartbeat/ folder (deployment/windows/scripts/Virgo.Offsite.psm1). This
 * reads the bucket from the outside, so it notices every way the backups can
 * stop: a failed copy or drill, a scheduled task that no longer runs, a host
 * that is off or was never signed in after a reboot, an expired key, or the
 * 03:00 dump itself no longer being made. A check on the host could not see
 * most of those.
 *
 * Three things are checked:
 *   - the newest nightly dump in nightly/ was made at most 30 hours ago;
 *   - the newest upload record is at most 26 hours old (runs are at 03:30 and
 *     15:30, so one failed run is retried before this fires);
 *   - the newest passing restore drill is at most 8 days old (weekly drill).
 *
 * When something is wrong it opens a GitHub issue (label offsite-backups) and
 * mentions the repository owner; when what is wrong changes it comments; when
 * all is well again it says so and closes the issue. A run fails only when it
 * raised a new or changed alert, or could not raise one, so a problem that is
 * already reported does not send a failed-run email every six hours.
 *
 *   node scripts/check-offsite-backups.mjs
 *
 * Environment: B2_MONITOR_KEY_ID, B2_MONITOR_KEY (a read-only key for the
 * bucket), OFFSITE_BACKUP_BUCKET (its name), GITHUB_TOKEN, GITHUB_REPOSITORY,
 * and optionally GITHUB_STEP_SUMMARY. With OFFSITE_BACKUP_BUCKET unset it says
 * the check is not set up yet and passes.
 */
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HOUR = 3600 * 1000;
export const LIMITS = { nightlyHours: 30, uploadHours: 26, drillHours: 8 * 24 };
export const LABEL = 'offsite-backups';
const NIGHTLY = /^nightly\/virgo-postgres-(\d{8})-(\d{4})\.sql\.gz$/;
const BEAT = /^heartbeat\/(upload|drill)-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.json$/;
const SIGNATURE = /<!-- offsite-signature: ([a-z,-]*) -->/;

// --- B2 ---------------------------------------------------------------------

export async function listBucket({ keyId, key, bucket, fetch = globalThis.fetch }) {
  const auth = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    headers: { Authorization: 'Basic ' + Buffer.from(`${keyId}:${key}`).toString('base64') },
  });
  if (!auth.ok) throw new Error(`Backblaze refused the monitor key (HTTP ${auth.status}). Has it expired or been deleted?`);
  const session = await auth.json();
  const api = session.apiInfo?.storageApi;
  const allowed = api?.allowed?.buckets ?? [];
  const match = allowed.find((b) => b.name === bucket);
  if (!match) {
    const names = allowed.map((b) => b.name).join(', ') || 'every bucket';
    throw new Error(`The monitor key is for ${names}, not ${bucket}. Make a read-only key restricted to ${bucket}.`);
  }
  const files = [];
  for (const prefix of ['nightly/', 'heartbeat/', 'pre-deploy/']) {
    let startFileName = null;
    do {
      const res = await fetch(`${api.apiUrl}/b2api/v3/b2_list_file_names`, {
        method: 'POST',
        headers: { Authorization: session.authorizationToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ bucketId: match.id, prefix, maxFileCount: 1000, ...(startFileName ? { startFileName } : {}) }),
      });
      if (!res.ok) throw new Error(`Listing ${prefix} in ${bucket} failed (HTTP ${res.status}).`);
      const page = await res.json();
      files.push(...page.files);
      startFileName = page.nextFileName;
    } while (startFileName);
  }
  return files;
}

// --- judgement --------------------------------------------------------------

function age(now, at) {
  const hours = (now - at) / HOUR;
  return hours < 48 ? `${Math.round(hours)} hours` : `${Math.round(hours / 24)} days`;
}

/** Turns a bucket listing into findings. Pure: tests call it directly. */
export function assess(files, now = Date.now()) {
  const nightly = [];
  const beats = { upload: [], drill: [] };
  let preDeploy = 0;
  for (const f of files) {
    if (f.action && f.action !== 'upload') continue;
    if (NIGHTLY.test(f.fileName)) {
      // When the dump was made: rclone keeps the file's own time; the upload
      // time is the fallback.
      const made = Number(f.fileInfo?.src_last_modified_millis) || f.uploadTimestamp;
      nightly.push({ name: f.fileName.slice('nightly/'.length), at: made });
      continue;
    }
    const m = BEAT.exec(f.fileName);
    if (m) {
      beats[m[1]].push({ name: f.fileName, at: Date.UTC(+m[2], +m[3] - 1, +m[4], +m[5], +m[6], +m[7]) });
      continue;
    }
    if (f.fileName.startsWith('pre-deploy/')) preDeploy++;
  }
  const newest = (list) => list.reduce((a, b) => (!a || b.at > a.at ? b : a), null);
  const lastNightly = newest(nightly);
  const lastUpload = newest(beats.upload);
  const lastDrill = newest(beats.drill);

  const problems = [];
  if (!lastNightly) problems.push({ code: 'nightly-missing', text: 'The bucket holds no nightly dumps.' });
  else if (now - lastNightly.at > LIMITS.nightlyHours * HOUR)
    problems.push({ code: 'nightly-stale', text: `The newest nightly dump, ${lastNightly.name}, was made ${age(now, lastNightly.at)} ago. The 03:00 dump on the host, or its upload, has stopped.` });
  if (!lastUpload) problems.push({ code: 'upload-missing', text: 'No upload has ever reported in. Run offsite-backup.ps1 on the host.' });
  else if (now - lastUpload.at > LIMITS.uploadHours * HOUR)
    problems.push({ code: 'upload-stale', text: `The last successful upload was ${age(now, lastUpload.at)} ago; at least two runs in a row failed or did not run.` });
  if (!lastDrill) problems.push({ code: 'drill-missing', text: 'No restore drill has ever passed. Run offsite-backup.ps1 -Drill on the host.' });
  else if (now - lastDrill.at > LIMITS.drillHours * HOUR)
    problems.push({ code: 'drill-stale', text: `The last passing restore drill was ${age(now, lastDrill.at)} ago; the weekly drill failed or did not run.` });

  const facts = [
    `Newest nightly dump: ${lastNightly ? `${lastNightly.name}, ${age(now, lastNightly.at)} old` : 'none'} (${nightly.length} in the bucket)`,
    `Last successful upload: ${lastUpload ? `${new Date(lastUpload.at).toISOString()}, ${age(now, lastUpload.at)} ago` : 'never'}`,
    `Last passing restore drill: ${lastDrill ? `${new Date(lastDrill.at).toISOString()}, ${age(now, lastDrill.at)} ago` : 'never'}`,
    `Pre-deploy dumps in the bucket: ${preDeploy}`,
  ];
  return { problems, facts, signature: problems.map((p) => p.code).sort().join(',') };
}

export function report({ problems, facts }, runUrl) {
  const lines = [];
  if (problems.length) {
    lines.push('**The off-site database backups need attention.**', '', ...problems.map((p) => `- ${p.text}`));
  } else {
    lines.push('**The off-site database backups are healthy.**');
  }
  lines.push('', ...facts.map((f) => `- ${f}`), '');
  lines.push('On the host, `C:\\VirgoProduction\\logs\\offsite-backup.log` and `backups\\offsite-status.json` say why a run failed. See `docs/BACKUPS.md`.');
  if (runUrl) lines.push('', `Checked by ${runUrl}.`);
  return lines.join('\n');
}

// --- GitHub issue -----------------------------------------------------------

async function gh(fetch, token, method, path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // 422 on creating the label means it already exists.
  if (!res.ok && !(method === 'POST' && path.endsWith('/labels') && res.status === 422)) {
    throw new Error(`GitHub ${method} ${path} failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return res.status === 204 ? null : res.json();
}

/**
 * Opens, updates or closes the alert issue. Returns what it did:
 * 'opened' | 'updated' | 'unchanged' | 'closed' | 'none'.
 */
export async function syncIssue({ result, body, repo, owner, token, fetch = globalThis.fetch }) {
  const open = await gh(fetch, token, 'GET', `/repos/${repo}/issues?labels=${LABEL}&state=open&per_page=10`);
  const issue = open.find((i) => !i.pull_request) ?? null;
  const marker = `<!-- offsite-signature: ${result.signature} -->`;
  if (result.problems.length === 0) {
    if (!issue) return 'none';
    await gh(fetch, token, 'POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: `${body}\n\n${marker}` });
    await gh(fetch, token, 'PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
    return 'closed';
  }
  if (!issue) {
    await gh(fetch, token, 'POST', `/repos/${repo}/labels`, { name: LABEL, color: 'B60205', description: 'Off-site database backups need attention' });
    await gh(fetch, token, 'POST', `/repos/${repo}/issues`, {
      title: 'Off-site database backups need attention',
      labels: [LABEL],
      body: `@${owner} ${body}\n\nThis issue closes itself once the backups are healthy again.\n\n${marker}`,
    });
    return 'opened';
  }
  // Compare with the newest signature on the issue, so the same problem is
  // reported once, not every six hours.
  const comments = await gh(fetch, token, 'GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  let last = null;
  for (const t of [issue.body ?? '', ...comments.map((c) => c.body ?? '')]) {
    const m = SIGNATURE.exec(t);
    if (m) last = m[1];
  }
  if (last === result.signature) return 'unchanged';
  await gh(fetch, token, 'POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: `@${owner} What is wrong has changed.\n\n${body}\n\n${marker}` });
  return 'updated';
}

// --- main -------------------------------------------------------------------

export async function main(env = process.env, fetch = globalThis.fetch, log = console) {
  const summary = (text) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text + '\n'); };
  if (!env.OFFSITE_BACKUP_BUCKET) {
    log.log('::notice::Off-site backup check is not set up yet: set the OFFSITE_BACKUP_BUCKET variable and the B2_MONITOR_KEY_ID and B2_MONITOR_KEY secrets (docs/BACKUPS.md).');
    return 0;
  }
  const repo = env.GITHUB_REPOSITORY;
  const owner = repo.split('/')[0];
  const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : '';

  let result;
  try {
    if (!env.B2_MONITOR_KEY_ID || !env.B2_MONITOR_KEY) throw new Error('The B2_MONITOR_KEY_ID or B2_MONITOR_KEY secret is missing.');
    const files = await listBucket({ keyId: env.B2_MONITOR_KEY_ID, key: env.B2_MONITOR_KEY, bucket: env.OFFSITE_BACKUP_BUCKET, fetch });
    result = assess(files);
  } catch (err) {
    // A monitor that cannot see the bucket is itself an alert.
    result = { problems: [{ code: 'monitor-error', text: `The check could not read the bucket: ${err.message}` }], facts: [], signature: 'monitor-error' };
  }
  const body = report(result, runUrl);
  log.log(body);
  summary(body);

  let action;
  try {
    action = await syncIssue({ result, body, repo, owner, token: env.GITHUB_TOKEN, fetch });
  } catch (err) {
    log.log(`::error::Could not open or update the alert issue: ${err.message}`);
    return 1;
  }
  log.log(`Alert issue: ${action}.`);
  if (result.problems.length === 0) return 0;
  if (action === 'unchanged') {
    log.log('::warning::The off-site backups still need attention; the open issue already says so.');
    return 0;
  }
  log.log(`::error::The off-site backups need attention: ${result.problems.map((p) => p.code).join(', ')}.`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then((code) => process.exit(code), (err) => { console.error(err); process.exit(1); });
}
