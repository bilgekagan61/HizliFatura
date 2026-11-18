@echo off
setlocal EnableExtensions
cd /d "%~dp0"
chcp 65001 >nul

node -v >nul 2>&1
if errorlevel 1 (
  echo Node.js kurulu değil
  pause
  exit /b 1
)

call :portAcik
if not errorlevel 1 (
  start "" "http://127.0.0.1:8787"
  exit /b 0
)

start "HizliFatura" cmd /k node server.mjs

set /a deneme=0
:bekle
set /a deneme+=1
if %deneme% GTR 40 (
  echo Sunucu acilamadi. HizliFatura penceresindeki hataya bakin.
  pause
  exit /b 1
)
call :portAcik
if errorlevel 1 (
  ping -n 2 127.0.0.1 >nul
  goto bekle
)

start "" "http://127.0.0.1:8787"
exit /b 0

:portAcik
node -e "const n=require('net');const s=n.connect({port:8787,host:'127.0.0.1'},()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),800);"
exit /b
