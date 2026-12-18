$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

# Tests for scripts\Virgo.Offsite.psm1. Docker is replaced by a fake adapter
# that records each command and plays rclone and psql back; nothing here
# touches the network. Run: powershell -File deployment\windows\tests\Offsite.Tests.ps1

$modulePath = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\Virgo.Offsite.psm1'
Import-Module $modulePath -Force

$script:Passed = 0
$script:Failed = 0

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

function Invoke-Test([string]$Name, [scriptblock]$Test) {
  try {
    & $Test
    $script:Passed++
    Write-Host "PASS $Name" -ForegroundColor Green
  } catch {
    $script:Failed++
    Write-Host "FAIL $Name - $($_.Exception.Message)" -ForegroundColor Red
  }
}

function New-TestRoot {
  $root = Join-Path ([System.IO.Path]::GetTempPath()) ('virgo-offsite-test-' + [guid]::NewGuid().ToString('N'))
  foreach ($d in @('backups\nightly', 'logs')) { [System.IO.Directory]::CreateDirectory((Join-Path $root $d)) | Out-Null }
  $root
}

function Remove-TestRoot([string]$Root) {
  if ($Root -and (Test-Path -LiteralPath $Root)) { Remove-Item -LiteralPath $Root -Recurse -Force }
}

function Add-Dump([string]$Root, [string]$Name, [int]$AgeHours = 1) {
  $path = Join-Path $Root $Name
  [System.IO.File]::WriteAllBytes($path, (New-Object byte[] 4096))
  (Get-Item -LiteralPath $path).LastWriteTime = (Get-Date).AddHours(-$AgeHours)
}

# A fake docker. Behaviour: a hashtable of switches the test sets.
function New-FakeAdapter([hashtable]$Behaviour = @{}) {
  $trace = New-Object System.Collections.Generic.List[string]
  $envSeen = New-Object System.Collections.Generic.List[string]
  $state = @{ Trace = $trace; EnvSeen = $envSeen; Behaviour = $Behaviour; Beats = (New-Object System.Collections.Generic.List[object]) }
  $run = {
    param([string]$FilePath, [string[]]$Arguments)
    $line = $FilePath + ' ' + ($Arguments -join ' ')
    $state.Trace.Add($line)
    $b = $state.Behaviour
    $ok = { param($out) [pscustomobject]@{ ExitCode = 0; Output = @($out) } }
    $fail = { param($code, $out) [pscustomobject]@{ ExitCode = $code; Output = @($out) } }
    if ($Arguments[0] -eq 'run' -and $Arguments -contains '--rm') {
      foreach ($name in @('RCLONE_CONFIG_OFFSITE_TYPE', 'RCLONE_CONFIG_OFFSITE_ACCOUNT', 'RCLONE_CONFIG_OFFSITE_KEY')) {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($value) { $state.EnvSeen.Add("$name=$value") }
      }
      $verb = $Arguments[[array]::IndexOf($Arguments, ($Arguments | Where-Object { $_ -like 'rclone/rclone*' })) + 1]
      switch ($verb) {
        'copy' { if ($b.CopyFails) { return & $fail 6 'NOTICE: Failed to copy: immutable file modified' } ; return & $ok 'INFO : Copied (new)' }
        'check' { if ($b.CheckFails) { return & $fail 1 'ERROR : 1 differences found' } ; return & $ok '0 differences found' }
        'lsf' { if ($b.ListFails) { return & $fail 1 'listing failed' } ; return & $ok @($b.Listing) }
        'copyto' {
          $beat = @($Arguments | Where-Object { $_ -like '*:/beat:ro' })
          if ($beat.Count -gt 0) {
            if ($b.HeartbeatFails) { return & $fail 7 'ERROR : heartbeat upload failed' }
            $hostDir = $beat[0].Substring(0, $beat[0].Length - ':/beat:ro'.Length)
            $source = $Arguments[-6]
            $state.Beats.Add([pscustomobject]@{ Target = $Arguments[-5]; Body = (Get-Content -LiteralPath (Join-Path $hostDir ($source.Split('/')[-1])) -Raw | ConvertFrom-Json) })
            return & $ok ''
          }
          if ($b.DownloadFails) { return & $fail 3 'download failed' }
          $mount = @($Arguments | Where-Object { $_ -like '*:/drill' })[0]
          $hostDir = $mount.Substring(0, $mount.Length - ':/drill'.Length)
          $target = $Arguments[-2]
          [System.IO.File]::WriteAllBytes((Join-Path $hostDir ($target.Split('/')[-1])), (New-Object byte[] 2048))
          return & $ok ''
        }
      }
      return & $ok ''
    }
    if ($Arguments[0] -eq 'run' -and $Arguments -contains '-d') { return & $ok 'container-id' }
    if ($Arguments[0] -eq 'exec' -and $Arguments -contains 'pg_isready') { return & $ok '' }
    if ($Arguments[0] -eq 'exec' -and $Arguments -contains 'sh') {
      $errors = if ($b.RestoreErrors) { $b.RestoreErrors } else { 0 }
      return & $ok @("psql-exit=0", "errors=$errors")
    }
    if ($Arguments[0] -eq 'exec' -and $Arguments -contains 'psql') {
      if ($b.QueryFails) { return & $fail 2 'database "virgo_prod" does not exist' }
      $users = if ($b.ContainsKey('Users')) { $b.Users } else { 25 }
      return & $ok @("users=$users", 'albums=69', 'user_files=10935', 'migrations=140')
    }
    & $ok ''
  }.GetNewClosure()
  [pscustomobject]@{ Adapter = [pscustomobject]@{ Run = $run }; State = $state }
}

function Get-Status([string]$Root) { Get-Content -LiteralPath (Join-Path $Root 'backups\offsite-status.json') -Raw | ConvertFrom-Json }

# --- key scope ----------------------------------------------------------------

$goodCaps = @('listBuckets', 'listFiles', 'readFiles', 'writeFiles', 'deleteFiles', 'readBucketRetentions', 'readFileRetentions', 'writeFileRetentions')

Invoke-Test 'a read-write key restricted to one bucket is accepted (v3 shape)' {
  $scope = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = @([pscustomobject]@{ id = 'b1'; name = 'virgo-db-backups-x' }); capabilities = $goodCaps; namePrefix = $null })
  Assert-True ($scope.Problems.Count -eq 0) "unexpected problems: $($scope.Problems -join '; ')"
  Assert-True ($scope.Bucket -eq 'virgo-db-backups-x') 'the bucket name must come from the key'
  Assert-True $scope.CanReadLock 'listBuckets + readBucketRetentions means the lock can be checked'
}

Invoke-Test 'the v2 shape (bucketName) is understood' {
  $scope = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ bucketId = 'b1'; bucketName = 'virgo-db-backups-x'; capabilities = $goodCaps; namePrefix = $null })
  Assert-True ($scope.Problems.Count -eq 0) "unexpected problems: $($scope.Problems -join '; ')"
  Assert-True ($scope.Bucket -eq 'virgo-db-backups-x') 'bucketName must be read'
}

Invoke-Test 'an account-wide key is refused' {
  $scope = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = $null; capabilities = $goodCaps; namePrefix = $null })
  Assert-True (($scope.Problems -join ' ') -like '*exactly one bucket*every bucket*') "got: $($scope.Problems -join '; ')"
}

Invoke-Test 'a read-only key and a key-managing key are refused' {
  $readOnly = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = @([pscustomobject]@{ name = 'b' }); capabilities = @('listFiles', 'readFiles'); namePrefix = $null })
  Assert-True (($readOnly.Problems -join ' ') -like "*'writeFiles'*") 'a key that cannot write must be refused'
  $admin = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = @([pscustomobject]@{ name = 'b' }); capabilities = $goodCaps + @('writeKeys', 'deleteBuckets'); namePrefix = $null })
  Assert-True (($admin.Problems -join ' ') -like "*writeKeys*deleteBuckets*") "got: $($admin.Problems -join '; ')"
}

Invoke-Test 'a console-made Read and Write key (with bypassGovernance) is accepted' {
  $console = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = @([pscustomobject]@{ name = 'b' }); capabilities = $goodCaps + @('bypassGovernance', 'writeBucketRetentions', 'shareFiles'); namePrefix = $null })
  Assert-True ($console.Problems.Count -eq 0) "got: $($console.Problems -join '; ')"
  Assert-True $console.CanChangeLock 'writeBucketRetentions must be flagged for the warning'
}

Invoke-Test 'a key limited to a file prefix is refused' {
  $scope = Test-VirgoOffsiteKeyScope ([pscustomobject]@{ buckets = @([pscustomobject]@{ name = 'b' }); capabilities = $goodCaps; namePrefix = 'nightly/' })
  Assert-True (($scope.Problems -join ' ') -like '*prefix*') "got: $($scope.Problems -join '; ')"
}

# --- bucket lock --------------------------------------------------------------

function New-Lock($Enabled, $Mode, $Duration, $Unit) {
  [pscustomobject]@{ isClientAuthorizedToRead = $true; value = [pscustomobject]@{ isFileLockEnabled = $Enabled; defaultRetention = [pscustomobject]@{ mode = $Mode; period = [pscustomobject]@{ duration = $Duration; unit = $Unit } } } }
}

Invoke-Test 'compliance mode for 30 days passes the lock check' {
  Assert-True ($null -eq (Test-VirgoOffsiteBucketLock (New-Lock $true 'compliance' 30 'days'))) 'a 30-day compliance lock must pass'
  Assert-True ($null -eq (Test-VirgoOffsiteBucketLock (New-Lock $true 'compliance' 1 'years'))) 'a one-year lock must pass'
}

Invoke-Test 'no lock, governance mode, or a short lock fails the lock check' {
  Assert-True ((Test-VirgoOffsiteBucketLock (New-Lock $false $null 0 $null)) -like '*not enabled*') 'a bucket without Object Lock must fail'
  Assert-True ((Test-VirgoOffsiteBucketLock (New-Lock $true 'governance' 30 'days')) -like '*Compliance*') 'governance mode can be bypassed and must fail'
  Assert-True ((Test-VirgoOffsiteBucketLock (New-Lock $true 'compliance' 2 'days')) -like '*2 day*') 'two days is too short'
  Assert-True ((Test-VirgoOffsiteBucketLock ([pscustomobject]@{ isClientAuthorizedToRead = $false; value = $null })) -like '*could not be checked*') 'an unreadable lock must say so'
}

# --- upload -------------------------------------------------------------------

Invoke-Test 'upload copies nightly and pre-deploy dumps, checks both, and records success' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $fake = New-FakeAdapter
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 0) "expected exit 0, got $code"
    $trace = @($fake.State.Trace)
    Assert-True (@($trace | Where-Object { $_ -like '* copy /data/nightly /remote/virgo-db-backups/nightly *--immutable*' }).Count -eq 1) 'nightly dumps must be copied with --immutable'
    Assert-True (@($trace | Where-Object { $_ -like '* copy /data /remote/virgo-db-backups/pre-deploy *--max-depth 1*' }).Count -eq 1) 'pre-deploy dumps must be copied from the top folder only'
    Assert-True (@($trace | Where-Object { $_ -like '* check *--one-way --checksum*' }).Count -eq 2) 'both copies must be verified'
    Assert-True (@($trace | Where-Object { $_ -like '*:/data:ro *' }).Count -eq 4) 'the backups folder must be mounted read-only'
    Assert-True (@($trace | Where-Object { $_ -match '\b(delete|purge|sync|move|deletefile)\b' }).Count -eq 0) 'nothing may ever delete from the bucket'
    $status = Get-Status $root
    Assert-True ($status.upload.ok -and $status.upload.newestNightly -eq 'virgo-postgres-20261218-0300.sql.gz') 'success must be recorded with the newest dump'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'upload fails when there is no nightly dump' {
  $root = New-TestRoot
  try {
    $fake = New-FakeAdapter
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 1) 'no dumps must fail'
    Assert-True (@($fake.State.Trace).Count -eq 0) 'nothing must run'
    Assert-True ((Get-Status $root).upload.message -like '*JarvisSendBackups*') 'the message must point at the nightly task'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'upload warns when the newest nightly dump is stale but still copies' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261210-0300.sql.gz' -AgeHours 200
    $fake = New-FakeAdapter
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 0) 'a stale dump still uploads'
    Assert-True ((Get-Content (Join-Path $root 'logs\offsite-backup.log') -Raw) -like '*WARN*more than 36 hours old*') 'staleness must be logged'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'a refused copy or a failed check fails the upload' {
  foreach ($b in @(@{ CopyFails = $true }, @{ CheckFails = $true })) {
    $root = New-TestRoot
    try {
      Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
      $fake = New-FakeAdapter $b
      $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
      Assert-True ($code -eq 1) "expected failure for $($b.Keys)"
      Assert-True (-not (Get-Status $root).upload.ok) 'failure must be recorded'
    } finally { Remove-TestRoot $root }
  }
}

Invoke-Test 'the B2 key reaches rclone through the environment, never the command line, and is cleared after' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $context = Get-VirgoOffsiteContext $root
    Save-VirgoOffsiteKey -Context $context -KeyId 'key-id-123' -ApplicationKey (ConvertTo-SecureString 'app-key-secret-456' -AsPlainText -Force) -Bucket 'virgo-db-backups-x'
    Assert-True (-not ((Get-Content $context.KeyPath -Raw) -like '*secret*')) 'the key file must not hold the key in plain text'
    $fake = New-FakeAdapter
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter
    Assert-True ($code -eq 0) "expected exit 0, got $code"
    $trace = @($fake.State.Trace) -join "`n"
    Assert-True (-not ($trace -like '*app-key-secret-456*') -and -not ($trace -like '*key-id-123*')) 'the key must never be on a command line'
    Assert-True ($trace -like '*-e RCLONE_CONFIG_OFFSITE_KEY *') 'the key must be passed by name'
    Assert-True ($trace -like '* offsite:virgo-db-backups-x/nightly *') 'the bucket must come from the stored key'
    Assert-True (@($fake.State.EnvSeen) -contains 'RCLONE_CONFIG_OFFSITE_KEY=app-key-secret-456') 'the container must see the key'
    Assert-True ([string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable('RCLONE_CONFIG_OFFSITE_KEY', 'Process'))) 'the key must leave the environment afterwards'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'upload without a stored key fails and says how to fix it' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter (New-FakeAdapter).Adapter
    Assert-True ($code -eq 1) 'no key must fail'
    Assert-True ((Get-Status $root).upload.message -like '*set-offsite-backup-key.ps1*') 'the message must name the setup script'
  } finally { Remove-TestRoot $root }
}

# --- drill --------------------------------------------------------------------

Invoke-Test 'drill judgement: a clean restore passes, empty or failed ones do not' {
  $good = [pscustomobject]@{ users = 25; albums = 69; user_files = 10935; migrations = 140 }
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 0 -Counts $good -Previous $null).Count -eq 0) 'a clean restore must pass'
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 3 -ErrorCount 0 -Counts $good -Previous $null) -join ' ' -like '*psql exited*') 'a psql failure must fail'
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 2 -Counts $good -Previous $null) -join ' ' -like '*2 error*') 'errors must fail'
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 0 -Counts $null -Previous $null) -join ' ' -like '*could not be queried*') 'a missing database must fail'
  $empty = [pscustomobject]@{ users = 0; albums = 0; user_files = 0; migrations = 12 }
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 0 -Counts $empty -Previous $null).Count -eq 3) 'an empty database must fail three ways'
  $drop = [pscustomobject]@{ users = 10; albums = 69; user_files = 10935; migrations = 140 }
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 0 -Counts $drop -Previous $good) -join ' ' -like '*fell from 25*') 'losing more than half the users since the last drill must fail'
  Assert-True (@(Test-VirgoDrillResult -PsqlExit 0 -ErrorCount 0 -Counts $drop -Previous $null).Count -eq 0) 'without a previous drill there is nothing to compare'
}

Invoke-Test 'drill restores the newest bucket dump in an offline container and always removes it' {
  $root = New-TestRoot
  try {
    $fake = New-FakeAdapter @{ Listing = @('virgo-postgres-20261216-0300.sql.gz', 'virgo-postgres-20261218-0300.sql.gz', 'notes.txt', 'virgo-postgres-20261217-0300.sql.gz') }
    $code = Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 0) "expected exit 0, got $code"
    $trace = @($fake.State.Trace)
    Assert-True (@($trace | Where-Object { $_ -like '* copyto */nightly/virgo-postgres-20261218-0300.sql.gz *' }).Count -eq 1) 'the newest dump must be downloaded'
    Assert-True (@($trace | Where-Object { $_ -like 'docker run -d --name virgo-restore-drill --network none *postgres:17-alpine' }).Count -eq 1) 'the drill database must have no network'
    Assert-True ($trace[-1] -eq 'docker rm -f virgo-restore-drill') 'the container must be removed at the end'
    Assert-True (-not (Test-Path (Join-Path $root 'backups\drill'))) 'the downloaded dump must be deleted'
    $status = Get-Status $root
    Assert-True ($status.drill.ok -and $status.drill.counts.users -eq 25) 'success and counts must be recorded'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'a failed drill is recorded and still cleans up' {
  foreach ($b in @(@{ Listing = @() }, @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); DownloadFails = $true }, @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); RestoreErrors = 4 }, @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); QueryFails = $true })) {
    $root = New-TestRoot
    try {
      $fake = New-FakeAdapter $b
      $code = Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
      Assert-True ($code -eq 1) "expected failure for $($b.Keys -join ',')"
      Assert-True (-not (Get-Status $root).drill.ok) 'failure must be recorded'
      Assert-True (@($fake.State.Trace)[-1] -eq 'docker rm -f virgo-restore-drill') 'the container must be removed even on failure'
      Assert-True (-not (Test-Path (Join-Path $root 'backups\drill'))) 'the download folder must be removed even on failure'
    } finally { Remove-TestRoot $root }
  }
}

Invoke-Test 'a drill compares against the last passing drill' {
  $root = New-TestRoot
  try {
    $listing = @{ Listing = @('virgo-postgres-20261218-0300.sql.gz') }
    Assert-True ((Invoke-VirgoRestoreDrill -RootPath $root -Adapter (New-FakeAdapter $listing).Adapter -TestDirectory (Join-Path $root 'remote')) -eq 0) 'first drill must pass'
    $shrunk = @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); Users = 3 }
    Assert-True ((Invoke-VirgoRestoreDrill -RootPath $root -Adapter (New-FakeAdapter $shrunk).Adapter -TestDirectory (Join-Path $root 'remote')) -eq 1) 'a collapse in users must fail'
    Assert-True ((Get-Status $root).drill.message -like '*fell from 25*') 'the reason must be recorded'
  } finally { Remove-TestRoot $root }
}

# --- heartbeats ---------------------------------------------------------------

Invoke-Test 'a successful upload leaves one heartbeat in the bucket, after the checks' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $fake = New-FakeAdapter
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 0) "expected exit 0, got $code"
    $beats = $fake.State.Beats.ToArray()
    Assert-True ($beats.Count -eq 1) "expected one heartbeat, got $($beats.Count)"
    Assert-True ($beats[0].Target -match '^/remote/virgo-db-backups/heartbeat/upload-\d{8}T\d{6}Z\.json$') "unexpected name: $($beats[0].Target)"
    Assert-True ($beats[0].Body.kind -eq 'upload' -and $beats[0].Body.newestNightly -eq 'virgo-postgres-20261218-0300.sql.gz') 'the record must say what was uploaded'
    Assert-True ($beats[0].Body.finishedAt -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$') "finishedAt must be UTC: $($beats[0].Body.finishedAt)"
    $trace = @($fake.State.Trace)
    $lastCheck = [array]::FindLastIndex([string[]]$trace, [Predicate[string]]{ param($t) $t -like '* check *' })
    $beatAt = [array]::FindIndex([string[]]$trace, [Predicate[string]]{ param($t) $t -like '*/beat:ro*' })
    Assert-True ($beatAt -gt $lastCheck) 'the heartbeat must only be sent once every check passed'
    Assert-True (-not (Test-Path (Join-Path $root 'backups\heartbeat'))) 'the local heartbeat folder must be removed'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'a failed upload sends no heartbeat, and a failed heartbeat fails the upload' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $fake = New-FakeAdapter @{ CheckFails = $true }
    [void](Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote'))
    Assert-True ($fake.State.Beats.Count -eq 0) 'a failed run must not report in'
    $fake = New-FakeAdapter @{ HeartbeatFails = $true }
    $code = Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')
    Assert-True ($code -eq 1) 'a heartbeat that cannot be recorded must fail the run'
    Assert-True ((Get-Status $root).upload.message -like '*Recording the upload*') "got: $((Get-Status $root).upload.message)"
    Assert-True (-not (Test-Path (Join-Path $root 'backups\heartbeat'))) 'the local heartbeat folder must be removed on failure too'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'a passing drill leaves a heartbeat with its counts; a failing one does not' {
  $root = New-TestRoot
  try {
    $fake = New-FakeAdapter @{ Listing = @('virgo-postgres-20261218-0300.sql.gz') }
    Assert-True ((Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')) -eq 0) 'the drill must pass'
    $beats = $fake.State.Beats.ToArray()
    Assert-True ($beats.Count -eq 1 -and $beats[0].Target -match '/heartbeat/drill-\d{8}T\d{6}Z\.json$') 'one drill heartbeat expected'
    Assert-True ($beats[0].Body.dump -eq 'virgo-postgres-20261218-0300.sql.gz' -and $beats[0].Body.counts.users -eq 25) 'the record must carry the dump and counts'
    $fake = New-FakeAdapter @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); RestoreErrors = 2 }
    Assert-True ((Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')) -eq 1) 'the drill must fail'
    Assert-True ($fake.State.Beats.Count -eq 0) 'a failed drill must not report in'
    $fake = New-FakeAdapter @{ Listing = @('virgo-postgres-20261218-0300.sql.gz'); HeartbeatFails = $true }
    Assert-True ((Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote')) -eq 1) 'an unrecorded drill must fail'
    Assert-True (@($fake.State.Trace)[-1] -eq 'docker rm -f virgo-restore-drill') 'cleanup must still run'
  } finally { Remove-TestRoot $root }
}

Invoke-Test 'upload and drill status live side by side' {
  $root = New-TestRoot
  try {
    Add-Dump $root 'backups\nightly\virgo-postgres-20261218-0300.sql.gz'
    $fake = New-FakeAdapter @{ Listing = @('virgo-postgres-20261218-0300.sql.gz') }
    [void](Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote'))
    [void](Invoke-VirgoRestoreDrill -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote'))
    [void](Invoke-VirgoOffsiteUpload -RootPath $root -Adapter $fake.Adapter -TestDirectory (Join-Path $root 'remote'))
    $status = Get-Status $root
    Assert-True ($status.upload.ok -and $status.drill.ok) 'a later upload must keep the drill result'
  } finally { Remove-TestRoot $root }
}

Write-Host "`n$($script:Passed) passed, $($script:Failed) failed"
if ($script:Failed -gt 0) { exit 1 }
