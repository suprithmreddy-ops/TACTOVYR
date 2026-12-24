# Build the local analytical database from the licensed data set in STL_DATA_DIR.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:PYTHONPATH = "backend"
& .\.venv\Scripts\python.exe -m tactovyr.ingest @args
