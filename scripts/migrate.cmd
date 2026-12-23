@echo off
rem Double-click to apply database migrations (run after pulling backend changes).
cd /d "%~dp0..\backend"
.venv\Scripts\python.exe manage.py migrate
echo.
timeout /t 15
