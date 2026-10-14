@echo off
setlocal EnableDelayedExpansion
title JAI-work Terminal
cd /d "%~dp0"

rem ==================================================================
rem  Locate node, in this order:
rem    1) PATH
rem    2) WorkBuddy managed runtime (auto-picks the newest version dir)
rem    3) common install locations
rem  NOTE: never hardcode the managed version number -- WorkBuddy
rem        replaces it on upgrade and a stale path breaks this script.
rem ==================================================================
set "PF86=%ProgramFiles(x86)%"
set "NV=%USERPROFILE%\.workbuddy\binaries\node\versions"
set "NODE_EXE="

rem --- 1) node in PATH ---
for /f "delims=" %%I in ('where node 2^>nul') do (
  if not defined NODE_EXE set "NODE_EXE=%%I"
)

rem --- 2) managed runtime: newest version dir that actually has node.exe ---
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

echo ============================================================
echo   JAI-work V2.0 Terminal starting...  (close window = stop)
echo     Terminal API:  http://localhost:3200/health
echo   NOTE: independent from business instances
echo ============================================================

"%NODE_EXE%" start-terminal.cjs

echo.
echo [Terminal stopped]
pause
