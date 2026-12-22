#Requires -Version 5.1
# Keep Voicebox running on loopback only. Never bind or publish the Voicebox API.
$ErrorActionPreference = "Stop"
$healthUrl = "http://127.0.0.1:17493/health"
$exe = "C:\Program Files\Voicebox\voicebox.exe"

function Test-VoiceboxHealth {
  try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 4
    return [bool]($health.status -eq "healthy")
  } catch {
    return $false
  }
}

function Assert-LoopbackOnly {
  $listeners = Get-NetTCPConnection -LocalPort 17493 -State Listen -ErrorAction SilentlyContinue
  foreach ($row in $listeners) {
    if ($row.LocalAddress -notin @("127.0.0.1", "::1")) {
      throw "Voicebox is listening on a non-loopback address. Refusing to continue."
    }
  }
}

if (-not (Test-VoiceboxHealth)) {
  if (-not (Test-Path $exe)) { throw "Voicebox is not installed at $exe" }
  Start-Process -FilePath $exe | Out-Null
  $ready = $false
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Seconds 1
    if (Test-VoiceboxHealth) { $ready = $true; break }
  }
  if (-not $ready) { throw "Voicebox did not become healthy on 127.0.0.1:17493" }
}

Assert-LoopbackOnly
Write-Output "voicebox_ready_loopback"
