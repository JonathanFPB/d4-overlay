@echo off
rem Abre o D4 Overlay sem deixar janela de terminal aberta.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Instalando dependencias pela primeira vez...
  call npm install || (pause & exit /b 1)
)
start "" "node_modules\electron\dist\electron.exe" .
exit
