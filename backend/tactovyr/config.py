"""Runtime configuration read from environment variables.

The licensed match data never lives inside the project directory. It is read
from STL_DATA_DIR and the derived analytical database is written to
TACTOVYR_DB, which defaults to an ignored folder in the project.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    db_path: Path
    duckdb_memory_limit: str
    duckdb_threads: int


ENV_KEYS = ("STL_DATA_DIR", "TACTOVYR_DB", "TACTOVYR_DUCKDB_MEMORY", "TACTOVYR_DUCKDB_THREADS")


def read_env_file(path: Path) -> dict[str, str]:
    """Read the known settings from a .env file. Unknown keys are ignored."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = (part.strip() for part in line.split("=", 1))
        if key in ENV_KEYS:
            values[key] = value.strip('"').strip("'")
    return values


def _path(value: str) -> Path:
    path = Path(value)
    return path if path.is_absolute() else PROJECT_ROOT / path


def load_settings() -> Settings:
    # Real environment variables take precedence over the project's .env file.
    env = {**read_env_file(PROJECT_ROOT / ".env"), **{k: os.environ[k] for k in ENV_KEYS if k in os.environ}}
    data_dir = _path(env.get("STL_DATA_DIR", str(PROJECT_ROOT.parent / "grid-data")))
    db_path = _path(env.get("TACTOVYR_DB", str(PROJECT_ROOT / "var" / "tactovyr.duckdb")))
    return Settings(
        data_dir=data_dir.resolve(),
        db_path=db_path.resolve(),
        duckdb_memory_limit=_memory(env.get("TACTOVYR_DUCKDB_MEMORY", "1GB")),
        duckdb_threads=max(1, min(8, int(env.get("TACTOVYR_DUCKDB_THREADS", "2")))),
    )


def _memory(value: str) -> str:
    if not re.fullmatch(r"\d{1,5}(MB|GB)", value):
        raise ValueError("TACTOVYR_DUCKDB_MEMORY must look like 512MB or 2GB")
    return value
