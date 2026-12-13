@echo off
setlocal
cd /d "%~dp0"
node ".\hub\web-server.mjs" --open
if errorlevel 1 pause
