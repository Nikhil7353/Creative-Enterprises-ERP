<#
.SYNOPSIS
Reproducible local PostgreSQL 17 setup for Creative Enterprises ERP.
Initializes a project-local PostgreSQL cluster in .pgdata on port 5433
so it does not interfere with any existing PostgreSQL installation on port 5432.
#>
param(
    [string]$DataDir = (Join-Path $PSScriptRoot "..\.pgdata"),
    [int]$Port = 5435,
    [string]$DbName = "creative_erp",
    [string]$DbUser = "creative_erp",
    [string]$DbPassword = "creative_erp_dev"
)

$ErrorActionPreference = "Stop"

function Resolve-PgBin {
    $cmd = Get-Command initdb -ErrorAction SilentlyContinue
    if ($cmd) {
        return Split-Path $cmd.Source -Parent
    }
    $candidates = @(
        "C:\Program Files\PostgreSQL\18\bin",
        "C:\Program Files\PostgreSQL\17\bin",
        "C:\Program Files\PostgreSQL\16\bin",
        "C:\Program Files\PostgreSQL\15\bin"
    )
    foreach ($dir in $candidates) {
        if (Test-Path (Join-Path $dir "initdb.exe")) {
            return $dir
        }
    }
    throw "PostgreSQL binaries (initdb, pg_ctl, psql) not found in PATH or standard Program Files directories."
}

$PgBin = Resolve-PgBin
$InitDb = Join-Path $PgBin "initdb.exe"
$PgCtl = Join-Path $PgBin "pg_ctl.exe"
$Psql = Join-Path $PgBin "psql.exe"
$PgIsReady = Join-Path $PgBin "pg_isready.exe"
$LogFile = Join-Path (Split-Path $DataDir -Parent) ".pgdata.log"

$DataDir = [System.IO.Path]::GetFullPath($DataDir)

if (-not (Test-Path (Join-Path $DataDir "PG_VERSION"))) {
    Write-Host "Initializing local PostgreSQL cluster at $DataDir..."
    & $InitDb -D $DataDir -U postgres -A trust -E UTF8 --locale=C | Out-Host
    Add-Content -Path (Join-Path $DataDir "postgresql.conf") -Value "`nport = $Port`nlisten_addresses = '127.0.0.1'`n"
}

& $PgIsReady -h 127.0.0.1 -p $Port -q
if ($LASTEXITCODE -ne 0) {
    Write-Host "Starting PostgreSQL cluster on 127.0.0.1:$Port..."
    Start-Process -FilePath $PgCtl -ArgumentList "-D `"$DataDir`" -l `"$LogFile`" -w start" -WindowStyle Hidden
    for ($i = 0; $i -lt 20; $i++) {
        & $PgIsReady -h 127.0.0.1 -p $Port -q
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
} else {
    Write-Host "PostgreSQL already accepting connections on 127.0.0.1:$Port."
}

Write-Host "Ensuring role '$DbUser' and database '$DbName' exist..."
$roleExists = & $Psql -w -h 127.0.0.1 -p $Port -U postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DbUser'"
if ($roleExists -ne "1") {
    & $Psql -w -h 127.0.0.1 -p $Port -U postgres -c "CREATE USER $DbUser WITH PASSWORD '$DbPassword' CREATEDB;" | Out-Host
}

$dbExists = & $Psql -w -h 127.0.0.1 -p $Port -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DbName'"
if ($dbExists -ne "1") {
    & $Psql -w -h 127.0.0.1 -p $Port -U postgres -c "CREATE DATABASE $DbName OWNER $DbUser;" | Out-Host
}

Write-Host "Local PostgreSQL setup complete on 127.0.0.1:$Port (database: $DbName, user: $DbUser)."
