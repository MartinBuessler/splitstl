@echo off
rem Starts the SplitSTL backend on this PC and connects it to https://splitstl-app.web.app
cd /d "%~dp0"
if not exist dist-server\server\index.mjs call npm run build
node scripts\launch.mjs
pause
