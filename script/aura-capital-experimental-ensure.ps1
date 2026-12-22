#Requires -Version 5.1
# Keep the Dell experimental paper loop available. Never reset the paper account.
# Never enable live brokerage. Never start a second loop.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = "C:\Projects\IFCDC-HQ" }
Set-Location $root

$envFile = Join-Path $root ".env.alpaca-market-data.local"
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    $eq = $trimmed.IndexOf("=")
    if ($eq -lt 1) { continue }
    $key = $trimmed.Substring(0, $eq).Trim()
    $value = $trimmed.Substring($eq + 1).Trim()
    if (-not [Environment]::GetEnvironmentVariable($key, "Process")) {
      [Environment]::SetEnvironmentVariable($key, $value, "Process")
    }
  }
}

if (($env:LIVE_TRADING_HARD_BLOCK + "").ToLower() -notin @("1", "true", "yes", "on", "")) {
  throw "LIVE_TRADING_HARD_BLOCK must remain true."
}

$existing = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match "aura-capital-win-experimental-paper.mjs" })
if ($existing.Count -gt 1) {
  Write-Output "aura_capital_experimental_duplicate_processes_detected"
  exit 0
}
if ($existing.Count -eq 1) {
  Write-Output "aura_capital_experimental_already_running"
  exit 0
}

$logDir = Join-Path $root "data"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$stdout = Join-Path $logDir "aura_capital_win_experimental_paper_loop.out"
$stderr = Join-Path $logDir "aura_capital_win_experimental_paper_loop.err"
Start-Process -FilePath "node" -ArgumentList "--import tsx script/aura-capital-win-experimental-paper.mjs --loop --cycles 120" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr | Out-Null
Write-Output "aura_capital_experimental_started"
