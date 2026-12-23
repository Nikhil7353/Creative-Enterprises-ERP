@echo off
rem Double-click to start PostgreSQL, the Django backend and the Vite frontend.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_dev.ps1"
echo.
echo Backend:  http://127.0.0.1:8000
echo Frontend: http://127.0.0.1:5173
timeout /t 8
