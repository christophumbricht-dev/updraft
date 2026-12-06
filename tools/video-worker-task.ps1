# Registers the Windows task «QNH KMU-Video» on the gaming PC: every 5 minutes tools/video-worker.mjs converts
# Updraft customer videos (processor only, ffmpeg). No window (conhost --headless), log in %USERPROFILE%\.qnh-machine\kmu-video.log.
#   powershell -ExecutionPolicy Bypass -File tools\video-worker-task.ps1
# Needs: ffmpeg on the PATH (winget install Gyan.FFmpeg), the cockpit sign-in (npm run roadmap -- login in 01_Firma\cockpit).
$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'video-worker.cmd'
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$script`"" -WorkingDirectory (Split-Path $PSScriptRoot)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew -Priority 7
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited  # Interactive: no admin needed; the gaming PC stays signed in (like «QNH Render-Helfer»)
Register-ScheduledTask -TaskName 'QNH KMU-Video' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
"QNH KMU-Video registriert (alle 5 Minuten, niedrige Priorität)"
