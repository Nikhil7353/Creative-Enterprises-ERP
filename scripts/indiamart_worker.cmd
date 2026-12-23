@echo off
rem Double-click to run the IndiaMART worker on its own (start_dev.cmd also starts it).
cd /d "%~dp0..\backend"
.venv\Scripts\python.exe manage.py indiamart_sync --loop
pause
