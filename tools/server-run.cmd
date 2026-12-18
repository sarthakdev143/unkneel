@echo off
rem UNKNEEL game server, kept alive (replaces unkneel-server-loop.cmd; never edit a batch file while it runs).
rem Builds and serves the live worktree; if the server exits it waits 10 s and starts again.
rem It runs vite and node directly instead of `npm run play`, because npm renames the console window and
rem loop-running.ps1 finds this loop by its window title ("UNKNEEL game server ...").
rem Output goes to logs\server.log, rotated at loop top (keep 5 x 10 MiB).
rem To stop for good: close this window (taskkill /T on it).
rem Canonical copy: tools\server-run.cmd in the repo. Apply it by replacing the live copy while the loop is stopped.
set GAME=D:\Sarthak\Coding\My Codes\Vibe-coding\unkneel\unkneel-codebase
set LIVE=D:\Sarthak\Coding\My Codes\Vibe-coding\unkneel\unkneel-live
set LOGS=D:\Sarthak\Coding\My Codes\Vibe-coding\unkneel\logs
if not exist "%LOGS%" mkdir "%LOGS%"
cd /d "%LIVE%"
set TRUST_PROXY=1
set PROXY_HOPS=2
set ENABLE_GRAVEYARD=1
set DATA_DIR=%GAME%\data
:loop
title UNKNEEL game server (keep open)
rem Rotate server.log at >10 MiB: shift .4->.5 ... .1->.2, then server.log->.1 (keep 5). Fail-open: a failed move
rem leaves the old file in place and the loop carries on; nothing here aborts the loop.
if exist "%LOGS%\server.log" for %%F in ("%LOGS%\server.log") do if %%~zF GTR 10485760 (
  if exist "%LOGS%\server.log.4" move /y "%LOGS%\server.log.4" "%LOGS%\server.log.5" >nul 2>&1
  if exist "%LOGS%\server.log.3" move /y "%LOGS%\server.log.3" "%LOGS%\server.log.4" >nul 2>&1
  if exist "%LOGS%\server.log.2" move /y "%LOGS%\server.log.2" "%LOGS%\server.log.3" >nul 2>&1
  if exist "%LOGS%\server.log.1" move /y "%LOGS%\server.log.1" "%LOGS%\server.log.2" >nul 2>&1
  move /y "%LOGS%\server.log" "%LOGS%\server.log.1" >nul 2>&1
)
echo [%date% %time%] building the client (vite build)>> "%LOGS%\server.log"
node node_modules\vite\bin\vite.js build --logLevel warn >> "%LOGS%\server.log" 2>&1
if errorlevel 1 (
  echo [%date% %time%] the build failed; retrying in 30 s>> "%LOGS%\server.log"
  timeout /t 30 /nobreak >nul
  goto loop
)
echo [%date% %time%] starting the game server>> "%LOGS%\server.log"
node server\index.js >> "%LOGS%\server.log" 2>&1
echo [%date% %time%] the game server exited (code %errorlevel%); restarting in 10 s>> "%LOGS%\server.log"
timeout /t 10 /nobreak >nul
goto loop
