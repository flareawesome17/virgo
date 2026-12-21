# Backups

Production's Postgres (`virgo_prod` in the `virgo-postgres` container on the
production host) is dumped on that host, copied to a locked Backblaze B2
bucket twice a day, and restored from that bucket into a throwaway database
every week to prove the copies work. A GitHub workflow watches the bucket and
opens an issue when either stops ([alerts](#4-turn-on-alerts)).

The media buckets (avatars and covers; album photos and films) replicate
into one locked copy bucket, which a daily job keeps complete and clears of
deleted work within about 31 days; see [Media copy](#media-copy).

## What exists, where, for how long

| Copy | Made by | Where | Kept |
| --- | --- | --- | --- |
| Nightly `pg_dumpall`, gzipped (`virgo-postgres-yyyyMMdd-HHmm.sql.gz`) | `\JarvisSendBackups` task, 03:00 | `C:\VirgoProduction\backups\nightly\` | 14 days on the host |
| Pre-deploy `pg_dump -Fc` (`virgo-prod-before-<tag>-<stamp>.dump`) | the release poller, before every deploy | `C:\VirgoProduction\backups\` | see [AUTOMATIC_DEPLOYMENT.md](AUTOMATIC_DEPLOYMENT.md) |
| Off-site copies of both | `Virgo Offsite Backup` task, 03:30 and 15:30 | B2 bucket, `nightly/` and `pre-deploy/` | locked 30 days, then deleted by the bucket's lifecycle rule (default 90 days) |
| Locked copy of both media buckets | Backblaze Cloud Replication, as files arrive (existing files in a daily pass at 08:00 Manila) | B2 bucket `virgo-media-copy-…` | locked 30 days from each file's original upload; a copy whose original was deleted is hidden by the `Virgo Media Copy Check` task (10:30 daily) and deleted 30 days later |
| Taildrop copies | `\JarvisSendBackups` | the office PC | by hand |
| Run records (`upload-<UTC>.json`, `drill-<UTC>.json`) | both tasks, after every run that succeeds | B2 bucket, `heartbeat/` | as the off-site copies |

The off-site bucket is the only copy that survives the production host being
lost, encrypted by ransomware, or wiped by someone with its password. Its
**Object Lock in compliance mode** means that for 30 days after upload no one
can delete or overwrite a copy: not the backup key, not a stolen key, not the
Backblaze account owner. The backup scripts never delete anything remote.

## One-time setup

### 1. Create the bucket (Backblaze web console)

Sign in at backblaze.com with the account that owns the media buckets.

1. **Buckets > Create a Bucket**
   - Name: `virgo-db-backups-` plus something of your own (bucket names are
     global).
   - Files in Bucket are: **Private**.
   - Default Encryption: **Enable** (SSE-B2).
   - Object Lock: **Enable**. This can only be chosen now, never later.
2. On the new bucket, **Object Lock > Edit**: default retention policy
   **Compliance**, **30 days**. Compliance cannot be shortened or removed
   for files already uploaded, so do not pick a longer period than you are
   willing to pay storage for (a dump is about 3.5 MB; 30 days of both kinds
   is well under 1 GB).
3. On the bucket, **Lifecycle Settings > Use custom lifecycle rules**: for
   all files, hide after **90** days and delete **1** day after hiding.
   Files still under lock are not deleted early.
4. **Application Keys > Add a New Application Key**
   - Name: `virgo-db-backups-writer`
   - Allow access to Bucket(s): **only the new bucket**
   - Type of Access: **Read and Write**
   - File name prefix and duration: leave empty.

   Backblaze shows the `applicationKey` once. Leave that page open and do the
   next step straight away; do not paste the key anywhere else (chat, email,
   a note).

### 2. Store the key on the production host

The scripts are in the production worker zip of every release from this
change on; extracting it over `C:\VirgoProduction` (as in
[AUTOMATIC_DEPLOYMENT.md](AUTOMATIC_DEPLOYMENT.md#install-without-enabling))
installs them. Or copy `deployment\windows\offsite-backup.ps1`,
`set-offsite-backup-key.ps1`, `register-offsite-backup-tasks.ps1` and
`scripts\Virgo.Offsite.psm1` into the same places under `C:\VirgoProduction`.

Run this **as the account the release poller runs as** (the one signed in to
Docker Desktop), either at the console or over `ssh -t demi-server`:

```powershell
cd C:\VirgoProduction
powershell -NoProfile -ExecutionPolicy Bypass -File .\set-offsite-backup-key.ps1
```

It asks for the keyID and, in a masked prompt, the applicationKey. It checks
the key with Backblaze and refuses to store it unless the key:

- is restricted to exactly one bucket, with no file-name prefix;
- can list, read and write files;
- cannot manage keys or delete buckets;
- (when the key can read bucket settings) points at a private bucket with
  Object Lock in compliance mode for at least 7 days.

The key is stored with Windows DPAPI at `secrets\offsite-b2.dpapi`, which
only that Windows account on that machine can decrypt. Running the script
again replaces it; `-Clear` removes it.

### 3. Run once by hand, then schedule

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\offsite-backup.ps1
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\offsite-backup.ps1 -Drill
```

Both should end with exit code 0, the first saying every dump is in the
bucket, the second that the drill passed. Then register the tasks:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\register-offsite-backup-tasks.ps1
```

Like the release poller, the tasks run only while that account is signed in,
because Docker Desktop needs the session. `-RunWhetherLoggedOn` asks for the
account's Windows password and registers them to run regardless.
`-Unregister` removes both tasks.

### 4. Turn on alerts

A scheduled GitHub workflow, `.github/workflows/offsite-backup-check.yml`,
reads the bucket from outside every six hours with a **read-only** key. It
needs a second key, so the alarm never holds a key that can write.

In the Backblaze console, **Application Keys** → **Add a New Application
Key**:

- **Name:** `virgo-db-backups-monitor`
- **Allow access to Bucket(s):** the backup bucket only
- **Type of Access:** Read Only
- **File name prefix:** leave empty

Then, on your own PC, in this repository's folder with `gh` signed in, store
the bucket name and the key. Each `gh secret set` prompts for the value, so
paste the keyID and then the applicationKey there, never into a chat or a
file:

```powershell
gh variable set OFFSITE_BACKUP_BUCKET --body "virgo-db-backups-<your suffix>"
```

```powershell
gh secret set B2_MONITOR_KEY_ID
```

```powershell
gh secret set B2_MONITOR_KEY
```

Once the workflow is on main, run it once by hand and check it passes:

```powershell
gh workflow run offsite-backup-check.yml
```

What it checks, and when it fires:

| Check | Fires when | Which means |
| --- | --- | --- |
| Newest nightly dump in `nightly/` | made more than 30 hours ago | the 03:00 dump stopped, or nothing has reached the bucket since |
| Newest `heartbeat/upload-*` | older than 26 hours | two upload runs in a row failed or did not run (one failure is retried at the next run and does not fire) |
| Newest `heartbeat/drill-*` | older than 8 days | the Sunday drill failed or did not run |
| The bucket itself | the key is refused, or is for another bucket | the monitor key expired, was deleted, or is wrong |

Because it looks from outside, it also fires when the host is off, when no
one signed in after a Windows Update restart (the tasks only run in a
signed-in session), or when the host's own key has expired.

When something is wrong it opens an issue labelled `offsite-backups` that
mentions the repository owner, so GitHub emails them. If what is wrong
changes, it comments; when everything is healthy again, it comments and
closes the issue. The run itself fails only when it opened or updated the
issue, so one problem means one email, not one every six hours. Until
`OFFSITE_BACKUP_BUCKET` is set, every run passes with a "not set up yet"
notice.

To silence it while you fix something: `gh workflow disable offsite-backup-check.yml`,
and `enable` afterwards.

## Checking it

- `C:\VirgoProduction\backups\offsite-status.json` holds the last upload,
  the last drill and the last media copy check: `ok`, when, the newest dump,
  the drill's row counts, and the media file counts.
- `C:\VirgoProduction\logs\offsite-backup.log` has every run.
- `Get-ScheduledTaskInfo -TaskName 'Virgo Offsite Backup'` shows the last run
  time and result (0 is success).
- In the Backblaze console the bucket's `nightly/` folder should gain a file
  every day, and `heartbeat/` two `upload-` records a day and a `drill-`
  record a week.
- The **Off-site backup check** workflow's latest run summary lists the
  newest dump, upload and drill as the bucket sees them.

An open `offsite-backups` issue means something is wrong; the log and the
status file say what.

How the upload behaves:

- It copies only files at least 1 KB and at least 2 minutes old, so a dump
  that is still being written is picked up by the next run.
- `--immutable` makes rclone refuse to replace a copy in the bucket that
  differs from the host's. That is reported as a failure, never fixed by
  overwriting.
- After copying, `rclone check` compares every host dump with the bucket by
  SHA-1.
- A newest nightly dump more than 36 hours old is logged as a warning: the
  03:00 dump has probably stopped. (The GitHub check alerts on it from 30
  hours.)
- Only once both copies and both checks have passed does it write its
  `heartbeat/upload-<UTC>.json` record. Failing to write the record fails
  the run.
- rclone runs from a pinned `rclone/rclone` image; nothing is installed on
  the host. The key reaches the container through the environment, never a
  command line.

How the drill behaves: it downloads the newest `nightly/` dump **from the
bucket**, restores it into a `postgres:17-alpine` container with no network,
then fails if psql reported any `ERROR`, if `virgo_prod` has fewer than 100
migrations, no users or no files, or if users fell by more than half since the
last passing drill. A drill that passes writes `heartbeat/drill-<UTC>.json`
with its row counts. The container and the download are always removed.

## Restoring

Restoring replaces production data. Decide first which copy you need: the
pre-deploy dump from just before a bad release, or the newest nightly dump.
Every step below stops the services that write to the database first.

### From a pre-deploy dump (one database, custom format)

These are `pg_dump -Fc` of `virgo_prod` only. Put the chosen file's name in
`$dump`:

```powershell
cd C:\VirgoProduction
$dump = 'virgo-prod-before-v1.20.86-20261216-064745.dump'
docker compose -f docker-compose.prod.yml stop api web dashboard media
docker cp ".\backups\$dump" virgo-postgres:/tmp/restore.dump
docker exec virgo-postgres pg_restore -U virgo -d virgo_prod --clean --if-exists --no-owner /tmp/restore.dump
docker exec virgo-postgres rm /tmp/restore.dump
docker compose -f docker-compose.prod.yml start api web dashboard media
```

Expect no `ERROR` lines.

### From a nightly dump (`pg_dumpall`, plain SQL)

These hold every database on the server, including `CREATE DATABASE
virgo_prod` and the `virgo` role. The role's password in the dump is the one
it had that night: if `POSTGRES_PASSWORD` was rotated since, set it back
after restoring.

```powershell
cd C:\VirgoProduction
$dump = 'virgo-postgres-20261218-0300.sql.gz'
docker compose -f docker-compose.prod.yml stop api web dashboard media
docker exec virgo-postgres psql -U virgo -d postgres -c "DROP DATABASE virgo_prod WITH (FORCE)"
docker cp ".\backups\nightly\$dump" virgo-postgres:/tmp/restore.sql.gz
docker exec virgo-postgres sh -c "gunzip -c /tmp/restore.sql.gz | psql -U virgo -d postgres -q -X 2>&1 | grep ERROR"
docker exec virgo-postgres rm /tmp/restore.sql.gz
docker compose -f docker-compose.prod.yml start api web dashboard media
```

The only expected error is `role "virgo" already exists`. Anything else means
the restore is incomplete; restore again from another dump.

### When the host's copies are gone

Download the dump from the Backblaze console (bucket > `nightly/` or
`pre-deploy/` > the file > Download), signed in with the Backblaze account.
The key on the host cannot help if the host itself is lost: DPAPI ties it to
that machine. Put the file in `C:\VirgoProduction\backups\` (or `nightly\`)
on the new host, then follow the matching steps above.

To test a nightly dump anywhere without touching production, put it in
`<folder>\virgo-db-backups\nightly\` and run the drill against that folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\offsite-backup.ps1 -Drill -RootPath $env:TEMP\drill-root -TestDirectory C:\path\to\folder
```

## Media copy

Both media buckets, the public one (`B2_BUCKET_NAME`: avatars, covers,
showcase web copies) and the private one (`B2_MEDIA_BUCKET_NAME`: everything
in albums), replicate into **one** locked copy bucket. Their file names never
overlap (the API picks the bucket from the name), so one copy holds both.

What protects what:

- **Object Lock, compliance mode, 30 days.** No one can delete or overwrite a
  copy for 30 days after the *original* upload. Backblaze counts the lock from
  the source file's upload time, so files that were already older than 30 days
  when replication started arrive unlocked.
- **Replication never copies a delete.** A file the API deletes, or that
  someone deletes with a stolen API key, stays in the copy.
- **The cleaner key cannot delete.** The daily check hides copies whose
  original is gone; the copy bucket's lifecycle rule deletes hidden copies 30
  days later. So deleted work leaves the backup within about 31 days, as the
  privacy policy says, and a mistaken or malicious delete can be undone for 30
  days. A stolen cleaner key can only hide (undoable) or add versions.
- **A brake.** The check refuses to hide more than 20% of the copy in one run
  (with a floor of 50 files), which is what a wiped source looks like. The
  alert also flags any run that hid more than 100 files and more than 5%.

### Setting it up

**1. Create the copy bucket** (Backblaze console, **Buckets** > **Create a
Bucket**):

- **Name:** `virgo-media-copy-<something unguessable>`
- **Files in Bucket are:** Private
- **Default Encryption:** Enable
- **Object Lock:** Enable (only possible now, at creation)

Then on the new bucket:

- **Object Lock** > **Default retention policy:** Compliance, 30 days.
- **Lifecycle Settings:** **Keep prior versions for this number of days: 30**.
  This deletes a copy 30 days after the check hides it, and an old version 30
  days after a newer one replaces it.

**2. Replicate both buckets into it** (**Replication** > **Replicate Your
Data**, once per source):

- **Source:** the public media bucket, then (second rule) `virgo-prod-media`.
- **Destination:** this account, the copy bucket.
- The console creates the keys replication needs. Do not delete or change
  them, or replication fails.

New uploads replicate within minutes. Files that already exist are copied in
Backblaze's daily pass at midnight UTC (08:00 Manila); with about 100 GB this
should take one pass, but give it until the next day. Note that a bucket that
is a replication source can no longer be given Object Lock.

**3. Make the cleaner key with the b2 CLI.** Backblaze's console cannot make
a key without `deleteFiles`, so use its command-line tool on your own PC
(`pip install b2`, or `b2-windows.exe` from the Backblaze B2 command-line
tool's GitHub releases). Sign in with a key that can create keys (your master
application key works); the CLI prompts for it:

```powershell
b2 account authorize
```

```powershell
b2 key create --bucket virgo-media-copy-<suffix> virgo-media-copy-cleaner listBuckets,listFiles,writeFiles,readBucketRetentions
```

It prints the keyID and the applicationKey once. Then sign the CLI out so the
master key is not left on the PC:

```powershell
b2 account clear
```

**4. Store it on the production host**, as the poller account, and paste the
two values into the prompts (never into a chat or a file):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\VirgoProduction\set-offsite-backup-key.ps1 -Media
```

It refuses a key that can delete, change the lock or reach another bucket,
and checks the bucket is private and locked in compliance mode.

**5. Run the check once, after the first replication pass.** It reads the
source buckets with the API's own key from `C:\VirgoProduction\.env`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\VirgoProduction\offsite-backup.ps1 -Media
```

It should end saying every source file older than 48 hours is in the copy.
Then register the tasks again; this time it adds `Virgo Media Copy Check`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\VirgoProduction\register-offsite-backup-tasks.ps1
```

**6. Turn on its alerts**, on your PC in this repository's folder:

```powershell
gh variable set OFFSITE_MEDIA_COPY --body "virgo-media-copy-<suffix>"
```

The GitHub check then also fires when the media check has not passed for 50
hours (replication behind, or the task not running) and when a run hid an
unusual number of copies.

### When a media check fails

- **Missing from the copy:** a source file more than 48 hours old is not in
  the copy, or differs in size. The log lists up to ten names. Look at the
  file in the source bucket (Upload/Download > the file > info): its
  replication status says `failed` when Backblaze gave up; uploading the file
  again is Backblaze's fix. Check both replication rules still exist.
- **Refusing to hide:** more than the brake allows looks like a wiped source.
  Look at the source buckets first. If the deletions are real (a large
  account deletion), run the check once with the exact number it gives:

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\VirgoProduction\offsite-backup.ps1 -Media -AllowLargeCleanup <number>
  ```

### Restoring media

**Undo a hide** (the check hid copies that should have stayed): within 30 days,
delete the hide marker. In the console: the copy bucket > Upload/Download >
**Show hidden files** > the file > delete the hide marker. With the b2 CLI,
signed in with a key that can delete:

```powershell
b2 file unhide b2://virgo-media-copy-<suffix>/<file name>
```

**Put files back into production.** Copy them from the copy bucket into the
bucket they belong in: avatars (`users/<id>/avatar/…`), covers and showcase
web copies go to the public bucket, everything else to `virgo-prod-media`
(`StorageConfig.bucketForKey` in the API decides). With the b2 CLI, signed in
with a key that can read the copy and write the target, a folder at a time:

```powershell
b2 sync b2://virgo-media-copy-<suffix>/users/<id>/ b2://virgo-prod-media/users/<id>/
```

`b2 sync` copies inside Backblaze, without downloading. Restored files are
new uploads, so they replicate back to the copy as new versions. The
database rows (`user_files`, albums) have to exist for the app to show them,
so restore the database first if it was lost too.

## What this does not cover

- **Overwrites.** A file replaced at the source (the photo editor's Save,
  HEIC conversion, or someone with the API key) replaces the copy's current
  version too. The previous version stays in the copy for 30 days.
- **Very new files.** A file deleted at the source before it replicated
  (usually minutes) was never copied.
- **Another region.** The copy is in the same Backblaze account and region as
  production. Backblaze only replicates across regions to a second account.
- **n8n.** Its nightly dump stays on the host and the office PC only.
- **Instant alerts.** The GitHub check runs every six hours and tolerates one
  failed upload, so a problem can take up to about a day to be reported.
  Its email depends on your GitHub notification settings for @mentions.
- **Point-in-time recovery.** The newest copy can be up to about 24 hours old
  (up to 12 more before it reaches the bucket). WAL archiving would close
  that gap.
