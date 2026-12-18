# Copies the production database dumps to the off-site B2 bucket, or, with
# -Drill, restores the newest one from the bucket into a throwaway database to
# prove it works, or, with -Media, checks the locked copy of the media buckets
# and hides copies whose original was deleted. Run by the scheduled tasks register-offsite-backup-tasks.ps1
# creates; safe to run by hand at any time. See docs/BACKUPS.md.
#
# Exit code 0 means done and verified; 1 means it failed (the reason is in
# logs\offsite-backup.log and backups\offsite-status.json).
[CmdletBinding()]
param(
  [string]$RootPath,
  [switch]$Drill,
  [switch]$Media,
  # With -Media: confirms a cleanup larger than the safety brake allows, by
  # its exact size (the number the refusal message gives).
  [int]$AllowLargeCleanup = -1,
  # Testing only: a local folder stands in for the bucket.
  [string]$TestDirectory
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RootPath)) { $RootPath = $PSScriptRoot }
Import-Module (Join-Path $PSScriptRoot 'scripts\Virgo.Offsite.psm1') -Force

if ($Media) {
  exit (Invoke-VirgoMediaReplicaCheck -RootPath $RootPath -TestDirectory $TestDirectory -AllowLargeCleanup $AllowLargeCleanup)
}
if ($Drill) {
  exit (Invoke-VirgoRestoreDrill -RootPath $RootPath -TestDirectory $TestDirectory)
}
exit (Invoke-VirgoOffsiteUpload -RootPath $RootPath -TestDirectory $TestDirectory)
