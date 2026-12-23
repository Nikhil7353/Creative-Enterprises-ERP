param(
    [switch]$StopPg
)

$Root = Split-Path $PSScriptRoot -Parent
$PgBin = "C:\Program Files\PostgreSQL\17\bin"
$DataDir = Join-Path $Root ".pgdata"

if ($StopPg) {
    & (Join-Path $PgBin "pg_ctl.exe") -D $DataDir stop
    exit 0
}

& (Join-Path $PSScriptRoot "setup_postgres.ps1")

Write-Host "Starting Django backend on http://127.0.0.1:8000..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\backend'; .\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000"

Write-Host "Starting React Vite frontend on http://127.0.0.1:5173..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\frontend'; npm run dev -- --host 127.0.0.1 --port 5173"

Write-Host "Starting IndiaMART worker (syncs leads and sends overdue-call alerts)..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\backend'; .\.venv\Scripts\python.exe manage.py indiamart_sync --loop"
