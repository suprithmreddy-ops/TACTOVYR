# Install dependencies and build the frontend. Run from the project root:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Find-Python {
    # Prefer the Windows launcher, then python.exe on PATH. The Microsoft Store
    # alias python.exe runs no interpreter, so require a real version string.
    foreach ($candidate in @(@("py", "-3"), @("python"))) {
        $exe = $candidate[0]
        if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
        $prefix = @($candidate | Select-Object -Skip 1)
        try {
            $version = & $exe @prefix -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
        } catch {
            continue
        }
        if ($LASTEXITCODE -eq 0 -and "$version".Trim() -match '^3\.(\d+)$' -and [int]$Matches[1] -ge 11) {
            return ,$candidate
        }
    }
    return $null
}

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    $python = Find-Python
    if (-not $python) {
        Write-Host "Python 3.11 or newer was not found."
        Write-Host "Install it from https://www.python.org/downloads/ and tick 'Add python.exe to PATH',"
        Write-Host "then close and reopen this terminal and run this script again."
        exit 1
    }
    $exe = $python[0]
    $prefix = @($python | Select-Object -Skip 1)
    & $exe @prefix -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw "Could not create the virtual environment" }
}

& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
if ($LASTEXITCODE -ne 0) { throw "Installing Python packages failed" }

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js was not found. Install the LTS version from https://nodejs.org, reopen this terminal and run this script again."
    exit 1
}
Push-Location frontend
npm ci
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm ci failed" }
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Frontend build failed" }
Pop-Location

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example. Set STL_DATA_DIR to your local copy of the data repository."
}
Write-Host "Setup finished."
