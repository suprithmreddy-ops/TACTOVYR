# Start TACTOVYR at http://127.0.0.1:8765 (local machine only).
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:PYTHONPATH = "backend"
Write-Host "Open http://127.0.0.1:8765 in your browser. Press Ctrl+C to stop."
& .\.venv\Scripts\python.exe -m tactovyr.api
