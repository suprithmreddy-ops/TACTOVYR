# Security

## Threat model

TACTOVYR is a single-user application that runs on the analyst's own computer. It has no accounts, no write API and no outbound network calls.

```
data repository ──read──▶ ingestion ──write──▶ var/tactovyr.duckdb ──read-only──▶ API (127.0.0.1:8765) ──▶ browser
(untrusted files)          (Python)                                          (FastAPI)             (React)
```

| Asset | Why it matters |
|---|---|
| Licensed match data and anything derived from it | Proprietary; must not be redistributed or leave the machine |
| The analyst's computer | Runs the ingestion code over externally supplied files |
| Integrity of the analysis | Coaches act on the numbers |

| Trust boundary | Threat | Controls |
|---|---|---|
| Data files to ingestion | Path traversal from index entries, decompression bombs, oversized lines, malformed or deeply nested JSON, unexpected values | Paths must match fixed patterns and resolve inside `STL_DATA_DIR` (symlinks resolved); zstd window capped at 128 MB, 4 GB decompressed cap, 32 MB line cap; strict standard-library JSON parsing (no object construction; NaN, Infinity and nesting deep enough to exhaust the parser rejected); every field type-checked; numbers range-checked; invalid events counted and skipped |
| Ingestion to database | SQL injection through data values | Every value is a bound parameter; table and column names are code constants; round tracks are written as zstd-compressed JSON and read back with a decompressed-size cap |
| Browser to API | Cross-site requests from other websites, DNS rebinding, injection through parameters, resource exhaustion | Binds to 127.0.0.1; Host header must be `localhost` or `127.0.0.1` (on Vercel, also the deployment's own host names from `VERCEL_URL`, `VERCEL_BRANCH_URL` and `VERCEL_PROJECT_PRODUCTION_URL`); GET and HEAD only; no CORS headers; every parameter checked against a pattern or allowlist and then against known teams, maps and rounds; bounded result sizes; one analysis at a time with a 30-second timeout; read-only database connection with external file access and extension loading disabled and configuration locked |
| API to browser | Cross-site scripting through dataset text, clickjacking | React escapes all text; no `dangerouslySetInnerHTML`; Content Security Policy `default-src 'self'` with no inline scripts or styles; `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `no-referrer`; hash-route parameters filtered by name and pattern |
| Application to logs and telemetry | Restricted data leaking through errors or monitoring | Errors return generic messages without paths or stack traces; access logs off; FastAPI's built-in OpenTelemetry disabled in code so environment variables cannot enable export |
| Repository and releases | Committing licensed data or secrets | `.gitignore` covers data and database file types; `check.ps1` and CI fail if such files are tracked; Gitleaks runs in CI; no secrets are needed by the application |

Out of scope: an attacker with local access to the analyst's account, and the security of the data repository itself.

## Verification

Results from the latest full run:

| Check | Result |
|---|---|
| Backend tests (pytest) | 184 passed, including path traversal, symlink escape, decompression and line limits, corrupt and malicious input, SQL injection payloads in every API parameter, Host header rejection (only `localhost` and `127.0.0.1` are accepted, plus the deployment's own names on Vercel), method restriction, static-file traversal and telemetry lock |
| Frontend tests (Vitest) | 72 passed, including escaping of hostile dataset text and route-parameter filtering |
| Browser tests (Playwright with axe) | 24 passed: every page at 1366 × 768 and 390 × 844 with no script errors, no sideways scrolling and no serious or critical WCAG 2.1 A/AA problems; 3D views and full screen working; site icons load |
| Bandit | 0 high. 30 medium (B608) and 4 low (B311, B404, B603), all reviewed as false positives (below) |
| pip-audit on `backend/requirements.lock` | No known vulnerabilities |
| npm audit | 0 vulnerabilities |
| Licensed-data check (`git ls-files`) | No tracked data or database files |
| Gitleaks | Runs in the GitHub workflow on every push |
| Dependabot | Reports dependency updates and security advisories for Python, npm and GitHub Actions |

**Bandit B608 (SQL built from strings).** Each flagged query interpolates only code constants: `WHERE` fragments made of fixed column names and `?` placeholders (`Filters.round_conditions`), numbers from `criteria.py`, the fixed category list in `catalog.py`, and table and column names in `ingest.py`. All user-controlled and data-controlled values are bound parameters.

**Bandit B311 (standard random generator).** Used for the seeded bootstrap, which has no security purpose.

**Bandit B404 and B603 (subprocess).** `scripts/build_demo.py` runs `npm ci` and `npm run build` with fixed argument lists and no shell, so no outside input reaches the commands.

No system can be shown to be free of vulnerabilities; this records the checks that were run and their results.
