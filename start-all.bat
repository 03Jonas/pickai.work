@echo off
setlocal EnableDelayedExpansion
title pickai.work All-in-One
cd /d "%~dp0"

rem ==================================================================
rem  pickai.work - start the WHOLE project from the repo root.
rem
rem  One product = terminal (management platform) + console + user app + website.
rem  Starts 6 services (one window manages them all, Ctrl+C = stop all):
rem      business API   3101
rem      user app       5175
rem      console        5180   (admin / <weak-default-pwd>)
rem      terminal API   3200
rem      terminal UI    5181
rem      platform site  5182
rem
rem  Options (pass through):
rem    start-all.bat --only=biz    only business side (API + app + console)
rem    start-all.bat --only=term   only terminal platform (API + UI)
rem    start-all.bat --only=site   only platform website
rem    start-all.bat --open        open browser after start
rem    start-all.bat --check       pre-flight check only, start nothing
rem
rem  NOTE: this file uses ONLY relative paths (%~dp0) and env vars -
rem        no absolute paths, so it works on any machine / drive letter.
rem ==================================================================

rem --- locate node: 1) PATH  2) WorkBuddy managed runtime  3) common dirs ---
rem     never hardcode the managed version number (it changes on upgrade)
set "PF86=%ProgramFiles(x86)%"
set "NV=%USERPROFILE%\.workbuddy\binaries\node\versions"
set "NODE_EXE="

rem --- 1) node in PATH ---
for /f "delims=" %%I in ('where node 2^>nul') do (
  if not defined NODE_EXE set "NODE_EXE=%%I"
)

rem --- 2) managed runtime: newest version dir that actually has node.exe ---
rem     skip dot-prefixed dirs (e.g. ".22.22.2-3.deleting.xxx" tombstones)
if not defined NODE_EXE if exist "%NV%" (
  for /f "delims=" %%D in ('dir /b /ad /o-n "%NV%" 2^>nul') do (
    set "SD=%%D"
    if not defined NODE_EXE if not "!SD:~0,1!"=="." if exist "%NV%\%%D\node.exe" (
      set "NODE_EXE=%NV%\%%D\node.exe"
    )
  )
)

rem --- 3) common install dirs ---
if not defined NODE_EXE (
  for %%P in ("%ProgramFiles%\nodejs\node.exe" "%PF86%\nodejs\node.exe" "%LOCALAPPDATA%\Programs\nodejs\node.exe" "%APPDATA%\nvm\node.exe") do (
    if not defined NODE_EXE if exist "%%~P" set "NODE_EXE=%%~P"
  )
)

if not defined NODE_EXE (
  echo [ERROR] Node.js not found.
  echo   Looked in: PATH, %%USERPROFILE%%\.workbuddy\binaries\node\versions, Program Files\nodejs
  echo   Fix: install Node.js 18+ from https://nodejs.org/ then reopen this window.
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%V in ('"%NODE_EXE%" -v 2^>nul') do set "NODE_VER=%%V"
echo [OK] node %NODE_VER%  (%NODE_EXE%)
echo.

rem --- delegate to the orchestrator (same folder, relative path only) ---
"%NODE_EXE%" "%~dp0start-all.cjs" %*
set "EXITCODE=%ERRORLEVEL%"

echo.
if "%EXITCODE%"=="0" (
  echo [Done] all services stopped / check completed.
) else (
  echo [Exited with code %EXITCODE%] - see the messages above.
)
pause
exit /b %EXITCODE%
