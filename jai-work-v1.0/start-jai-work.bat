@echo off
chcp 65001 >nul
title JAI-work 本地启动
cd /d "%~dp0"
echo ============================================================
echo   JAI-work 一键启动（双击即可）
echo   启动中... 约 5 秒后自动打开浏览器
echo   关闭本窗口 = 停止所有服务
echo ============================================================
start "" http://localhost:5175
node start-jai-work.cjs
pause
