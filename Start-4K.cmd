@echo off
cd /d "%~dp0"
if not exist node_modules\tsx (
  echo Bitte zuerst npm install ausfuehren.
  pause
  exit /b 1
)
if "%~1"=="" echo Giesserei 13 - Natives 4K. Serverfenster zum Spielen offen lassen.
node --import tsx tests/uhd-player.ts %*
if errorlevel 1 (
  if "%~1"=="" pause
  exit /b 1
)
exit /b 0
