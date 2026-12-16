@echo off
setlocal
cd /d "%~dp0"
if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" (
  set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
) else (
  set "PS=powershell.exe"
)
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\publish.ps1" %*
echo.
pause
