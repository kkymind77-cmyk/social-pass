@echo off
rem Dino Robot Island - double-click to start the game server
cd /d "%~dp0"
if not exist node_modules call npm install
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000/host"
node server.js
pause
