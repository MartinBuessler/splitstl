@echo off
rem Starts the SplitSTL backend on this PC and connects it to https://splitstl-app.web.app
rem (lifts a stop made with stop-backend.cmd; if the scheduled task already runs the backend, this says so and ends).
cd /d "%~dp0"
if exist data\launcher.stopped del data\launcher.stopped
if not exist dist-server\server\index.mjs call npm run build
node scripts\launch.mjs
pause
