from __future__ import annotations

import csv
import json
from pathlib import Path

import pytest

from feedgen import TEST_SPLIT_EVENTS
from tactovyr import ingest as ingest_module
from tactovyr.db import connect_reader
from tactovyr.ingest import choose_supplement_position, ingest

from conftest import make_settings


def test_every_selected_series_ingested(test_db) -> None:
    _, summary = test_db
    assert summary["failed"] == 0 and summary["ingested"] == summary["selected"] > 0


def test_round_counts_match_final_scores(con) -> None:
    mismatched = con.execute("""
        SELECT COUNT(*) FROM games g
        WHERE g.team1_score + g.team2_score <> (SELECT COUNT(*) FROM rounds r WHERE r.game_id = g.game_id)
    """).fetchone()[0]
    assert mismatched == 0


def test_round_winners_match_game_scores(con) -> None:
    wrong = con.execute("""
        SELECT COUNT(*) FROM games g
        WHERE g.team1_score <> (SELECT COUNT(*) FROM rounds r WHERE r.game_id = g.game_id AND r.winner_team_id = g.team1_id)
    """).fetchone()[0]
    assert wrong == 0


def test_reverted_and_restarted_events_removed(con) -> None:
    stats = [json.loads(s) for (s,) in con.execute("SELECT stats FROM series").fetchall()]
    assert sum(s["reverted_events"] for s in stats) > 0
    assert sum(s["unmatched_reverts"] for s in stats) == 0
    # The generator's reverted kills are at (5000, 5000); none may survive.
    assert con.execute("SELECT COUNT(*) FROM kills WHERE killer_x = 5000 AND killer_y = 5000").fetchone()[0] == 0
    # The abandoned first attempt of a restarted round cast from (5000, 5000).
    assert con.execute("SELECT COUNT(*) FROM casts WHERE grid_x = 5000 AND grid_y = 5000").fetchone()[0] == 0


def test_supplement_positions_preferred_with_grid_fallback(con) -> None:
    sources = dict(con.execute("SELECT pos_source, COUNT(*) FROM casts GROUP BY 1").fetchall())
    assert sources["supplement"] > 0 and sources["grid"] > 0
    assert con.execute("SELECT COUNT(*) FROM casts WHERE pos_source = 'grid' AND (x <> grid_x OR y <> grid_y)").fetchone()[0] == 0


def test_identifiers_stay_strings(con) -> None:
    types = dict(con.execute("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'casts'").fetchall())
    assert types["player_id"] == "VARCHAR" and types["team_id"] == "VARCHAR" and types["event_id"] == "VARCHAR"


def test_splits_are_chronological_and_series_level(con) -> None:
    spans = dict((s, (a, b)) for s, a, b in con.execute(
        "SELECT split, min(scheduled_start), max(scheduled_start) FROM series GROUP BY split").fetchall())
    assert spans["discovery"][1] < spans["tuning"][0] <= spans["tuning"][1] < spans["heldout"][0]
    leaks = con.execute("SELECT COUNT(*) FROM (SELECT series_id FROM team_rounds GROUP BY 1 HAVING COUNT(DISTINCT split) > 1)").fetchone()[0]
    assert leaks == 0


def test_rerun_skips_unchanged_series(test_db) -> None:
    settings, summary = test_db
    again = ingest(settings, TEST_SPLIT_EVENTS)
    assert again["skipped"] == summary["selected"] and again["ingested"] == 0


def test_interrupted_series_leaves_no_partial_rows(feed_dir: Path, tmp_path: Path, monkeypatch) -> None:
    settings = make_settings(feed_dir, tmp_path / "db.duckdb")
    original = ingest_module._insert

    def failing(con, table, rows, columns):
        if table == "kills":
            raise RuntimeError("simulated crash")
        return original(con, table, rows, columns)

    monkeypatch.setattr(ingest_module, "_insert", failing)
    with pytest.raises(RuntimeError):
        ingest(settings, TEST_SPLIT_EVENTS, limit=2)
    con = connect_reader(settings.db_path, settings)
    try:
        assert con.execute("SELECT COUNT(*) FROM series").fetchone()[0] == 0
        assert con.execute("SELECT COUNT(*) FROM rounds").fetchone()[0] == 0
    finally:
        con.close()
    monkeypatch.setattr(ingest_module, "_insert", original)
    assert ingest(settings, TEST_SPLIT_EVENTS, limit=2)["ingested"] == 2


def test_missing_supplement_is_tolerated(feed_dir: Path, tmp_path: Path) -> None:
    data = tmp_path / "data"
    (data / "val").mkdir(parents=True)
    (data / "meta").mkdir()
    (data / "meta" / "teams.csv").write_text((feed_dir / "meta" / "teams.csv").read_text())
    rows = list(csv.DictReader((feed_dir / "val" / "series.csv").open()))[:1]
    feed = rows[0]["file"]
    (data / feed).write_bytes((feed_dir / feed).read_bytes())
    rows[0]["ability_supplement"] = ""
    with (data / "val" / "series.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    settings = make_settings(data, tmp_path / "db.duckdb")
    assert ingest(settings, TEST_SPLIT_EVENTS)["ingested"] == 1


def test_malicious_index_path_is_refused(feed_dir: Path, tmp_path: Path) -> None:
    data = tmp_path / "data"
    (data / "val").mkdir(parents=True)
    (data / "meta").mkdir()
    (data / "meta" / "teams.csv").write_text("title,team_id,name\n")
    rows = list(csv.DictReader((feed_dir / "val" / "series.csv").open()))[:1]
    rows[0]["file"] = "../../etc/passwd"
    with (data / "val" / "series.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    summary = ingest(make_settings(data, tmp_path / "db.duckdb"), TEST_SPLIT_EVENTS)
    assert summary["failed"] == 1 and summary["ingested"] == 0


@pytest.mark.parametrize("record, expected", [
    ({"quality": "ok", "interpolated": {"position": {"x": 1, "y": 2, "z": 3}}}, (1.0, 2.0)),
    ({"quality": "gap_exceeded", "frame_before": {"offset_ms": -50, "position": {"x": 1, "y": 1, "z": 0}},
      "frame_after": {"offset_ms": 900, "position": {"x": 9, "y": 9, "z": 0}}}, (1.0, 1.0)),
    ({"quality": "missing_both", "interpolated": None}, None),
    ({"quality": "ok", "interpolated": {"position": {"x": "1", "y": 2, "z": 3}}}, None),
])
def test_supplement_quality_rules(record, expected) -> None:
    chosen = choose_supplement_position(record)
    assert (None if chosen is None else (chosen["x"], chosen["y"])) == expected


def test_ingesting_while_the_database_is_open_elsewhere_says_what_to_do(test_db, tmp_path, monkeypatch, capsys) -> None:
    """A running app holds the database; ingestion must explain that instead of failing with a trace."""
    import subprocess
    import sys
    import time

    from tactovyr import ingest as ingest_module

    db = tmp_path / "held.duckdb"
    holder = subprocess.Popen(
        [sys.executable, "-c", f"import duckdb, time; con = duckdb.connect({str(db)!r}); print('ready', flush=True); time.sleep(60)"],
        stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout is not None and holder.stdout.readline().strip() == "ready"
        monkeypatch.setenv("TACTOVYR_DB", str(db))
        monkeypatch.setenv("STL_DATA_DIR", str(test_db[0].data_dir))
        started = time.monotonic()
        assert ingest_module.main([]) == 2
        assert time.monotonic() - started < 30
        assert "Stop the TACTOVYR app" in capsys.readouterr().err
    finally:
        holder.kill()
        holder.wait()


@pytest.mark.parametrize("message", [
    'IO Error: Could not set lock on file "x.duckdb": Conflicting lock is held in python (PID 7)',
    'IO Error: Cannot open file "x.duckdb": The process cannot access the file because it is being used by '
    'another process.\n\nFile is already open in \nC:\\Python313\\python.exe (PID 7)',
])
def test_a_database_held_elsewhere_is_recognised_on_every_platform(tmp_path, monkeypatch, message) -> None:
    import duckdb

    from tactovyr.db import DatabaseInUse, connect_writer

    def held(*_args, **_kwargs):
        raise duckdb.IOException(message)

    monkeypatch.setattr(duckdb, "connect", held)
    with pytest.raises(DatabaseInUse):
        connect_writer(make_settings(tmp_path, tmp_path / "x.duckdb"))


def test_other_database_errors_are_not_reported_as_in_use(tmp_path, monkeypatch) -> None:
    import duckdb

    from tactovyr.db import connect_writer

    def broken(*_args, **_kwargs):
        raise duckdb.IOException("IO Error: disk full")

    monkeypatch.setattr(duckdb, "connect", broken)
    with pytest.raises(duckdb.IOException):
        connect_writer(make_settings(tmp_path, tmp_path / "x.duckdb"))
