"""Serve the API on generated test data: for the HTTP Client contract tests in CI, and for debugging without the licensed data.

The licensed match data cannot be used on CI machines, so this builds the test
fixture dataset (tests/backend/feedgen.py) into a temporary folder, ingests it
with the normal pipeline, and serves it on http://127.0.0.1:8765.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "tests" / "backend")]

import uvicorn  # noqa: E402
from feedgen import TEST_SPLIT_EVENTS, write_dataset  # noqa: E402

from tactovyr.api import create_app  # noqa: E402
from tactovyr.config import Settings  # noqa: E402
from tactovyr.ingest import ingest  # noqa: E402


def main() -> None:
    work = Path(tempfile.mkdtemp(prefix="tactovyr-contract-"))
    settings = Settings(data_dir=work / "data", db_path=work / "contract.duckdb", duckdb_memory_limit="1GB", duckdb_threads=2)
    print("Building the test dataset; this takes up to a minute...", flush=True)
    write_dataset(settings.data_dir, seed=7)
    if ingest(settings, TEST_SPLIT_EVENTS)["failed"]:
        raise SystemExit("test data could not be ingested")
    print("Ready: http://127.0.0.1:8765 (try /api/openings?team_id=9001)", flush=True)
    uvicorn.run(create_app(settings), host="127.0.0.1", port=8765, log_level="warning", access_log=False, server_header=False)


if __name__ == "__main__":
    main()
