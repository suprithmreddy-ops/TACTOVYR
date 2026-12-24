"""Ingest selected VALORANT series into the local analytical database.

Series are chosen from ``val/series.csv`` by event, never by listing
directories. Each series is written in its own transaction, so an interrupted
run leaves complete series only and a rerun skips series whose source file
hash and parser version are unchanged.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import logging
import re
import sys
import time
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import zstandard

from . import criteria, jsonio
from .config import Settings, load_settings
from .db import SERIES_TABLES, DatabaseInUse, connect_writer
from .reader import SERIES_FILE, SUPPLEMENT_FILE, DataFileError, iter_json, resolve_data_file
from .replay import SeriesReplay, SeriesResult, as_id

PARSER_VERSION = "6"
OCCUPANCY_CELL_CM = 200
TRACK_LEVEL = 6
MAX_INDEX_BYTES = 16 * 1024 * 1024
SERIES_ID = re.compile(r"^\d{1,12}$")
LOW_RATE_SPAN_MS = 600

log = logging.getLogger("tactovyr.ingest")


def read_index(data_dir: Path, name: str) -> Iterator[dict[str, str]]:
    path = (data_dir / name).resolve()
    if not path.is_relative_to(data_dir) or not path.is_file() or path.stat().st_size > MAX_INDEX_BYTES:
        raise DataFileError(f"missing or invalid index file {name}")
    with path.open(newline="", encoding="utf-8") as handle:
        yield from csv.DictReader(handle)


def select_series(data_dir: Path, events: tuple[str, ...]) -> list[dict[str, str]]:
    chosen = []
    for row in read_index(data_dir, "val/series.csv"):
        if row.get("event") in events and SERIES_ID.fullmatch(row.get("series_id", "")):
            chosen.append(row)
    return chosen


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def load_supplement(path: Path | None, series_id: str) -> dict[str, dict[str, Any]]:
    """Map GRID event ID to the cast position from the ability supplement."""
    if path is None:
        return {}
    casts: dict[str, dict[str, Any]] = {}
    for record in iter_json(path):
        if record.get("in_grid") is not True or as_id(record.get("series_id")) != series_id:
            continue
        event_id = as_id(record.get("grid_event_id"))
        if not event_id:
            continue
        chosen = choose_supplement_position(record)
        if chosen is not None:
            casts[event_id] = chosen
    return casts


def _vec(value: Any) -> tuple[float, float, float] | None:
    if not isinstance(value, dict):
        return None
    out = []
    for axis in ("x", "y", "z"):
        number = value.get(axis)
        if not isinstance(number, (int, float)) or isinstance(number, bool) or abs(number) > 1e6:
            return None
        out.append(float(number))
    return out[0], out[1], out[2]


def choose_supplement_position(record: dict[str, Any]) -> dict[str, Any] | None:
    """Pick the caster position following the supplement's quality rules."""
    quality = record.get("quality")
    before, after = record.get("frame_before"), record.get("frame_after")
    low_rate = False
    if isinstance(before, dict) and isinstance(after, dict):
        span = after.get("offset_ms", 0) - before.get("offset_ms", 0)
        low_rate = isinstance(span, (int, float)) and span > LOW_RATE_SPAN_MS

    source: dict[str, Any] | None = None
    if quality in ("ok", "missing_after", "missing_before"):
        source = record.get("interpolated")
    elif quality == "gap_exceeded" and isinstance(before, dict) and isinstance(after, dict):
        source = before if abs(before.get("offset_ms", 1e9)) <= abs(after.get("offset_ms", 1e9)) else after
    if not isinstance(source, dict):
        return None
    position, view = _vec(source.get("position")), _vec(source.get("view"))
    if position is None:
        return None
    return {
        "x": position[0], "y": position[1], "z": position[2],
        "view_x": view[0] if view else None, "view_y": view[1] if view else None,
        "quality": str(quality)[:20], "low_rate": low_rate,
    }


def _insert(con: duckdb.DuckDBPyConnection, table: str, rows: list[dict[str, Any]], columns: list[str]) -> None:
    if not rows:
        return
    # Multi-row parameterized statements are far faster in DuckDB than executemany.
    row_placeholder = "(" + ", ".join("?" for _ in columns) + ")"
    batch = max(1, 1000 // len(columns))
    for start in range(0, len(rows), batch):
        chunk = rows[start:start + batch]
        params = [row.get(column) for row in chunk for column in columns]
        con.execute(
            f"INSERT INTO {table} ({', '.join(columns)}) VALUES {', '.join(row_placeholder for _ in chunk)}",
            params,
        )


def write_series(con: duckdb.DuckDBPyConnection, row: dict[str, str], split: str, result: SeriesResult,
                 supplement: dict[str, dict[str, Any]], sha: str, supplement_file: str | None) -> None:
    sid = result.series_id
    valid_games = {g["game_id"] for g in result.games}
    matched = 0
    for cast in result.casts:
        cast["series_id"] = sid
        found = supplement.get(cast["event_id"])
        if found:
            matched += 1
            cast.update(found)
            cast["pos_source"] = "supplement"
        elif cast["grid_x"] is not None:
            cast.update({"x": cast["grid_x"], "y": cast["grid_y"], "pos_source": "grid", "quality": None, "low_rate": None})
    stats = dict(result.stats, supplement_matches=matched, casts=len(result.casts), tracks=len(result.tracks))
    game_maps = {g["game_id"]: g["map"] for g in result.games}
    compressor = zstandard.ZstdCompressor(level=TRACK_LEVEL)
    tracks = [{"series_id": sid, "game_id": t["game_id"], "round_no": t["round_no"],
               "track": compressor.compress(jsonio.dumps(t["track"]))}
              for t in result.tracks if t["game_id"] in valid_games]
    occupancy = occupancy_cells(result.tracks, game_maps, sid)
    for collection in (result.games, result.rounds, result.round_players, result.kills, result.plants):
        for item in collection:
            item["series_id"] = sid

    con.execute("BEGIN TRANSACTION")
    try:
        for table in SERIES_TABLES:
            con.execute(f"DELETE FROM {table} WHERE series_id = ?", [sid])
        con.execute("DELETE FROM series WHERE series_id = ?", [sid])
        _insert(con, "games", result.games, ["series_id", "game_id", "session", "game_number", "map", "finished", "valid",
                                             "team1_id", "team1_name", "team1_score", "team2_id", "team2_name",
                                             "team2_score", "winner_team_id", "min_x", "min_y", "max_x", "max_y"])
        _insert(con, "rounds", result.rounds, ["series_id", "game_id", "round_no", "attacker_team_id", "defender_team_id",
                                               "winner_team_id", "win_type", "start_ms", "freeze_end_ms", "end_ms"])
        _insert(con, "round_players", result.round_players, ["series_id", "game_id", "round_no", "player_id", "player_name",
                                                             "team_id", "side", "agent", "money", "loadout", "main_weapon",
                                                             "has_operator", "armor"])
        _insert(con, "casts", [c for c in result.casts if c["game_id"] in valid_games],
                ["series_id", "event_id", "game_id", "round_no", "player_id", "team_id", "side", "agent", "ability",
                 "category", "t_ms", "occurred_ms", "grid_x", "grid_y", "x", "y", "z", "view_x", "view_y", "pos_source",
                 "quality", "low_rate"])
        _insert(con, "kills", result.kills, ["series_id", "event_id", "game_id", "round_no", "killer_id", "killer_team",
                                             "victim_id", "victim_team", "weapon", "first_kill", "t_ms", "killer_x",
                                             "killer_y", "victim_x", "victim_y"])
        _insert(con, "plants", result.plants, ["series_id", "event_id", "game_id", "round_no", "player_id", "team_id",
                                               "t_ms", "x", "y"])
        _insert(con, "round_tracks", tracks, ["series_id", "game_id", "round_no", "track"])
        _insert(con, "occupancy", occupancy, ["series_id", "map", "cx", "cy", "n"])
        scheduled = row.get("scheduled_start") or None
        con.execute(
            "INSERT INTO series VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [sid, row.get("event"), row.get("stage"), scheduled, row.get("teams"), split, row.get("file"),
             supplement_file, sha, PARSER_VERSION, datetime.now(timezone.utc).replace(tzinfo=None), json.dumps(stats)],
        )
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise


def occupancy_cells(tracks: list[dict[str, Any]], game_maps: dict[str, str], series_id: str) -> list[dict[str, Any]]:
    """How often living players stood in each grid cell of each map: the walkable area."""
    counts: dict[tuple[str, int, int], int] = {}
    for item in tracks:
        game_map = game_maps.get(item["game_id"])
        if game_map is None:
            continue
        for frame in item["track"]["frames"]:
            for i in range(1, len(frame), 3):
                x, y, health = frame[i], frame[i + 1], frame[i + 2]
                if x is None or y is None or health is None or health < 0:
                    continue
                key = (game_map, x // OCCUPANCY_CELL_CM, y // OCCUPANCY_CELL_CM)
                counts[key] = counts.get(key, 0) + 1
    return [{"series_id": series_id, "map": m, "cx": cx, "cy": cy, "n": n} for (m, cx, cy), n in counts.items()]


def already_ingested(con: duckdb.DuckDBPyConnection, series_id: str, sha: str) -> bool:
    found = con.execute("SELECT file_sha256, parser_version FROM series WHERE series_id = ?", [series_id]).fetchone()
    return found is not None and found[0] == sha and found[1] == PARSER_VERSION


def load_reference_tables(con: duckdb.DuckDBPyConnection, data_dir: Path) -> None:
    teams = [(r["team_id"], r["name"][:60]) for r in read_index(data_dir, "meta/teams.csv")
             if r.get("title") == "val" and SERIES_ID.fullmatch(r.get("team_id", ""))]
    con.execute("BEGIN TRANSACTION")
    con.execute("DELETE FROM teams")
    if teams:
        con.executemany("INSERT INTO teams VALUES (?, ?)", teams)
    con.execute("COMMIT")


def rebuild_derived(con: duckdb.DuckDBPyConnection) -> None:
    """Build team_rounds: one row per team per round with context shared by every module."""
    con.execute(f"""
        CREATE OR REPLACE TABLE team_rounds AS
        WITH loadouts AS (
            SELECT game_id, round_no, team_id,
                   SUM(COALESCE(loadout, 0)) AS loadout_total,
                   COUNT(*) FILTER (WHERE has_operator) AS operators,
                   COUNT(*) AS players
            FROM round_players GROUP BY ALL
        ), sides AS (
            SELECT r.*, unnest([r.attacker_team_id, r.defender_team_id]) AS team_id,
                   unnest(['attacker', 'defender']) AS side,
                   unnest([r.defender_team_id, r.attacker_team_id]) AS opponent_team_id
            FROM rounds r
        ), first_kills AS (
            SELECT game_id, round_no, any_value(killer_team) AS team_id
            FROM kills WHERE first_kill GROUP BY ALL
        )
        SELECT s.series_id, se.split, se.event, se.scheduled_start, g.map, s.game_id, s.round_no, s.team_id, s.side,
               s.opponent_team_id, s.winner_team_id = s.team_id AS won, s.win_type,
               l.loadout_total, l.operators, o.loadout_total AS opp_loadout_total, o.operators AS opp_operators,
               CASE WHEN s.round_no IN ({", ".join(str(r) for r in sorted(criteria.PISTOL_ROUNDS))}) THEN 'pistol'
                    WHEN l.loadout_total >= {criteria.FULL_BUY_MIN} THEN 'full'
                    WHEN l.loadout_total >= {criteria.HALF_BUY_MIN} THEN 'half' ELSE 'eco' END AS buy,
               CASE WHEN s.round_no IN ({", ".join(str(r) for r in sorted(criteria.PISTOL_ROUNDS))}) THEN 'pistol'
                    WHEN o.loadout_total >= {criteria.FULL_BUY_MIN} THEN 'full'
                    WHEN o.loadout_total >= {criteria.HALF_BUY_MIN} THEN 'half' ELSE 'eco' END AS opp_buy,
               s.end_ms - s.freeze_end_ms AS duration_ms,
               EXISTS (SELECT 1 FROM plants p WHERE p.game_id = s.game_id AND p.round_no = s.round_no) AS planted,
               fk.team_id = s.team_id AS first_kill
        FROM sides s
        JOIN games g ON g.game_id = s.game_id AND g.valid AND g.finished
        JOIN series se ON se.series_id = s.series_id
        LEFT JOIN loadouts l ON l.game_id = s.game_id AND l.round_no = s.round_no AND l.team_id = s.team_id
        LEFT JOIN loadouts o ON o.game_id = s.game_id AND o.round_no = s.round_no AND o.team_id = s.opponent_team_id
        LEFT JOIN first_kills fk ON fk.game_id = s.game_id AND fk.round_no = s.round_no
    """)
    con.execute("""
        CREATE OR REPLACE TABLE map_bounds AS
        SELECT map, min(min_x) AS min_x, min(min_y) AS min_y, max(max_x) AS max_x, max(max_y) AS max_y
        FROM games WHERE min_x IS NOT NULL GROUP BY map
    """)
    # The walkable area of each map: cells where players stood, plus cast and kill
    # positions for data without movement. Rarely visited cells are dropped as noise.
    con.execute(f"""
        CREATE OR REPLACE TABLE map_footprint AS
        WITH pts AS (
            SELECT g.map, x, y FROM casts c JOIN games g USING (game_id) WHERE x IS NOT NULL
            UNION ALL SELECT g.map, killer_x, killer_y FROM kills k JOIN games g USING (game_id) WHERE killer_x IS NOT NULL
            UNION ALL SELECT g.map, victim_x, victim_y FROM kills k JOIN games g USING (game_id) WHERE victim_x IS NOT NULL
        ), cells AS (
            SELECT map, CAST(floor(x / {OCCUPANCY_CELL_CM}) AS INTEGER) AS cx,
                   CAST(floor(y / {OCCUPANCY_CELL_CM}) AS INTEGER) AS cy, COUNT(*) AS n
            FROM pts GROUP BY ALL
            UNION ALL SELECT map, cx, cy, SUM(n) FROM occupancy GROUP BY ALL
        )
        SELECT map, cx, cy, SUM(n) AS n FROM cells GROUP BY ALL HAVING SUM(n) >= 3
    """)


def ingest(settings: Settings, split_events: dict[str, tuple[str, ...]] | None = None,
           limit: int | None = None) -> dict[str, Any]:
    mapping = split_events or criteria.SPLIT_EVENTS
    events = tuple(e for split in criteria.SPLIT_ORDER for e in mapping.get(split, ()))
    data_dir = settings.data_dir
    rows = select_series(data_dir, events)[:limit] if limit else select_series(data_dir, events)
    con = connect_writer(settings)
    summary = {"selected": len(rows), "ingested": 0, "skipped": 0, "failed": 0, "seconds": 0.0}
    started = time.monotonic()
    try:
        load_reference_tables(con, data_dir)
        for row in rows:
            sid = row["series_id"]
            split = criteria.split_for_event(row["event"], mapping) or "unassigned"
            try:
                feed = resolve_data_file(data_dir, row["file"], SERIES_FILE)
                supplement_path = None
                if row.get("ability_supplement"):
                    supplement_path = resolve_data_file(data_dir, row["ability_supplement"], SUPPLEMENT_FILE)
                sha = file_sha256(feed)
                if already_ingested(con, sid, sha):
                    summary["skipped"] += 1
                    continue
                result = SeriesReplay(sid).feed(iter_json(feed))
                supplement = load_supplement(supplement_path, sid)
                write_series(con, row, split, result, supplement, sha, row.get("ability_supplement") or None)
                summary["ingested"] += 1
                log.info("series %s: %d games, %d rounds", sid, len(result.games), len(result.rounds))
            except (DataFileError, ValueError) as exc:
                summary["failed"] += 1
                log.warning("series %s skipped: %s", sid, exc)
        rebuild_derived(con)
        con.execute("CHECKPOINT")
    finally:
        con.close()
    summary["seconds"] = round(time.monotonic() - started, 1)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Ingest VALORANT series into the TACTOVYR database.")
    parser.add_argument("--limit", type=int, default=None, help="ingest at most this many series")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    settings = load_settings()
    try:
        summary = ingest(settings, criteria.SPLIT_EVENTS, args.limit)
    except DatabaseInUse as exc:
        print(exc, file=sys.stderr)
        return 2
    print(json.dumps(summary))
    return 1 if summary["failed"] and not summary["ingested"] else 0


if __name__ == "__main__":
    sys.exit(main())
