from __future__ import annotations

from pathlib import Path

import pytest

from tactovyr import config


def test_env_file_reads_known_keys_only(tmp_path: Path) -> None:
    env = tmp_path / ".env"
    env.write_text('# comment\nSTL_DATA_DIR="../data"\nPATH=/evil\nTACTOVYR_DUCKDB_THREADS = 3\n')
    assert config.read_env_file(env) == {"STL_DATA_DIR": "../data", "TACTOVYR_DUCKDB_THREADS": "3"}


def test_environment_overrides_and_limits(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setattr(config, "PROJECT_ROOT", tmp_path)
    (tmp_path / ".env").write_text("TACTOVYR_DB=var/x.duckdb\nTACTOVYR_DUCKDB_THREADS=64\n")
    monkeypatch.setenv("STL_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("TACTOVYR_DB", raising=False)
    monkeypatch.delenv("TACTOVYR_DUCKDB_THREADS", raising=False)
    settings = config.load_settings()
    assert settings.data_dir == (tmp_path / "data").resolve()
    assert settings.db_path == (tmp_path / "var" / "x.duckdb").resolve()
    assert settings.duckdb_threads == 8


def test_memory_setting_is_validated(monkeypatch) -> None:
    monkeypatch.setenv("TACTOVYR_DUCKDB_MEMORY", "1GB'; INSTALL httpfs; --")
    with pytest.raises(ValueError):
        config.load_settings()


def test_hosted_demo_requirements_match_the_pinned_list() -> None:
    from tactovyr.config import PROJECT_ROOT

    def packages(name: str) -> list[str]:
        lines = (PROJECT_ROOT / name).read_text(encoding="utf-8").splitlines()
        return sorted(line.strip() for line in lines if line.strip() and not line.lstrip().startswith("#"))

    assert packages("requirements.txt") == packages("backend/requirements.lock")
