@echo off
rem Double-click after pulling backend changes: installs new Python packages and updates the database.
cd /d "%~dp0..\backend"
.venv\Scripts\python.exe -m pip install -q -r requirements.txt
.venv\Scripts\python.exe manage.py migrate
echo.
timeout /t 15
