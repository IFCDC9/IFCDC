#Requires -Version 5.1
# Continuous Dell voice health monitor. Restarts loopback Voicebox if it drops.
# Never publishes Voicebox, downloads models, or changes production.
$ErrorActionPreference = "Continue"
$recover = Join-Path $PSScriptRoot "aura-voice-recover.ps1"
$logDir = "C:\Users\ifcdc\Documents\AURA-voice-preservation\recovery"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "aura-voice-monitor.log"
$pidFile = Join-Path $logDir "aura-voice-monitor.pid"
$existing = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "aura-voice-monitor.ps1" -and $_.ProcessId -ne $PID })
if ($existing.Count -gt 0) {
  exit 0
}
Set-Content -Path $pidFile -Value $PID

function Write-MonitorLog([string]$Message) {
  Add-Content -Path $logFile -Value ("{0} {1}" -f (Get-Date -Format o), $Message)
}

Write-MonitorLog "monitor_started pid=$PID"
while ($true) {
  try {
    $health = $null
    try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:17493/health" -TimeoutSec 6 } catch { $health = $null }
    $listeners = @(Get-NetTCPConnection -LocalPort 17493 -State Listen -ErrorAction SilentlyContinue)
    $public = @($listeners | Where-Object { $_.LocalAddress -notin @("127.0.0.1", "::1") })
    $needsRecover = (-not $health) -or ($health.status -ne "healthy") -or (-not $health.model_loaded) -or ($listeners.Count -eq 0) -or ($public.Count -gt 0)
    if ($needsRecover) {
      Write-MonitorLog "recover_needed"
      & powershell -NoProfile -ExecutionPolicy Bypass -File $recover | Out-Null
    }
  } catch {
    Write-MonitorLog ("monitor_error " + $_.Exception.Message)
  }
  Start-Sleep -Seconds 30
}
