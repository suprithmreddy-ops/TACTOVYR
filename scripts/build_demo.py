"""Build the hosted demo: generate the test dataset, load it and build the frontend.

Vercel runs this during each build. The dataset is the same generated one the
tests use, so the hosted demo never contains licensed match data.
"""

from __future__ import annotations

import importlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "tests" / "backend")]

from tactovyr.config import Settings  # noqa: E402
from tactovyr.ingest import ingest  # noqa: E402

DB_PATH = ROOT / "var" / "hosted" / "tactovyr.duckdb"
# The test dataset generator lives with the tests, outside the backend package.
feedgen = importlib.import_module("feedgen")


def build_database() -> None:
    DB_PATH.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(prefix="tactovyr-demo-") as work:
        settings = Settings(data_dir=Path(work) / "data", db_path=DB_PATH, duckdb_memory_limit="1GB", duckdb_threads=2)
        feedgen.write_dataset(settings.data_dir, seed=7)
        summary = ingest(settings, feedgen.TEST_SPLIT_EVENTS)
    if summary["failed"] or not summary["ingested"]:
        raise SystemExit(f"the test dataset could not be loaded: {summary}")
    print(f"Loaded {summary['ingested']} test series into {DB_PATH.relative_to(ROOT)}", flush=True)


def build_frontend() -> None:
    npm = shutil.which("npm")
    if npm is None:
        raise SystemExit("npm was not found, so the frontend cannot be built")
    frontend = ROOT / "frontend"
    subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=frontend, check=True)
    subprocess.run([npm, "run", "build"], cwd=frontend, check=True)


def main() -> None:
    build_database()
    build_frontend()


if __name__ == "__main__":
    main()
