#Requires -Version 5.1
# Register Dell logon and periodic recovery for loopback Voicebox.
# Does not reboot the workstation, publish Voicebox, or change production.
$ErrorActionPreference = "Stop"
$recover = "C:\Projects\IFCDC-HQ\script\aura-voice-recover.ps1"
$monitor = "C:\Projects\IFCDC-HQ\script\aura-voice-monitor.ps1"
$taskName = "AURA-Voice-Recover"
$monitorTask = "AURA-Voice-Monitor"

$recoverAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$recover`""
$logon = New-ScheduledTaskTrigger -AtLogOn
$repeat = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 2) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Action $recoverAction -Trigger @($logon, $repeat) -Settings $settings -Force | Out-Null

$monitorAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$monitor`""
Register-ScheduledTask -TaskName $monitorTask -Action $monitorAction -Trigger $logon -Settings $settings -Force | Out-Null

$startup = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\AURA-Voicebox-Ensure.cmd"
@"
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Projects\IFCDC-HQ\script\aura-voice-recover.ps1"
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\Projects\IFCDC-HQ\script\aura-voice-monitor.ps1"
"@ | Set-Content -Path $startup -Encoding ASCII

Write-Output "aura_voice_recovery_registered"
