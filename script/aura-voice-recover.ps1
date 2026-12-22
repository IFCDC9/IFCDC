#Requires -Version 5.1
# Recover loopback Voicebox, Qwen 1.7B, Whisper, and the Dell worker.
# Never publish Voicebox. Never download models. CPU Voicebox remains the fallback.
# The Dell worker prefers the approved XPU official voice when that loopback backend is healthy.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = "C:\Projects\IFCDC-HQ" }
Set-Location $root

$healthUrl = "http://127.0.0.1:17493/health"
$exe = "C:\Program Files\Voicebox\voicebox.exe"
$logDir = "C:\Users\ifcdc\Documents\AURA-voice-preservation\recovery"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "aura-voice-recover.log"

function Write-RecoverLog([string]$Message) {
  $line = "{0} {1}" -f (Get-Date -Format o), $Message
  Add-Content -Path $logFile -Value $line
}

function Get-VoiceboxHealth {
  try {
    return Invoke-RestMethod -Uri $healthUrl -TimeoutSec 6
  } catch {
    return $null
  }
}

function Assert-LoopbackOnly([int]$Port) {
  $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  foreach ($row in $listeners) {
    if ($row.LocalAddress -notin @("127.0.0.1", "::1")) {
      throw "Port $Port is listening on a non-loopback address. Refusing to continue."
    }
  }
}

function Wait-VoiceboxHealthy([int]$Seconds) {
  for ($i = 0; $i -lt $Seconds; $i++) {
    $health = Get-VoiceboxHealth
    if ($health -and $health.status -eq "healthy") { return $health }
    Start-Sleep -Seconds 1
  }
  return $null
}

function Invoke-VoiceboxJson([string]$Path, [string]$Body) {
  return Invoke-RestMethod -Uri ("http://127.0.0.1:17493" + $Path) -Method Post -ContentType "application/json" -Body $Body -TimeoutSec 120
}

$health = Get-VoiceboxHealth
if (-not $health -or $health.status -ne "healthy") {
  Write-RecoverLog "voicebox_unhealthy_or_down"
  if (-not (Test-Path $exe)) { throw "Voicebox is not installed at $exe" }
  Start-Process -FilePath $exe | Out-Null
  $health = Wait-VoiceboxHealthy 90
  if (-not $health) { throw "Voicebox did not become healthy on 127.0.0.1:17493" }
  Write-RecoverLog "voicebox_restarted"
}

Assert-LoopbackOnly 17493

if (-not $health.model_loaded -or $health.model_size -ne "1.7B") {
  Write-RecoverLog "loading_qwen_1_7B"
  Invoke-VoiceboxJson "/models/load" '{"model_name":"qwen-tts-1.7B"}' | Out-Null
}

try {
  Invoke-VoiceboxJson "/models/load" '{"model_name":"whisper-base"}' | Out-Null
} catch {
  Write-RecoverLog "whisper_load_skipped"
}

$health = Get-VoiceboxHealth
if (-not $health -or $health.status -ne "healthy" -or -not $health.model_loaded) {
  throw "Voicebox recovery did not restore a loaded Qwen model"
}

$worker = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match "aura-voice-worker.mjs" })
if ($worker.Count -eq 0) {
  Start-Process -FilePath "node" -ArgumentList "script/aura-voice-worker.mjs" -WorkingDirectory $root -WindowStyle Hidden | Out-Null
  Write-RecoverLog "worker_started"
}

$xpuFlag = "C:\Users\ifcdc\Documents\AURA-voice-preservation\arc-isolated\xpu-review-enabled.flag"
$xpuHealth = $null
try { $xpuHealth = Invoke-RestMethod -Uri "http://127.0.0.1:17494/health" -TimeoutSec 4 } catch { $xpuHealth = $null }
if ((Test-Path $xpuFlag) -and (-not $xpuHealth -or $xpuHealth.status -ne "healthy")) {
  $startXpu = "C:\Users\ifcdc\Documents\AURA-voice-preservation\arc-isolated\start_xpu_backend.ps1"
  if (Test-Path $startXpu) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $startXpu | Out-Null
    Write-RecoverLog "xpu_review_backend_restart_requested"
  }
}
if ($xpuHealth) { Assert-LoopbackOnly 17494 }

Write-RecoverLog "recovery_ok"
[pscustomobject]@{
  voiceboxHealthy = $true
  modelLoaded = [bool]$health.model_loaded
  modelSize = $health.model_size
  backend = $health.backend_variant
  loopbackOnly = $true
  workerRunning = $true
  publicVoicebox = $false
  xpuReview = [bool](Test-Path $xpuFlag)
} | ConvertTo-Json
