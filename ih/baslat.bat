@echo off
setlocal
cd /d "%~dp0"
echo Demetevler Cati GES Planlama - yerel sunucu baslatiliyor...
start "Demetevler GES Sunucu" cmd /k python -m http.server 8000
timeout /t 2 /nobreak >nul
start "" "http://localhost:8000"
endlocal
