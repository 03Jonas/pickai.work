@echo off
title JAI-work Local
cd /d "%~dp0"

rem prefer node in PATH; fallback to WorkBuddy managed runtime
set "NODE_EXE=node"
where node >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-3\node.exe" (
    set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\22.22.2-3\node.exe"
  ) else (
    echo [ERROR] node not found. Install Node.js or fix PATH first.
    pause
    exit /b 1
  )
)

echo ============================================================
echo   JAI-work starting...   (close this window = stop all)
echo     App:     http://localhost:5175
echo     Console: http://localhost:5180   (admin / <weak-default-pwd>)
echo     API:     http://localhost:3101/health
echo ============================================================

rem wait 4s for vite, then open console automatically
start "" cmd /c "timeout /t 4 /nobreak >nul && start http://localhost:5180"

%NODE_EXE% start-jai-work.cjs

echo.
echo [All services stopped]
pause
