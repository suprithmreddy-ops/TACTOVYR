from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from tactovyr.config import Settings  # noqa: E402
from tactovyr.ingest import ingest  # noqa: E402
from feedgen import TEST_SPLIT_EVENTS, write_dataset  # noqa: E402


def make_settings(data_dir: Path, db_path: Path) -> Settings:
    return Settings(data_dir=data_dir.resolve(), db_path=db_path, duckdb_memory_limit="512MB", duckdb_threads=1)


@pytest.fixture(scope="session")
def feed_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("feed-data")
    write_dataset(out, seed=11)
    return out


@pytest.fixture(scope="session")
def test_db(feed_dir: Path, tmp_path_factory: pytest.TempPathFactory) -> tuple[Settings, dict]:
    db = tmp_path_factory.mktemp("db") / "test.duckdb"
    settings = make_settings(feed_dir, db)
    summary = ingest(settings, TEST_SPLIT_EVENTS)
    return settings, summary


@pytest.fixture()
def con(test_db):
    from tactovyr.db import connect_reader

    settings, _ = test_db
    connection = connect_reader(settings.db_path, settings)
    yield connection
    connection.close()
