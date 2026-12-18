# Copies the production database dumps to the off-site B2 bucket, or, with
# -Drill, restores the newest one from the bucket into a throwaway database to
# prove it works. Run by the scheduled tasks register-offsite-backup-tasks.ps1
# creates; safe to run by hand at any time. See docs/BACKUPS.md.
#
# Exit code 0 means done and verified; 1 means it failed (the reason is in
# logs\offsite-backup.log and backups\offsite-status.json).
[CmdletBinding()]
param(
  [string]$RootPath,
  [switch]$Drill,
  # Testing only: a local folder stands in for the bucket.
  [string]$TestDirectory
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RootPath)) { $RootPath = $PSScriptRoot }
Import-Module (Join-Path $PSScriptRoot 'scripts\Virgo.Offsite.psm1') -Force

if ($Drill) {
  exit (Invoke-VirgoRestoreDrill -RootPath $RootPath -TestDirectory $TestDirectory)
}
exit (Invoke-VirgoOffsiteUpload -RootPath $RootPath -TestDirectory $TestDirectory)
