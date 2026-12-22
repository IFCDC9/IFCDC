#Requires -Version 5.1
# Recover the Dell experimental paper loop after restart or connectivity loss.
# Does not reset the paper account, deploy production, or enable live trading.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = "C:\Projects\IFCDC-HQ" }
Set-Location $root
$logDir = Join-Path $root "data"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "aura_capital_win_experimental_paper_recover.log"

function Write-RecoverLog([string]$Message) {
  $line = "{0} {1}" -f (Get-Date -Format o), $Message
  Add-Content -Path $logFile -Value $line
}

try {
  $ensure = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "script\aura-capital-experimental-ensure.ps1")
  Write-RecoverLog ("ensure " + ($ensure | Out-String).Trim())
  Write-Output $ensure
} catch {
  Write-RecoverLog ("recover_failed " + $_.Exception.Message)
  throw
}
