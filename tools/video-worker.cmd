@echo off
rem Run by the Windows task "QNH KMU-Video" (video-worker-task.ps1). Output: %USERPROFILE%\.qnh-machine\kmu-video.log
cd /d "%~dp0.."
rem ffmpeg from winget is not always on the PATH of a task
where ffmpeg >nul 2>&1 || for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*") do for /d %%E in ("%%D\ffmpeg-*") do set "PATH=%PATH%;%%E\bin"
if not exist "%USERPROFILE%\.qnh-machine" mkdir "%USERPROFILE%\.qnh-machine"
node tools\video-worker.mjs %* >> "%USERPROFILE%\.qnh-machine\kmu-video.log" 2>&1
