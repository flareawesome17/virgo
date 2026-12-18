# Registers the two scheduled tasks for off-site database backups:
#   - 'Virgo Offsite Backup' at 03:30 and 15:30 every day: copies new dumps to
#     the B2 bucket and verifies them (03:30 follows the 03:00 nightly dump);
#   - 'Virgo Restore Drill' on Sundays at 04:30: restores the newest dump from
#     the bucket into a throwaway database and checks the data came back.
#
# Like the release poller, both run as the account that owns Docker Desktop,
# and by default only while it is signed in (Docker Desktop needs the session
# anyway). See docs/BACKUPS.md.
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [string]$RootPath,
  [switch]$RunWhetherLoggedOn,
  [switch]$Unregister
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RootPath)) { $RootPath = $PSScriptRoot }
$root = [System.IO.Path]::GetFullPath($RootPath)
$names = @('Virgo Offsite Backup', 'Virgo Restore Drill')

if ($Unregister) {
  foreach ($name in $names) {
    if ($PSCmdlet.ShouldProcess($name, 'Unregister Scheduled Task')) {
      Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    }
  }
  return
}

$script = Join-Path $root 'offsite-backup.ps1'
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw "Backup script not found: $script" }
if (-not (Test-Path -LiteralPath (Join-Path $root 'secrets\offsite-b2.dpapi') -PathType Leaf)) {
  throw 'No off-site key is stored yet. Run set-offsite-backup-key.ps1 first.'
}

$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$base = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -RootPath "{1}"' -f $script, $root
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)

$tasks = @(
  [pscustomobject]@{
    Name = $names[0]
    Arguments = $base
    Triggers = @((New-ScheduledTaskTrigger -Daily -At '03:30'), (New-ScheduledTaskTrigger -Daily -At '15:30'))
    Description = 'Copies the Virgo production database dumps to the off-site B2 bucket and verifies them. See docs/BACKUPS.md.'
  },
  [pscustomobject]@{
    Name = $names[1]
    Arguments = $base + ' -Drill'
    Triggers = @(New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '04:30')
    Description = 'Restores the newest off-site Virgo database dump into a throwaway database and checks it. See docs/BACKUPS.md.'
  }
)

$credential = $null
if ($RunWhetherLoggedOn) {
  $credential = Get-Credential -UserName $user -Message 'Windows password for the account that owns Docker Desktop.'
}

foreach ($task in $tasks) {
  if (-not $PSCmdlet.ShouldProcess($task.Name, "Register as $user")) { continue }
  $action = New-ScheduledTaskAction -Execute $powershell -Argument $task.Arguments -WorkingDirectory $root
  if ($credential) {
    Register-ScheduledTask -TaskName $task.Name -Action $action -Trigger $task.Triggers -Settings $settings -User $credential.UserName -Password $credential.GetNetworkCredential().Password -RunLevel Highest -Description $task.Description -Force | Out-Null
  } else {
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName $task.Name -Action $action -Trigger $task.Triggers -Settings $settings -Principal $principal -Description $task.Description -Force | Out-Null
  }
  Write-Host "Registered '$($task.Name)'."
}
Write-Host "Test them now with: Start-ScheduledTask -TaskName 'Virgo Offsite Backup' (then 'Virgo Restore Drill')."
