[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [string]$RootPath,
  [string]$TaskName = 'Virgo Production Release Poller',
  [int]$IntervalMinutes = 5,
  [switch]$RunWhetherLoggedOn,
  [switch]$Disable,
  [switch]$Unregister,
  # Only lock the production folder down (see Protect-VirgoProductionFolder),
  # without registering the task again. Re-registering would also reset how
  # the task logs on, which is not something to change by accident.
  [switch]$ProtectFolderOnly
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RootPath)) { $RootPath = $PSScriptRoot }
if ($IntervalMinutes -lt 1) { throw 'IntervalMinutes must be at least 1.' }

# Leaves the production folder to SYSTEM, Administrators and the task's own
# account, and nobody else.
#
# Everything sensitive lives here: .env with every production secret, its
# .env.phase2.bak copies, the pg_dump backups (the whole database), and the
# scripts the task runs elevated. They all inherited whatever C:\ hands down,
# which on a default install includes read for every local user — and for a
# script an elevated task runs, write would be worse still. Inheritance is cut
# at the root and on backups\ and logs\, and the broad groups lose any grant
# made on the folder directly. Files below inherit from the folder, so they
# follow.
#
# Safe to run again: each step sets rather than adds. Grants go first, while
# inheritance still applies, so there is no moment when nobody may open the
# folder. secrets\ already has its own narrower list (set-github-token.ps1)
# and is left as it is.
#
# Any other account that needs this folder must be an Administrator, or be
# granted here — after this, ordinary users cannot even list it.
function Protect-VirgoProductionFolder {
  param([Parameter(Mandatory = $true)][string]$Root, [Parameter(Mandatory = $true)][string]$AccountSid)
  $icacls = Join-Path $env:SystemRoot 'System32\icacls.exe'
  # SIDs rather than names, so a non-English Windows means the same thing.
  $grants = @('*S-1-5-18', '*S-1-5-32-544', "*$AccountSid") | ForEach-Object { "${_}:(OI)(CI)F" }
  # Everyone, Authenticated Users, Users.
  $broad = @('*S-1-1-0', '*S-1-5-11', '*S-1-5-32-545')
  $full = [System.IO.Path]::GetFullPath($Root)
  foreach ($path in @($full, (Join-Path $full 'backups'), (Join-Path $full 'logs'))) {
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { [System.IO.Directory]::CreateDirectory($path) | Out-Null }
    foreach ($step in @(
      @(@('/grant:r') + $grants),
      @('/inheritance:r'),
      @(@('/remove:g') + $broad)
    )) {
      # stdout only: under 'Stop', PowerShell 5.1 would turn redirected stderr
      # into an exception before the exit code could be read. icacls prints
      # its own error, and the exit code decides.
      & $icacls $path @step | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "icacls $($step[0]) failed on ${path} (exit $LASTEXITCODE)." }
    }
  }
  & $icacls $full
}

if ($ProtectFolderOnly) {
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  if ($PSCmdlet.ShouldProcess($RootPath, "Restrict to SYSTEM, Administrators and $sid")) {
    Protect-VirgoProductionFolder -Root $RootPath -AccountSid $sid
  }
  return
}

if ($Unregister) {
  if ($PSCmdlet.ShouldProcess($TaskName, 'Unregister Scheduled Task')) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop
  }
  return
}

if ($Disable) {
  if ($PSCmdlet.ShouldProcess($TaskName, 'Disable Scheduled Task')) {
    Disable-ScheduledTask -TaskName $TaskName -ErrorAction Stop | Out-Null
  }
  return
}

$checkScript = Join-Path ([System.IO.Path]::GetFullPath($RootPath)) 'check-release.ps1'
if (-not (Test-Path -LiteralPath $checkScript -PathType Leaf)) { throw "Polling script not found: $checkScript" }
if (-not (Test-Path -LiteralPath (Join-Path $RootPath 'deployment-state.json') -PathType Leaf)) {
  throw 'deployment-state.json is missing. Run initialize-deployment.ps1 before registering the task.'
}

$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -RootPath "{1}"' -f $checkScript, ([System.IO.Path]::GetFullPath($RootPath))
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory ([System.IO.Path]::GetFullPath($RootPath))
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

if (-not $PSCmdlet.ShouldProcess($TaskName, "Register every $IntervalMinutes minutes as $user")) { return }

if ($RunWhetherLoggedOn) {
  $credential = Get-Credential -UserName $user -Message 'Enter the Windows password for the account that owns Docker Desktop and its GHCR login.'
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -User $credential.UserName -Password $credential.GetNetworkCredential().Password -RunLevel Highest -Description 'Polls GitHub Releases and safely deploys complete Virgo releases.' -Force | Out-Null
} else {
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Polls GitHub Releases and safely deploys complete Virgo releases.' -Force | Out-Null
}

Protect-VirgoProductionFolder -Root $RootPath -AccountSid ([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
Write-Host "Restricted $RootPath to SYSTEM, Administrators and $user (listed above)."

Write-Host "Scheduled Task '$TaskName' registered but has not been run by this script."
Write-Host "Verify Docker Desktop and GHCR access under '$user', then test with: Start-ScheduledTask -TaskName '$TaskName'"
