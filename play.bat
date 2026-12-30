@echo off
setlocal
title SKYRIFT
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  SKYRIFT needs Node.js, and it isn't installed on this PC.
  echo.
  echo  1. Go to https://nodejs.org and install the LTS version.
  echo  2. Double-click play.bat again.
  echo.
  pause
  exit /b 1
)

node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"
if errorlevel 1 (
  echo.
  echo  Your Node.js is too old. Install the LTS version from https://nodejs.org
  echo  and double-click play.bat again.
  echo.
  pause
  exit /b 1
)

rem Keep downloads and temporary files beside the game, not on drive C.
if not exist ".cache\tmp" mkdir ".cache\tmp"
set "npm_config_cache=%~dp0.cache\npm"
set "TMP=%~dp0.cache\tmp"
set "TEMP=%~dp0.cache\tmp"

rem 0: ready to play, 1: new or changed, 2: something has to be downloaded first.
node tools\fresh.mjs
if errorlevel 2 goto install
if errorlevel 1 goto build
goto play

:install
echo.
echo  Installing what the game needs. This takes a minute or two...
echo.
call npm ci
if errorlevel 1 goto failed

:build
echo.
echo  Preparing the game...
echo.
call npm run build
if errorlevel 1 goto failed

:play
node tools\serve.mjs
if errorlevel 1 pause
exit /b

:failed
if exist "dist\index.html" (
  echo.
  echo  The update didn't finish, so this starts the version you had before.
  echo  Check your internet connection and start the game again later.
  echo.
  goto play
)
echo.
echo  Setup didn't finish. Check your internet connection and free disk space,
echo  then double-click play.bat again. The messages above say what went wrong.
echo.
pause
exit /b 1
