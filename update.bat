@echo off
rem 双击运行：从 GitHub 拉最新版本覆盖扩展文件。实际逻辑在 update.ps1 里。
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
echo.
pause
