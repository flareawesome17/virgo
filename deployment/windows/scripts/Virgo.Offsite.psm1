Set-StrictMode -Version 2.0

# Off-site copies of the production database, and the weekly proof that they
# restore.
#
# The host already writes two kinds of dump into <root>\backups:
#   - nightly\virgo-postgres-<yyyyMMdd-HHmm>.sql.gz, a gzipped pg_dumpall made
#     at 03:00 by the JarvisSendBackups task, kept 14 days on the host;
#   - virgo-prod-before-<tag>-<stamp>.dump, the pg_dump -Fc the deploy worker
#     takes before every release.
# Both live on the same disk as the database. This module copies them to a
# Backblaze B2 bucket that has Object Lock in compliance mode, so for its
# retention period nobody (not this host, not a stolen key, not the account
# owner) can delete or overwrite them. Nothing here ever deletes a remote
# file; the bucket's lifecycle rule expires old ones.
#
# rclone runs from a pinned image, so nothing is installed on the host. The
# key never appears on a command line: it is put into this process's
# environment and handed to the container by name only.

$script:RcloneImage = 'rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134'
# The same image production runs, so a restore that works here works there.
$script:PostgresImage = 'postgres:17-alpine'
$script:DrillContainer = 'virgo-restore-drill'
$script:NightlyPattern = 'virgo-postgres-*.sql.gz'
$script:PreDeployPattern = 'virgo-prod-before-*.dump'

# Capabilities the off-site key must have, and must not. bypassGovernance and
# writeBucketRetentions are not refused: Backblaze's web console may not offer
# a key without them, bypassGovernance does nothing against compliance mode
# (which set-offsite-backup-key.ps1 checks for), and writeBucketRetentions can
# weaken the lock only for future uploads, never for a file already locked.
$script:RequiredCapabilities = @('listFiles', 'readFiles', 'writeFiles')
$script:RefusedCapabilities = @('writeKeys', 'deleteKeys', 'deleteBuckets')

# The media copy's cleaner key hides copies whose original is gone; the copy
# bucket's lifecycle rule deletes them 30 days later. Hiding needs only
# writeFiles. It must not be able to delete (a stolen key could otherwise erase
# every copy older than the lock), nor weaken the lock or the replication.
# Backblaze's console cannot make such a key; docs/BACKUPS.md uses the b2 CLI.
$script:MediaRequiredCapabilities = @('listBuckets', 'listFiles', 'writeFiles', 'readBucketRetentions')
$script:MediaRefusedCapabilities = @('deleteFiles', 'writeKeys', 'deleteKeys', 'deleteBuckets', 'writeBuckets', 'writeBucketRetentions', 'writeFileRetentions', 'bypassGovernance', 'writeBucketReplications')
# A source file younger than this may not have reached the copy yet: new
# uploads replicate within minutes, existing ones in Backblaze's daily pass.
$script:MediaGraceHours = 48
# Hiding more than this share of the copy in one run is refused: it looks like
# a wiped source, not users deleting things.
$script:MediaCleanupBrake = 0.2
$script:MediaCleanupFloor = 50

function Get-VirgoOffsiteContext {
  param([Parameter(Mandatory = $true)][string]$RootPath)
  $root = [System.IO.Path]::GetFullPath($RootPath)
  [pscustomobject]@{
    Root = $root
    BackupsPath = Join-Path $root 'backups'
    NightlyPath = Join-Path $root 'backups\nightly'
    DrillPath = Join-Path $root 'backups\drill'
    HeartbeatPath = Join-Path $root 'backups\heartbeat'
    MediaListsPath = Join-Path $root 'backups\media-lists'
    MediaKeyPath = Join-Path $root 'secrets\media-replica-b2.dpapi'
    EnvPath = Join-Path $root '.env'
    LogsPath = Join-Path $root 'logs'
    LogPath = Join-Path $root 'logs\offsite-backup.log'
    StatusPath = Join-Path $root 'backups\offsite-status.json'
    KeyPath = Join-Path $root 'secrets\offsite-b2.dpapi'
  }
}

function Write-VirgoOffsiteLog {
  param($Context, [string]$Message, [string]$Level = 'INFO')
  $line = '{0} [{1}] {2}' -f (Get-Date).ToString('s'), $Level, $Message
  if (-not (Test-Path -LiteralPath $Context.LogsPath)) { [System.IO.Directory]::CreateDirectory($Context.LogsPath) | Out-Null }
  [System.IO.File]::AppendAllText($Context.LogPath, $line + [Environment]::NewLine)
  Write-Host $line
}

# Runs a program and returns its exit code and combined output. Tests replace
# this with a fake; everything that touches docker goes through it.
function Invoke-VirgoOffsiteProcess {
  param([Parameter(Mandatory = $true)][string]$FilePath, [string[]]$Arguments = @())
  # Under 'Stop', PowerShell 5.1 turns a native program's stderr into a
  # terminating error before the exit code can be read; rclone and psql both
  # report progress on stderr.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $FilePath @Arguments 2>&1 | ForEach-Object { "$_" }
    [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = @($output) }
  } finally {
    $ErrorActionPreference = $previous
  }
}

function Get-VirgoOffsiteAdapter {
  [pscustomobject]@{
    Run = { param([string]$FilePath, [string[]]$Arguments) Invoke-VirgoOffsiteProcess -FilePath $FilePath -Arguments $Arguments }
  }
}

# --- the key -----------------------------------------------------------------

# Checks a B2 authorization's `allowed` block (b2_authorize_account, v3 or v2
# shape). Returns the reasons the key is unfit; an empty list means it may be
# stored.
function Test-VirgoOffsiteKeyScope {
  param([Parameter(Mandatory = $true)]$Allowed, [switch]$Media)
  $required = if ($Media) { $script:MediaRequiredCapabilities } else { $script:RequiredCapabilities }
  $refusedList = if ($Media) { $script:MediaRefusedCapabilities } else { $script:RefusedCapabilities }
  $what = if ($Media) { 'the media copy bucket' } else { 'the backup bucket' }
  $role = if ($Media) { 'the media copy cleaner' } else { 'a backup uploader' }
  $howTo = if ($Media) { 'Create it with the b2 CLI as docs/BACKUPS.md shows.' } else { "Create it with 'Read and Write' access." }
  $problems = New-Object System.Collections.Generic.List[string]
  $buckets = @()
  if ($Allowed.PSObject.Properties['buckets'] -and $null -ne $Allowed.buckets) {
    $buckets = @($Allowed.buckets | Where-Object { $_ -and $_.name })
  } elseif ($Allowed.PSObject.Properties['bucketName'] -and $Allowed.bucketName) {
    $buckets = @([pscustomobject]@{ id = $Allowed.bucketId; name = $Allowed.bucketName })
  }
  if ($buckets.Count -ne 1) {
    $problems.Add("The key must be restricted to exactly one bucket ($what). This one can reach " + $(if ($buckets.Count -eq 0) { 'every bucket' } else { "$($buckets.Count) buckets" }) + '.')
  }
  if ($Allowed.PSObject.Properties['namePrefix'] -and $Allowed.namePrefix) {
    $problems.Add("The key is limited to the file prefix '$($Allowed.namePrefix)'. Create it without a prefix.")
  }
  $capabilities = @($Allowed.capabilities)
  foreach ($needed in $required) {
    if ($capabilities -notcontains $needed) { $problems.Add("The key is missing the '$needed' capability. $howTo") }
  }
  foreach ($refused in $refusedList) {
    if ($capabilities -contains $refused) { $problems.Add("The key has '$refused', which $role must not have.") }
  }
  [pscustomobject]@{
    Problems = @($problems)
    Bucket = $(if ($buckets.Count -eq 1) { $buckets[0].name } else { $null })
    CanDelete = ($capabilities -contains 'deleteFiles')
    CanChangeLock = ($capabilities -contains 'writeBucketRetentions')
    CanReadLock = ($capabilities -contains 'listBuckets' -and $capabilities -contains 'readBucketRetentions')
  }
}

# Checks a bucket's Object Lock settings (b2_list_buckets fileLockConfiguration).
function Test-VirgoOffsiteBucketLock {
  param($FileLockConfiguration, [int]$MinimumDays = 7)
  if ($null -eq $FileLockConfiguration -or -not $FileLockConfiguration.isClientAuthorizedToRead) {
    return 'The key cannot read the bucket''s Object Lock settings, so they could not be checked.'
  }
  $value = $FileLockConfiguration.value
  if (-not $value -or -not $value.isFileLockEnabled) { return 'Object Lock is not enabled on the bucket. It can only be turned on when the bucket is created.' }
  $retention = $value.defaultRetention
  if (-not $retention -or $retention.mode -ne 'compliance') { return 'The bucket''s default retention must be Compliance mode.' }
  $days = [int]$retention.period.duration
  switch ($retention.period.unit) { 'years' { $days = $days * 365 } 'days' { } default { $days = 0 } }
  if ($days -lt $MinimumDays) { return "The bucket keeps files locked for $days day(s); use at least $MinimumDays (30 recommended)." }
  return $null
}

function Save-VirgoOffsiteKey {
  param($Context, [Parameter(Mandatory = $true)][string]$KeyId, [Parameter(Mandatory = $true)][System.Security.SecureString]$ApplicationKey, [Parameter(Mandatory = $true)][string]$Bucket, [string]$Path)
  if (-not $Path) { $Path = $Context.KeyPath }
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ApplicationKey)
  try {
    $json = [pscustomobject]@{ keyId = $KeyId; applicationKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer); bucket = $Bucket } | ConvertTo-Json -Compress
    $ciphertext = ConvertTo-SecureString -String $json -AsPlainText -Force | ConvertFrom-SecureString
  } finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    $json = $null
  }
  $directory = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $directory -PathType Container)) { [System.IO.Directory]::CreateDirectory($directory) | Out-Null }
  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  & icacls.exe $directory '/inheritance:r' '/grant:r' "$identity`:(OI)(CI)F" 'SYSTEM:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not restrict the secrets directory ACL.' }
  $temp = Join-Path $directory ('.offsite-b2.' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    [System.IO.File]::WriteAllText($temp, $ciphertext + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
    & icacls.exe $temp '/inheritance:r' '/grant:r' "$identity`:F" 'SYSTEM:F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict the key file ACL.' }
    if (Test-Path -LiteralPath $Path) { [System.IO.File]::Replace($temp, $Path, [NullString]::Value, $true) }
    else { [System.IO.File]::Move($temp, $Path) }
  } finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
  }
}

function Read-VirgoOffsiteKey {
  param($Context, [switch]$Media)
  $path = if ($Media) { $Context.MediaKeyPath } else { $Context.KeyPath }
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    if ($Media) { throw "No media copy key at $path. Run set-offsite-backup-key.ps1 -Media as this Windows account first." }
    throw "No off-site key at $path. Run set-offsite-backup-key.ps1 as this Windows account first."
  }
  $secure = (Get-Content -LiteralPath $path -Raw).Trim() | ConvertTo-SecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) | ConvertFrom-Json }
  finally { if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) } }
}

# --- the remote ----------------------------------------------------------------

# Where rclone writes, and what it needs to get there. -TestDirectory swaps B2
# for a plain folder so the whole flow can be exercised without a bucket.
function Get-VirgoOffsiteRemote {
  param($Context, [string]$TestDirectory)
  if ($TestDirectory) {
    return [pscustomobject]@{
      Root = '/remote/virgo-db-backups'
      Environment = [ordered]@{ RCLONE_CONFIG_OFFSITE_TYPE = 'local' }
      Mounts = @('-v', ('{0}:/remote' -f [System.IO.Path]::GetFullPath($TestDirectory)))
      Bucket = 'virgo-db-backups (test folder)'
    }
  }
  $key = Read-VirgoOffsiteKey $Context
  [pscustomobject]@{
    Root = 'offsite:' + $key.bucket
    Environment = [ordered]@{
      RCLONE_CONFIG_OFFSITE_TYPE = 'b2'
      RCLONE_CONFIG_OFFSITE_ACCOUNT = $key.keyId
      RCLONE_CONFIG_OFFSITE_KEY = $key.applicationKey
    }
    Mounts = @()
    Bucket = $key.bucket
  }
}

# Runs one rclone command in the pinned image. The remote's settings go into
# this process's environment for the length of the call and reach the
# container by name (`-e NAME`), so no secret is ever on a command line.
function Invoke-VirgoRclone {
  param($Adapter, $Remote, [string[]]$Volumes = @(), [Parameter(Mandatory = $true)][string[]]$Arguments)
  $dockerArgs = New-Object System.Collections.Generic.List[string]
  foreach ($a in @('run', '--rm')) { $dockerArgs.Add($a) }
  foreach ($name in $Remote.Environment.Keys) { $dockerArgs.Add('-e'); $dockerArgs.Add($name) }
  foreach ($v in @($Remote.Mounts) + @($Volumes)) { $dockerArgs.Add($v) }
  $dockerArgs.Add($script:RcloneImage)
  foreach ($a in $Arguments) { $dockerArgs.Add($a) }
  $saved = @{}
  try {
    foreach ($name in $Remote.Environment.Keys) {
      $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
      [Environment]::SetEnvironmentVariable($name, [string]$Remote.Environment[$name], 'Process')
    }
    & $Adapter.Run 'docker' $dockerArgs.ToArray()
  } finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
  }
}

# --- status --------------------------------------------------------------------

function Update-VirgoOffsiteStatus {
  param($Context, [Parameter(Mandatory = $true)][ValidateSet('upload', 'drill', 'media')][string]$Section, [Parameter(Mandatory = $true)]$Value)
  $status = [ordered]@{}
  if (Test-Path -LiteralPath $Context.StatusPath -PathType Leaf) {
    try {
      $existing = Get-Content -LiteralPath $Context.StatusPath -Raw | ConvertFrom-Json
      foreach ($p in $existing.PSObject.Properties) { $status[$p.Name] = $p.Value }
    } catch { }
  }
  $status[$Section] = $Value
  $json = ($status | ConvertTo-Json -Depth 6) + [Environment]::NewLine
  $temp = $Context.StatusPath + '.tmp'
  # The status file is a report, not the result: failing to write it is
  # logged, and never turns a good backup into a failed one or the reverse.
  try {
    [System.IO.File]::WriteAllText($temp, $json, (New-Object System.Text.UTF8Encoding($false)))
    # [NullString]::Value, not $null: PowerShell hands .NET an empty string
    # for $null, which File.Replace rejects as an illegal path.
    if (Test-Path -LiteralPath $Context.StatusPath) { [System.IO.File]::Replace($temp, $Context.StatusPath, [NullString]::Value, $true) }
    else { [System.IO.File]::Move($temp, $Context.StatusPath) }
  } catch {
    Write-VirgoOffsiteLog $Context "Could not write $($Context.StatusPath): $($_.Exception.Message)" 'WARN'
  } finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
}

function Get-VirgoOffsiteStatus {
  param($Context)
  if (-not (Test-Path -LiteralPath $Context.StatusPath -PathType Leaf)) { return $null }
  try { Get-Content -LiteralPath $Context.StatusPath -Raw | ConvertFrom-Json } catch { $null }
}

# --- heartbeats ----------------------------------------------------------------

# After a run succeeds, a small JSON record goes into the bucket's heartbeat/
# folder under a name no other run uses (upload-<UTC stamp>.json,
# drill-<UTC stamp>.json). The scheduled GitHub check reads these from B2, so
# it notices a failed run, a task that stopped running, a host that is off or
# was never signed in after a reboot, and an expired key: anything that stops
# the records arriving. Failing to send one fails the run, so the host log and
# the alert always agree.
function Send-VirgoOffsiteHeartbeat {
  param($Context, $Adapter, $Remote, [Parameter(Mandatory = $true)][ValidateSet('upload', 'drill', 'media')][string]$Kind, [Parameter(Mandatory = $true)]$Record, [string]$NameSuffix = '')
  $now = (Get-Date).ToUniversalTime()
  $name = '{0}-{1}{2}.json' -f $Kind, $now.ToString('yyyyMMddTHHmmssZ'), $NameSuffix
  $body = [ordered]@{ kind = $Kind; finishedAt = $now.ToString('yyyy-MM-ddTHH:mm:ssZ') }
  foreach ($k in $Record.Keys) { $body[$k] = $Record[$k] }
  if (Test-Path -LiteralPath $Context.HeartbeatPath) { Remove-Item -LiteralPath $Context.HeartbeatPath -Recurse -Force }
  [System.IO.Directory]::CreateDirectory($Context.HeartbeatPath) | Out-Null
  try {
    [System.IO.File]::WriteAllText((Join-Path $Context.HeartbeatPath $name), (($body | ConvertTo-Json -Depth 6) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
    $sent = Invoke-VirgoRclone -Adapter $Adapter -Remote $Remote -Volumes @('-v', ('{0}:/beat:ro' -f $Context.HeartbeatPath)) -Arguments @('copyto', ('/beat/' + $name), ($Remote.Root + '/heartbeat/' + $name), '--retries', '5', '--low-level-retries', '20')
    if ($sent.ExitCode -ne 0) { throw "Recording the $Kind in the bucket failed (rclone exit $($sent.ExitCode)): $(@($sent.Output | Select-Object -Last 3) -join ' ')" }
  } finally {
    Remove-Item -LiteralPath $Context.HeartbeatPath -Recurse -Force -ErrorAction SilentlyContinue
  }
  $name
}

# --- upload --------------------------------------------------------------------

# The two copies: nightly dumps into nightly/, pre-deploy dumps into
# pre-deploy/. --immutable makes rclone refuse, rather than replace, a remote
# file that differs from the local one; --checksum compares by SHA-1, which B2
# stores; --min-age keeps a dump that is still being written out of the run.
function Get-VirgoOffsiteCopyPlan {
  param($Remote)
  $common = @('--immutable', '--checksum', '--min-size', '1k', '--min-age', '2m', '--retries', '5', '--low-level-retries', '20', '--stats-one-line', '-v')
  @(
    [pscustomobject]@{
      Name = 'nightly'
      Local = '/data/nightly'
      Remote = $Remote.Root + '/nightly'
      Filter = @('--include', $script:NightlyPattern)
      Common = $common
    },
    [pscustomobject]@{
      Name = 'pre-deploy'
      Local = '/data'
      Remote = $Remote.Root + '/pre-deploy'
      Filter = @('--max-depth', '1', '--include', $script:PreDeployPattern)
      Common = $common
    }
  )
}

function Invoke-VirgoOffsiteUpload {
  param([Parameter(Mandatory = $true)][string]$RootPath, $Adapter, [string]$TestDirectory)
  if (-not $Adapter) { $Adapter = Get-VirgoOffsiteAdapter }
  $context = Get-VirgoOffsiteContext $RootPath
  $started = Get-Date
  try {
    $remote = Get-VirgoOffsiteRemote $context -TestDirectory $TestDirectory
    $nightly = @(Get-ChildItem -LiteralPath $context.NightlyPath -File -Filter $script:NightlyPattern -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
    if ($nightly.Count -eq 0) { throw "No nightly dumps in $($context.NightlyPath); is the JarvisSendBackups task running?" }
    $newest = $nightly[0]
    if ($newest.LastWriteTime -lt $started.AddHours(-36)) {
      Write-VirgoOffsiteLog $context "The newest nightly dump, $($newest.Name), is more than 36 hours old; the 03:00 dump may have stopped." 'WARN'
    }
    $volume = @('-v', ('{0}:/data:ro' -f $context.BackupsPath))
    foreach ($copy in Get-VirgoOffsiteCopyPlan $remote) {
      $result = Invoke-VirgoRclone -Adapter $Adapter -Remote $remote -Volumes $volume -Arguments (@('copy', $copy.Local, $copy.Remote) + $copy.Filter + $copy.Common)
      foreach ($line in @($result.Output | Select-Object -Last 15)) { if ($line) { Write-VirgoOffsiteLog $context "rclone $($copy.Name): $line" } }
      if ($result.ExitCode -ne 0) { throw "Copying the $($copy.Name) dumps failed (rclone exit $($result.ExitCode))." }
      # A second, independent pass: every local dump must now be in the bucket
      # with the same SHA-1.
      $check = Invoke-VirgoRclone -Adapter $Adapter -Remote $remote -Volumes $volume -Arguments (@('check', $copy.Local, $copy.Remote, '--one-way', '--checksum') + $copy.Filter + @('--min-size', '1k', '--min-age', '2m'))
      if ($check.ExitCode -ne 0) {
        foreach ($line in @($check.Output | Select-Object -Last 10)) { if ($line) { Write-VirgoOffsiteLog $context "rclone check $($copy.Name): $line" 'ERROR' } }
        throw "The $($copy.Name) dumps in the bucket do not match the host's (rclone check exit $($check.ExitCode))."
      }
    }
    Send-VirgoOffsiteHeartbeat $context $Adapter $remote 'upload' ([ordered]@{ newestNightly = $newest.Name }) | Out-Null
    $message = "Every dump is in $($remote.Bucket); newest nightly $($newest.Name)."
    Write-VirgoOffsiteLog $context $message
    Update-VirgoOffsiteStatus $context 'upload' ([ordered]@{ ok = $true; at = (Get-Date).ToString('o'); newestNightly = $newest.Name; message = $message })
    return 0
  } catch {
    $message = $_.Exception.Message
    Write-VirgoOffsiteLog $context "Off-site upload FAILED: $message" 'ERROR'
    Update-VirgoOffsiteStatus $context 'upload' ([ordered]@{ ok = $false; at = (Get-Date).ToString('o'); message = $message })
    return 1
  }
}

# --- restore drill -------------------------------------------------------------

# Judges a drill's results. Returns the reasons it failed; empty means it
# passed. The floors are deliberately low: they catch an empty or truncated
# dump, not ordinary churn.
function Test-VirgoDrillResult {
  param([int]$PsqlExit, [int]$ErrorCount, $Counts, $Previous)
  $problems = New-Object System.Collections.Generic.List[string]
  if ($PsqlExit -ne 0) { $problems.Add("psql exited with $PsqlExit.") }
  if ($ErrorCount -gt 0) { $problems.Add("The restore printed $ErrorCount error(s).") }
  if ($null -eq $Counts) { $problems.Add('virgo_prod could not be queried after the restore.'); return @($problems) }
  if ([int]$Counts.migrations -lt 100) { $problems.Add("Only $($Counts.migrations) migrations were restored.") }
  if ([int]$Counts.users -lt 1) { $problems.Add('No users were restored.') }
  if ([int]$Counts.user_files -lt 1) { $problems.Add('No files were restored.') }
  if ($Previous -and $Previous.PSObject.Properties['users'] -and [int]$Previous.users -gt 0 -and [int]$Counts.users -lt [Math]::Floor([int]$Previous.users / 2)) {
    $problems.Add("Users fell from $($Previous.users) at the last drill to $($Counts.users).")
  }
  @($problems)
}

function Invoke-VirgoRestoreDrill {
  param([Parameter(Mandatory = $true)][string]$RootPath, $Adapter, [string]$TestDirectory)
  if (-not $Adapter) { $Adapter = Get-VirgoOffsiteAdapter }
  $context = Get-VirgoOffsiteContext $RootPath
  $previous = $null
  $status = Get-VirgoOffsiteStatus $context
  if ($status -and $status.PSObject.Properties['drill'] -and $status.drill.ok -and $status.drill.PSObject.Properties['counts']) { $previous = $status.drill.counts }
  $dump = $null
  try {
    $remote = Get-VirgoOffsiteRemote $context -TestDirectory $TestDirectory
    # The newest nightly dump, from the bucket rather than the local disk: the
    # point is to prove the off-site copy restores.
    $list = Invoke-VirgoRclone -Adapter $Adapter -Remote $remote -Arguments @('lsf', ($remote.Root + '/nightly'), '--files-only', '--include', $script:NightlyPattern)
    if ($list.ExitCode -ne 0) { throw "Listing the bucket failed (rclone exit $($list.ExitCode)): $(@($list.Output) -join ' ')" }
    $dump = @($list.Output | Where-Object { $_ -match '^virgo-postgres-\d{8}-\d{4}\.sql\.gz$' } | Sort-Object -Descending | Select-Object -First 1)
    if (-not $dump) { throw 'The bucket holds no nightly dumps.' }
    $dump = [string]$dump[0]

    if (Test-Path -LiteralPath $context.DrillPath) { Remove-Item -LiteralPath $context.DrillPath -Recurse -Force }
    [System.IO.Directory]::CreateDirectory($context.DrillPath) | Out-Null
    $get = Invoke-VirgoRclone -Adapter $Adapter -Remote $remote -Volumes @('-v', ('{0}:/drill' -f $context.DrillPath)) -Arguments @('copyto', ($remote.Root + '/nightly/' + $dump), ('/drill/' + $dump), '--checksum')
    $local = Join-Path $context.DrillPath $dump
    if ($get.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $local -PathType Leaf)) { throw "Downloading $dump from the bucket failed (rclone exit $($get.ExitCode))." }
    Write-VirgoOffsiteLog $context "Downloaded $dump ($((Get-Item -LiteralPath $local).Length) bytes) from $($remote.Bucket)."

    # A throwaway server with no network, a random password, and a name no
    # production container uses.
    & $Adapter.Run 'docker' @('rm', '-f', $script:DrillContainer) | Out-Null
    $password = [guid]::NewGuid().ToString('N')
    $start = & $Adapter.Run 'docker' @('run', '-d', '--name', $script:DrillContainer, '--network', 'none', '-e', 'POSTGRES_USER=drill', '-e', "POSTGRES_PASSWORD=$password", '-e', 'POSTGRES_DB=drill', $script:PostgresImage)
    if ($start.ExitCode -ne 0) { throw "Could not start the drill container: $(@($start.Output) -join ' ')" }
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
      $probe = & $Adapter.Run 'docker' @('exec', $script:DrillContainer, 'pg_isready', '-U', 'drill', '-q')
      if ($probe.ExitCode -eq 0) { $ready = $true } else { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw 'The drill database did not start within a minute.' }
    $copy = & $Adapter.Run 'docker' @('cp', $local, ($script:DrillContainer + ':/tmp/dump.sql.gz'))
    if ($copy.ExitCode -ne 0) { throw "Could not copy the dump into the drill container: $(@($copy.Output) -join ' ')" }

    # No double quotes in this script: PowerShell 5.1 strips them from the
    # arguments it passes to native programs.
    $restore = & $Adapter.Run 'docker' @('exec', $script:DrillContainer, 'sh', '-c', 'gunzip -c /tmp/dump.sql.gz | psql -U drill -d drill -q -X -o /dev/null 2>/tmp/restore-errors.txt; echo psql-exit=$?; echo errors=$(grep -c ERROR /tmp/restore-errors.txt); grep ERROR /tmp/restore-errors.txt | head -5')
    $psqlExit = -1; $errorCount = -1
    foreach ($line in @($restore.Output)) {
      if ($line -match '^psql-exit=(\d+)$') { $psqlExit = [int]$Matches[1] }
      elseif ($line -match '^errors=(\d+)$') { $errorCount = [int]$Matches[1] }
      elseif ($line -match 'ERROR') { Write-VirgoOffsiteLog $context "restore: $line" 'ERROR' }
    }

    $counts = $null
    $query = & $Adapter.Run 'docker' @('exec', $script:DrillContainer, 'psql', '-U', 'drill', '-d', 'virgo_prod', '-AtX', '-F', '=', '-c', "select 'users', count(*) from users union all select 'albums', count(*) from albums union all select 'user_files', count(*) from user_files union all select 'migrations', count(*) from schema_migrations")
    if ($query.ExitCode -eq 0) {
      $counts = [ordered]@{}
      foreach ($line in @($query.Output)) { if ($line -match '^(\w+)=(\d+)$') { $counts[$Matches[1]] = [int]$Matches[2] } }
      $counts = [pscustomobject]$counts
    }
    $problems = @(Test-VirgoDrillResult -PsqlExit $psqlExit -ErrorCount $errorCount -Counts $counts -Previous $previous)
    $summary = if ($counts) { "users $($counts.users), albums $($counts.albums), files $($counts.user_files), migrations $($counts.migrations)" } else { 'no counts' }
    if ($problems.Count -gt 0) { throw ("Restore drill of $dump failed: " + ($problems -join ' ') + " ($summary)") }

    Send-VirgoOffsiteHeartbeat $context $Adapter $remote 'drill' ([ordered]@{ dump = $dump; counts = $counts }) | Out-Null
    $message = "Restore drill passed: $dump restored from $($remote.Bucket) with no errors ($summary)."
    Write-VirgoOffsiteLog $context $message
    Update-VirgoOffsiteStatus $context 'drill' ([ordered]@{ ok = $true; at = (Get-Date).ToString('o'); dump = $dump; counts = $counts; message = $message })
    return 0
  } catch {
    $message = $_.Exception.Message
    Write-VirgoOffsiteLog $context "Restore drill FAILED: $message" 'ERROR'
    Update-VirgoOffsiteStatus $context 'drill' ([ordered]@{ ok = $false; at = (Get-Date).ToString('o'); dump = $dump; message = $message })
    return 1
  } finally {
    & $Adapter.Run 'docker' @('rm', '-f', $script:DrillContainer) | Out-Null
    if (Test-Path -LiteralPath $context.DrillPath) { Remove-Item -LiteralPath $context.DrillPath -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

# --- media copy ----------------------------------------------------------------

# Backblaze replicates both media buckets (avatars and covers; album files)
# into one locked copy bucket, but never replicates a delete. This job keeps
# the copy honest in both directions:
#   - every source file older than two days must be in the copy, at the same
#     size, or replication has broken;
#   - a copy whose original is gone is hidden, and the copy bucket's lifecycle
#     rule deletes it 30 days later, so deleted work leaves the backup within
#     about 31 days as the privacy policy says, with 30 days to undo a mistake.
# It never deletes: its key cannot. It reads the sources with the API's own key
# from .env, and reports through a heartbeat in the database backup bucket,
# which the GitHub check reads.

function Read-VirgoOffsiteEnv {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Production environment file not found: $Path" }
  $values = @{}
  foreach ($line in ([System.IO.File]::ReadAllText($Path) -split "`r?`n")) {
    if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
    $index = $line.IndexOf('=')
    $name = $line.Substring(0, $index).Trim()
    if ($name) { $values[$name] = $line.Substring($index + 1).Trim().Trim('"') }
  }
  $values
}

function Get-VirgoMediaRemotes {
  param($Context, [string]$TestDirectory)
  $envValues = Read-VirgoOffsiteEnv $Context.EnvPath
  $public = $envValues['B2_BUCKET_NAME']
  $media = $envValues['B2_MEDIA_BUCKET_NAME']
  if (-not $public) { throw "B2_BUCKET_NAME is missing from $($Context.EnvPath)." }
  $names = @($public)
  if ($media -and $media -ne $public) { $names += $media }
  if ($TestDirectory) {
    return [pscustomobject]@{
      Environment = [ordered]@{ RCLONE_CONFIG_SRC_TYPE = 'local'; RCLONE_CONFIG_REPLICA_TYPE = 'local' }
      Mounts = @('-v', ('{0}:/remote' -f [System.IO.Path]::GetFullPath($TestDirectory)))
      Sources = @($names | ForEach-Object { '/remote/' + $_ })
      Replica = '/remote/virgo-media-replica'
      ReplicaBucket = 'virgo-media-replica (test folder)'
    }
  }
  if (-not $envValues['B2_KEY_ID'] -or -not $envValues['B2_APPLICATION_KEY']) { throw "B2_KEY_ID or B2_APPLICATION_KEY is missing from $($Context.EnvPath)." }
  $key = Read-VirgoOffsiteKey $Context -Media
  [pscustomobject]@{
    Environment = [ordered]@{
      RCLONE_CONFIG_SRC_TYPE = 'b2'
      RCLONE_CONFIG_SRC_ACCOUNT = $envValues['B2_KEY_ID']
      RCLONE_CONFIG_SRC_KEY = $envValues['B2_APPLICATION_KEY']
      RCLONE_CONFIG_REPLICA_TYPE = 'b2'
      RCLONE_CONFIG_REPLICA_ACCOUNT = $key.keyId
      RCLONE_CONFIG_REPLICA_KEY = $key.applicationKey
    }
    Mounts = @()
    Sources = @($names | ForEach-Object { 'src:' + $_ })
    Replica = 'replica:' + $key.bucket
    ReplicaBucket = $key.bucket
  }
}

# Every current (not hidden) file under a remote: name -> size and time.
# Ordinal keys: B2 names are case-sensitive, PowerShell hashtables are not.
function Get-VirgoMediaListing {
  param($Adapter, $Remotes, [Parameter(Mandatory = $true)][string]$Root)
  $result = Invoke-VirgoRclone -Adapter $Adapter -Remote $Remotes -Arguments @('lsf', $Root, '-R', '--files-only', '--fast-list', '--format', 'pst', '--separator', "`t", '-q')
  if ($result.ExitCode -ne 0) { throw "Listing $Root failed (rclone exit $($result.ExitCode)): $(@($result.Output | Select-Object -Last 3) -join ' ')" }
  $map = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
  foreach ($line in @($result.Output)) {
    $parts = "$line" -split "`t"
    if ($parts.Count -ne 3) { continue }
    $time = [datetime]::ParseExact($parts[2], 'yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture, ([Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal))
    $map[$parts[0]] = [pscustomobject]@{ Size = [long]$parts[1]; Time = $time }
  }
  , $map
}

function Invoke-VirgoMediaReplicaCheck {
  param([Parameter(Mandatory = $true)][string]$RootPath, $Adapter, [string]$TestDirectory, [int]$AllowLargeCleanup = -1)
  if (-not $Adapter) { $Adapter = Get-VirgoOffsiteAdapter }
  $context = Get-VirgoOffsiteContext $RootPath
  $started = (Get-Date).ToUniversalTime()
  $savedEncoding = $null
  try {
    # File names come back from rclone as UTF-8; the console default would
    # garble any non-ASCII name, and a garbled name could never be hidden.
    try { $savedEncoding = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { $savedEncoding = $null }
    $remotes = Get-VirgoMediaRemotes $context -TestDirectory $TestDirectory
    # The heartbeat goes to the database backup bucket; fail before any work
    # if its key is missing.
    $offsite = Get-VirgoOffsiteRemote $context -TestDirectory $TestDirectory

    $source = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
    foreach ($root in $remotes.Sources) {
      $listing = Get-VirgoMediaListing $Adapter $remotes $root
      foreach ($name in $listing.Keys) { if (-not $source.ContainsKey($name)) { $source[$name] = $listing[$name] } }
      Write-VirgoOffsiteLog $context "Source $root holds $($listing.Count) file(s)."
    }
    $copy = Get-VirgoMediaListing $Adapter $remotes $remotes.Replica
    Write-VirgoOffsiteLog $context "The copy, $($remotes.ReplicaBucket), holds $($copy.Count) file(s)."

    $cutoff = $started.AddHours(-$script:MediaGraceHours)
    $missing = New-Object System.Collections.Generic.List[string]
    foreach ($name in $source.Keys) {
      $file = $source[$name]
      if ($file.Time -ge $cutoff) { continue }
      if (-not $copy.ContainsKey($name) -or $copy[$name].Size -ne $file.Size) { $missing.Add($name) }
    }
    $orphans = New-Object System.Collections.Generic.List[string]
    foreach ($name in $copy.Keys) { if (-not $source.ContainsKey($name)) { $orphans.Add($name) } }

    $limit = [Math]::Max($script:MediaCleanupFloor, [int][Math]::Floor($copy.Count * $script:MediaCleanupBrake))
    if ($orphans.Count -gt $limit -and $orphans.Count -ne $AllowLargeCleanup) {
      throw "Refusing to hide $($orphans.Count) of the copy's $($copy.Count) files: more than $limit at once looks like a wiped source, not people deleting things. Check the source buckets first. If the deletions are real, run offsite-backup.ps1 -Media -AllowLargeCleanup $($orphans.Count)."
    }
    if ($orphans.Count -gt 0) {
      if (Test-Path -LiteralPath $context.MediaListsPath) { Remove-Item -LiteralPath $context.MediaListsPath -Recurse -Force }
      [System.IO.Directory]::CreateDirectory($context.MediaListsPath) | Out-Null
      [System.IO.File]::WriteAllText((Join-Path $context.MediaListsPath 'hide.txt'), (($orphans -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))
      # On B2, rclone's delete hides (it never passes --b2-hard-delete here,
      # and the key could not delete anyway). --max-delete is a second fence
      # in case the list were ever ignored.
      $hide = Invoke-VirgoRclone -Adapter $Adapter -Remote $remotes -Volumes @('-v', ('{0}:/lists:ro' -f $context.MediaListsPath)) -Arguments @('delete', $remotes.Replica, '--files-from-raw', '/lists/hide.txt', '--max-delete', [string]$orphans.Count, '--retries', '5', '--low-level-retries', '20', '-v')
      foreach ($line in @($hide.Output | Select-Object -Last 5)) { if ($line) { Write-VirgoOffsiteLog $context "rclone hide: $line" } }
      if ($hide.ExitCode -ne 0) { throw "Hiding $($orphans.Count) copies failed (rclone exit $($hide.ExitCode))." }
      Write-VirgoOffsiteLog $context "Hid $($orphans.Count) cop$(if ($orphans.Count -eq 1) { 'y' } else { 'ies' }) whose original was deleted, e.g. $(@($orphans | Select-Object -First 3) -join ', '). Backblaze deletes them in 30 days; until then they can be unhidden."
    }
    if ($missing.Count -gt 0) {
      foreach ($name in @($missing | Select-Object -First 10)) { Write-VirgoOffsiteLog $context "Not in the copy: $name" 'ERROR' }
      throw "$($missing.Count) source file(s) older than $($script:MediaGraceHours) hours are missing from the copy or differ in size. Check the replication rules in Backblaze."
    }

    Send-VirgoOffsiteHeartbeat $context $Adapter $offsite 'media' ([ordered]@{ sourceFiles = $source.Count; copyFiles = $copy.Count; hidden = $orphans.Count }) -NameSuffix ('-hidden-{0}-of-{1}' -f $orphans.Count, $copy.Count) | Out-Null
    $message = "Media copy complete: all $($source.Count) source file(s) older than $($script:MediaGraceHours) hours are in $($remotes.ReplicaBucket); hid $($orphans.Count)."
    Write-VirgoOffsiteLog $context $message
    Update-VirgoOffsiteStatus $context 'media' ([ordered]@{ ok = $true; at = (Get-Date).ToString('o'); sourceFiles = $source.Count; copyFiles = $copy.Count; hidden = $orphans.Count; message = $message })
    return 0
  } catch {
    $message = $_.Exception.Message
    Write-VirgoOffsiteLog $context "Media copy check FAILED: $message" 'ERROR'
    Update-VirgoOffsiteStatus $context 'media' ([ordered]@{ ok = $false; at = (Get-Date).ToString('o'); message = $message })
    return 1
  } finally {
    if ($savedEncoding) { try { [Console]::OutputEncoding = $savedEncoding } catch { } }
    if (Test-Path -LiteralPath $context.MediaListsPath) { Remove-Item -LiteralPath $context.MediaListsPath -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

Export-ModuleMember -Function Invoke-VirgoMediaReplicaCheck, Get-VirgoMediaRemotes, Get-VirgoOffsiteContext,Test-VirgoOffsiteKeyScope, Test-VirgoOffsiteBucketLock, Save-VirgoOffsiteKey, Read-VirgoOffsiteKey, Get-VirgoOffsiteCopyPlan, Get-VirgoOffsiteRemote, Invoke-VirgoRclone, Invoke-VirgoOffsiteUpload, Test-VirgoDrillResult, Invoke-VirgoRestoreDrill, Get-VirgoOffsiteStatus, Get-VirgoOffsiteAdapter
