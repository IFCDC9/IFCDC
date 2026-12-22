#Requires -Version 5.1
# Keep Voicebox loopback-only and the Dell voice worker available. Never publish Voicebox.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = "C:\Projects\IFCDC-HQ" }
Set-Location $root

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "script\aura-voice-recover.ps1") | Out-Null

$worker = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match "aura-voice-worker.mjs" }
if (-not $worker) {
  Start-Process -FilePath "node" -ArgumentList "script/aura-voice-worker.mjs" -WorkingDirectory $root -WindowStyle Hidden | Out-Null
}

$listeners = Get-NetTCPConnection -LocalPort 17493 -State Listen -ErrorAction SilentlyContinue
foreach ($row in $listeners) {
  if ($row.LocalAddress -notin @("127.0.0.1", "::1")) {
    throw "Voicebox is listening on a non-loopback address. Refusing to continue."
  }
}

Write-Output "aura_voice_ready_loopback"
