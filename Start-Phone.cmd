@echo off
setlocal
cd /d "%~dp0"
set "MOBILE=%LOCALAPPDATA%\GmailCenterMobile"
if not exist "%MOBILE%\node_modules\ssh2\package.json" (
  if not exist "%MOBILE%" mkdir "%MOBILE%"
  copy /Y "mobile\package*.json" "%MOBILE%\" >nul
  call npm.cmd ci --prefix "%MOBILE%" --omit=optional --ignore-scripts --no-fund
  if errorlevel 1 exit /b 1
)
node "mobile\launch.mjs"
if errorlevel 1 pause
