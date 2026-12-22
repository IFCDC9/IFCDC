#Requires -Version 5.1
# Isolated AURA Voice health monitor. Does not deploy or publish Voicebox.
$ErrorActionPreference = "Stop"
$health = $null
try { $health = Invoke-RestMethod -Uri "http://127.0.0.1:17493/health" -TimeoutSec 4 } catch { $health = $null }
$listeners = @(Get-NetTCPConnection -LocalPort 17493 -State Listen -ErrorAction SilentlyContinue)
$public = @($listeners | Where-Object { $_.LocalAddress -notin @("127.0.0.1", "::1") })
$worker = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match "aura-voice-worker.mjs" })
$monitor = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "aura-voice-monitor.ps1" })
$xpu = $null
try { $xpu = Invoke-RestMethod -Uri "http://127.0.0.1:17494/health" -TimeoutSec 4 } catch { $xpu = $null }
$xpuListeners = @(Get-NetTCPConnection -LocalPort 17494 -State Listen -ErrorAction SilentlyContinue)
$xpuPublic = @($xpuListeners | Where-Object { $_.LocalAddress -notin @("127.0.0.1", "::1") })
[pscustomobject]@{
  voiceboxHealthy = [bool]($health -and $health.status -eq "healthy")
  modelLoaded = [bool]($health -and $health.model_loaded)
  backend = $(if ($health) { $health.backend_variant } else { $null })
  gpuAvailable = [bool]($health -and $health.gpu_available)
  loopbackOnly = ($listeners.Count -gt 0 -and $public.Count -eq 0)
  workerRunning = ($worker.Count -gt 0)
  monitorRunning = ($monitor.Count -gt 0)
  xpuHealthy = [bool]($xpu -and $xpu.status -eq "healthy")
  xpuLoopbackOnly = ($xpuListeners.Count -eq 0 -or $xpuPublic.Count -eq 0)
  publicVoicebox = $false
  progressivePlayback = $true
  streamingSynthesis = $false
  firstAudioTargetMs = 2000
} | ConvertTo-Json
