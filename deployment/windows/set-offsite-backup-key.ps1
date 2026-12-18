# Stores the Backblaze B2 key the off-site backup uses, after checking it is
# fit for the job: restricted to one bucket, able to read, list and write
# files, unable to manage keys or buckets, and (when the key may read it) that
# the bucket is private with an Object Lock in compliance mode, which no key
# can bypass.
#
# Run it as the Windows account the backup tasks run as (the one that owns
# Docker Desktop). It prompts for the key; the application key is typed into a
# masked prompt and never printed. Do not paste it anywhere else.
#
# The key is stored with Windows DPAPI in secrets\offsite-b2.dpapi, readable
# only by this account on this machine.
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [string]$RootPath,
  [switch]$Clear
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RootPath)) { $RootPath = $PSScriptRoot }
Import-Module (Join-Path $PSScriptRoot 'scripts\Virgo.Offsite.psm1') -Force
$context = Get-VirgoOffsiteContext $RootPath

if ($Clear) {
  if ($PSCmdlet.ShouldProcess($context.KeyPath, 'Remove the stored off-site backup key')) {
    if (Test-Path -LiteralPath $context.KeyPath) { Remove-Item -LiteralPath $context.KeyPath -Force }
  }
  return
}

if (-not $PSCmdlet.ShouldProcess($context.KeyPath, 'Check and store a Backblaze B2 key for the off-site database backups')) { return }

# Backblaze accepts TLS 1.2 or newer only.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$keyId = (Read-Host 'B2 keyID (the shorter value)').Trim()
if (-not $keyId) { throw 'keyID cannot be empty.' }
$secure = Read-Host 'B2 applicationKey (masked; shown only once in Backblaze)' -AsSecureString

$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  if (-not $plain) { throw 'applicationKey cannot be empty.' }
  $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${keyId}:$plain"))
  try {
    $auth = Invoke-RestMethod -Uri 'https://api.backblazeb2.com/b2api/v3/b2_authorize_account' -Headers @{ Authorization = "Basic $basic" } -TimeoutSec 30
  } catch {
    throw "Backblaze refused the key. Check the keyID and applicationKey. $($_.Exception.Message)"
  }
  $basic = $null

  $allowed = $auth.apiInfo.storageApi.allowed
  $scope = Test-VirgoOffsiteKeyScope -Allowed $allowed
  if ($scope.Problems.Count -gt 0) {
    $scope.Problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    throw 'This key is not safe or not able to run the backup. Create a new one as docs/BACKUPS.md describes; nothing was stored.'
  }

  $lockProblem = $null
  if ($scope.CanReadLock) {
    try {
      $buckets = Invoke-RestMethod -Method Post -Uri ($auth.apiInfo.storageApi.apiUrl + '/b2api/v3/b2_list_buckets') -Headers @{ Authorization = $auth.authorizationToken } -ContentType 'application/json' -Body (@{ accountId = $auth.accountId; bucketName = $scope.Bucket } | ConvertTo-Json) -TimeoutSec 30
      $bucket = @($buckets.buckets | Where-Object { $_.bucketName -eq $scope.Bucket }) | Select-Object -First 1
      if (-not $bucket) { $lockProblem = "Bucket '$($scope.Bucket)' was not found." }
      else {
        if ($bucket.bucketType -ne 'allPrivate') { throw "Bucket '$($scope.Bucket)' is not private. Make it private before storing backups in it." }
        $lockProblem = Test-VirgoOffsiteBucketLock -FileLockConfiguration $bucket.fileLockConfiguration
      }
    } catch {
      if ($_.Exception.Message -like '*is not private*') { throw }
      $lockProblem = "Could not read the bucket settings: $($_.Exception.Message)"
    }
  } else {
    $lockProblem = 'The key cannot read the bucket''s Object Lock settings, so they could not be checked.'
  }
  if ($lockProblem -and $lockProblem -notlike '*could not be checked*' -and $lockProblem -notlike 'Could not read*') {
    throw "$lockProblem Nothing was stored."
  }

  Save-VirgoOffsiteKey -Context $context -KeyId $keyId -ApplicationKey $secure -Bucket $scope.Bucket
} finally {
  if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
  $plain = $null
}

Write-Host "Key accepted for bucket '$($scope.Bucket)' and stored at $($context.KeyPath)."
if ($lockProblem) {
  Write-Host "Warning: $lockProblem Confirm in Backblaze that the bucket has Object Lock on, in Compliance mode, for 30 days." -ForegroundColor Yellow
} else {
  Write-Host 'Object Lock confirmed: Compliance mode.'
}
if ($scope.CanDelete) {
  Write-Host 'Note: this key can hide files. Locked versions stay restorable until their retention ends.'
}
if ($scope.CanChangeLock) {
  Write-Host 'Note: this key can change the bucket''s default lock for future uploads (never for files already locked). The weekly drill would not notice; check the bucket settings now and then.' -ForegroundColor Yellow
}
Write-Host 'Next: run offsite-backup.ps1 once by hand, then register-offsite-backup-tasks.ps1.'
