@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup-EDEN.ps1" %*
pause
