# Run tests, security checks and production builds.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$python = ".\.venv\Scripts\python.exe"

& $python -m pytest tests\backend -q --cov=tactovyr --cov-report=term:skip-covered --cov-fail-under=90
if ($LASTEXITCODE -ne 0) { throw "Backend tests failed" }
& $python -m bandit -q -r backend\tactovyr scripts --severity-level high
if ($LASTEXITCODE -ne 0) { throw "Bandit found a high-severity issue" }
& $python -m pip_audit -r backend\requirements.lock
if ($LASTEXITCODE -ne 0) { throw "pip-audit found a problem" }

Push-Location frontend
npm audit --audit-level=low
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm audit found a problem" }
npm run typecheck
npm test
npm run build
Pop-Location

# Licensed data and derived databases must never be tracked.
$tracked = git ls-files | Select-String -Pattern '\.(zst|jsonl|parquet|duckdb|sqlite)$'
if ($tracked) { throw "Restricted data is tracked by git: $tracked" }
Write-Host "All checks passed."
