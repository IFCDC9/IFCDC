#Requires -Version 5.1
$ErrorActionPreference = "Stop"
$recover = Get-Content (Join-Path $PSScriptRoot "aura-voice-recover.ps1") -Raw
$monitor = Get-Content (Join-Path $PSScriptRoot "aura-voice-monitor.ps1") -Raw
$health = Get-Content (Join-Path $PSScriptRoot "aura-voice-health.ps1") -Raw
if ($recover -notmatch "127.0.0.1:17493") { throw "recover_missing_loopback_health" }
if ($recover -notmatch "qwen-tts-1.7B") { throw "recover_missing_qwen_reload" }
if ($recover -notmatch "Never publish Voicebox") { throw "recover_missing_publish_guard" }
if ($recover -match "0.0.0.0") { throw "recover_must_not_bind_public" }
if ($monitor -notmatch "Start-Sleep -Seconds 30") { throw "monitor_missing_interval" }
if ($health -notmatch "loopbackOnly") { throw "health_missing_loopback" }
Write-Output "aura_voice_recover_static_ok"
