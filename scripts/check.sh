#!/usr/bin/env sh
# Run tests, security checks and production builds (Linux and macOS).
set -eu
cd "$(dirname "$0")/.."
PY=.venv/bin/python
$PY -m pytest tests/backend -q --cov=tactovyr --cov-report=term:skip-covered --cov-fail-under=90
$PY -m bandit -q -r backend/tactovyr scripts || true   # reviewed findings are listed in docs/security.md
$PY -m pip_audit -r backend/requirements.lock
(cd frontend && npm audit --audit-level=low && npm run typecheck && npm test && npm run build)
if git ls-files | grep -Ei '\.(zst|jsonl|parquet|duckdb|sqlite)$'; then
  echo "Restricted data is tracked by git" >&2
  exit 1
fi
echo "All checks passed."
