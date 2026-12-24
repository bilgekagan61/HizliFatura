@echo off
setlocal EnableExtensions
cd /d "%~dp0"
chcp 65001 >nul
REM Windows başlatma betiğini çağır ve hata oluşursa mesajı göster.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-efatura.ps1"
if errorlevel 1 (
  echo Uygulama baslatilamadi. Yukaridaki hata mesajina bakin.
  pause
  exit /b 1
)
exit /b 0
