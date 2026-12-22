#Requires -Version 5.1
# Verify Dell recovery does not start a second experimental paper loop.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = "C:\Projects\IFCDC-HQ" }
Set-Location $root

function Get-ExperimentalLoops {
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match "aura-capital-win-experimental-paper.mjs" })
}

$before = @(Get-ExperimentalLoops)
if ($before.Count -lt 1) {
  throw "experimental_loop_not_running"
}

$first = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "script\aura-capital-experimental-ensure.ps1")
$second = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "script\aura-capital-experimental-recover.ps1")
$after = @(Get-ExperimentalLoops)

if ($after.Count -ne 1) {
  throw "duplicate_experimental_processes_$($after.Count)"
}
if ("$first" -notmatch "already_running") {
  throw "ensure_did_not_detect_existing_loop"
}
if ("$second" -notmatch "already_running") {
  throw "recover_did_not_detect_existing_loop"
}

Write-Output "aura-capital-experimental-recover tests passed"
