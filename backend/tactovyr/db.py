"""DuckDB schema and connection handling.

Connections disable external file and network access and extension
autoloading. The API opens the database read-only; only ingestion writes.
"""

from __future__ import annotations

from pathlib import Path

import duckdb

from .config import Settings

SCHEMA_VERSION = 2

SCHEMA = """
CREATE TABLE IF NOT EXISTS schema_info (version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS series (
    series_id VARCHAR PRIMARY KEY, event VARCHAR, stage VARCHAR, scheduled_start TIMESTAMP,
    teams_label VARCHAR, split VARCHAR, source_file VARCHAR, supplement_file VARCHAR,
    file_sha256 VARCHAR, parser_version VARCHAR, ingested_at TIMESTAMP, stats VARCHAR
);
CREATE TABLE IF NOT EXISTS teams (team_id VARCHAR PRIMARY KEY, name VARCHAR);
CREATE TABLE IF NOT EXISTS games (
    series_id VARCHAR, game_id VARCHAR PRIMARY KEY, session INTEGER, game_number INTEGER, map VARCHAR,
    finished BOOLEAN, valid BOOLEAN, team1_id VARCHAR, team1_name VARCHAR, team1_score INTEGER,
    team2_id VARCHAR, team2_name VARCHAR, team2_score INTEGER, winner_team_id VARCHAR,
    min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE
);
CREATE TABLE IF NOT EXISTS rounds (
    series_id VARCHAR, game_id VARCHAR, round_no INTEGER, attacker_team_id VARCHAR, defender_team_id VARCHAR,
    winner_team_id VARCHAR, win_type VARCHAR, start_ms BIGINT, freeze_end_ms BIGINT, end_ms BIGINT,
    PRIMARY KEY (game_id, round_no)
);
CREATE TABLE IF NOT EXISTS round_players (
    series_id VARCHAR, game_id VARCHAR, round_no INTEGER, player_id VARCHAR, player_name VARCHAR,
    team_id VARCHAR, side VARCHAR, agent VARCHAR, money INTEGER, loadout INTEGER, main_weapon VARCHAR,
    has_operator BOOLEAN, armor VARCHAR
);
CREATE TABLE IF NOT EXISTS casts (
    series_id VARCHAR, event_id VARCHAR PRIMARY KEY, game_id VARCHAR, round_no INTEGER, player_id VARCHAR,
    team_id VARCHAR, side VARCHAR, agent VARCHAR, ability VARCHAR, category VARCHAR, t_ms BIGINT,
    occurred_ms BIGINT, grid_x DOUBLE, grid_y DOUBLE, x DOUBLE, y DOUBLE, z DOUBLE, view_x DOUBLE,
    view_y DOUBLE, pos_source VARCHAR, quality VARCHAR, low_rate BOOLEAN
);
CREATE TABLE IF NOT EXISTS kills (
    series_id VARCHAR, event_id VARCHAR PRIMARY KEY, game_id VARCHAR, round_no INTEGER, killer_id VARCHAR,
    killer_team VARCHAR, victim_id VARCHAR, victim_team VARCHAR, weapon VARCHAR, first_kill BOOLEAN,
    t_ms BIGINT, killer_x DOUBLE, killer_y DOUBLE, victim_x DOUBLE, victim_y DOUBLE
);
CREATE TABLE IF NOT EXISTS plants (
    series_id VARCHAR, event_id VARCHAR PRIMARY KEY, game_id VARCHAR, round_no INTEGER, player_id VARCHAR,
    team_id VARCHAR, t_ms BIGINT, x DOUBLE, y DOUBLE
);
CREATE TABLE IF NOT EXISTS round_tracks (
    series_id VARCHAR, game_id VARCHAR, round_no INTEGER, track BLOB, PRIMARY KEY (game_id, round_no)
);
CREATE TABLE IF NOT EXISTS occupancy (
    series_id VARCHAR, map VARCHAR, cx INTEGER, cy INTEGER, n INTEGER
);
"""

SERIES_TABLES = ("games", "rounds", "round_players", "casts", "kills", "plants", "round_tracks", "occupancy")


def _config(settings: Settings) -> dict[str, object]:
    return {
        "enable_external_access": False,
        "autoinstall_known_extensions": False,
        "autoload_known_extensions": False,
        "memory_limit": settings.duckdb_memory_limit,
        "threads": settings.duckdb_threads,
    }


IN_USE_SIGNS = ("lock", "being used by another process", "already open in")


class DatabaseInUse(RuntimeError):
    """The database file is open in another program, so it cannot be rebuilt now."""


def connect_writer(settings: Settings) -> duckdb.DuckDBPyConnection:
    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        con = duckdb.connect(str(settings.db_path), config=_config(settings))
    except duckdb.IOException as exc:
        # Linux and macOS report a conflicting lock; Windows reports a file in use.
        if not any(sign in str(exc).lower() for sign in IN_USE_SIGNS):
            raise
        raise DatabaseInUse(
            "The database is open in another program. Stop the TACTOVYR app, and close the database in "
            "DataGrip if it is open there, then run ingestion again."
        ) from None
    con.execute(SCHEMA)
    row = con.execute("SELECT version FROM schema_info").fetchone()
    if row is None:
        con.execute("INSERT INTO schema_info VALUES (?)", [SCHEMA_VERSION])
    elif row[0] == 1:
        # Version 2 only adds the replay tables, which SCHEMA has just created. Series are
        # re-read on the next ingestion because the parser version changed too.
        con.execute("UPDATE schema_info SET version = ?", [SCHEMA_VERSION])
    elif row[0] != SCHEMA_VERSION:
        con.close()
        raise RuntimeError("analytical database schema is out of date; delete it and ingest again")
    return con


def connect_reader(db_path: Path, settings: Settings) -> duckdb.DuckDBPyConnection:
    if not db_path.is_file():
        raise FileNotFoundError("analytical database not found; run ingestion first")
    con = duckdb.connect(str(db_path), read_only=True, config=_config(settings))
    # DuckDB shares one database instance per file within a process, so the
    # configuration may already be locked by an earlier reader.
    if not con.execute("SELECT current_setting('lock_configuration')").fetchone()[0]:
        con.execute("SET lock_configuration = true")
    return con
