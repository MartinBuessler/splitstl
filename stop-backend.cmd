@echo off
rem Stops the SplitSTL backend (API server, launcher and Cloudflare tunnel) on this PC.
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'scripts.launch\.mjs|dist-server.server.index\.mjs|tools.cloudflared.cloudflared\.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; 'stopped ' + $_.Name + ' ' + $_.ProcessId }"
echo SplitSTL backend stopped.
pause
