@echo off
setlocal EnableExtensions
title pickai.work - Docker Desktop installer (Windows)

rem ============================================================
rem  pickai.work : install Docker Desktop on Windows 10/11
rem
rem  PHASE 1  enable WSL2 Windows features  ->  REBOOT  ->  run again
rem  PHASE 2  set WSL2 default + update kernel + install Docker Desktop
rem
rem  Usage: right-click this file -> "Run as administrator"
rem         (or just double-click; it will ask for elevation itself)
rem
rem  Why two phases: enabling the WSL2 features needs a reboot before
rem  they take effect, so the script remembers where it stopped via a
rem  flag file in %TEMP%.
rem ============================================================

rem --- 0) already installed? -------------------------------------------------
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
  echo [i] Docker Desktop is ALREADY installed.
  echo     Launch it from the Start menu, wait for the whale icon,
  echo     then verify with:   docker run hello-world
  echo.
  pause
  exit /b 0
)

rem --- 1) need administrator ------------------------------------------------
net session >nul 2>&1
if not "%errorlevel%"=="0" (
  echo [i] Requesting administrator privileges - please click "Yes" on the UAC prompt...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b 0
)

set "MARK=%TEMP%\jai-docker-phase2.flag"
if exist "%MARK%" goto phase2

rem ==========================================================================
:phase1
echo ============================================================
echo   PHASE 1 / 2 : Enable WSL2 Windows features
echo ============================================================
echo.
echo   - Microsoft-Windows-Subsystem-Linux
echo   - VirtualMachinePlatform
echo.
dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart
dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart
echo phase1 > "%MARK%"
echo.
echo ------------------------------------------------------------
echo  [OK] Features enabled.
echo.
echo  NEXT STEP:
echo    1. REBOOT this PC.
echo    2. Run this script AGAIN (as administrator) to install Docker.
echo ------------------------------------------------------------
echo.
pause
exit /b 0

rem ==========================================================================
:phase2
echo ============================================================
echo   PHASE 2 / 2 : Install Docker Desktop
echo ============================================================
echo.
echo [1/3] Set WSL default version to 2 ...
call wsl --set-default-version 2
echo.
echo [2/3] Update WSL kernel ...
call wsl --update
echo.
echo [3/3] Install Docker Desktop (winget) ...
winget install --id Docker.DockerDesktop -e --accept-package-agreements --accept-source-agreements
echo.
del "%MARK%" >nul 2>&1
echo ------------------------------------------------------------
echo  [OK] Docker Desktop installation finished.
echo.
echo  NEXT STEP:
echo    1. Launch "Docker Desktop" from the Start menu.
echo    2. Accept the service agreement.
echo    3. Wait until the whale icon in the tray is steady (engine running).
echo    4. Verify:   docker run hello-world
echo ------------------------------------------------------------
echo.
pause
exit /b 0
