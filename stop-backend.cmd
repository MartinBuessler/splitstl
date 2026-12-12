@echo off
rem Stops the SplitSTL backend (API server, launcher and Cloudflare tunnel) on this PC.
rem It stays stopped (the scheduled task does not restart it) until start-backend.cmd runs.
cd /d "%~dp0"
if not exist data mkdir data
echo stopped with stop-backend.cmd> data\launcher.stopped
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'scripts.launch\.mjs|dist-server.server.index\.mjs|tools.cloudflared.cloudflared\.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; 'stopped ' + $_.Name + ' ' + $_.ProcessId }"
echo SplitSTL backend stopped. Run start-backend.cmd to start it again.
pause
