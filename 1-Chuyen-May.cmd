@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo Cai Node.js LTS tu https://nodejs.org/ roi chay lai.
  pause
  exit /b 1
)
node ".\chuyen-may.mjs"
if errorlevel 1 (
  pause
  exit /b 1
)
call ".\Start-Center.cmd"
