#Requires -Version 5.1
# Register Dell logon and periodic recovery for the experimental paper loop.
# Does not reboot the workstation, deploy production, or change credentials.
$ErrorActionPreference = "Stop"
$recover = "C:\Projects\IFCDC-HQ\script\aura-capital-experimental-recover.ps1"
$taskName = "AURA-Capital-Experimental-Recover"
$recoverAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$recover`""
$logon = New-ScheduledTaskTrigger -AtLogOn
$repeat = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Action $recoverAction -Trigger @($logon, $repeat) -Settings $settings -Force | Out-Null

$startup = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\AURA-Capital-Experimental-Ensure.cmd"
@"
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\Projects\IFCDC-HQ\script\aura-capital-experimental-recover.ps1"
"@ | Set-Content -Path $startup -Encoding ASCII

Write-Output "aura_capital_experimental_recovery_registered"
