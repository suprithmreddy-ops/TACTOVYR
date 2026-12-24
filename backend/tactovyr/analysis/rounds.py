"""Round lists and single-round replays.

A replay combines the round's stored movement track (every player's position at
each snapshot the feed carried), its casts, kills, damage and spike events, and
the map outline, so the browser can play the round back on the schematic map.
"""

from __future__ import annotations

from typing import Any

import duckdb
import zstandard

from .. import criteria, jsonio
from .common import SETUP_START_MS, Filters, rows
from .tactical import map_geometry

MAX_TRACK_BYTES = 8 * 1024 * 1024


def round_list(con: duckdb.DuckDBPyConnection, f: Filters, habit: tuple[str, str, int, int] | None = None) -> dict[str, Any]:
    """Every round of a team on a map, in match order, with the score before it.

    ``habit`` is (side, ability, cx, cy) of a recurring cast location; rounds in
    which the team cast that ability from that cell in the pattern window are
    marked, using the same rule as the pattern analysis.
    """
    if not f.team_id or not f.map:
        raise ValueError("team_id and map are required")
    where, params = f.round_conditions("tr")
    habit_sql, habit_params = "FALSE", []
    if habit is not None:
        side, ability, cx, cy = habit
        cell = criteria.PATTERN_CELL_CM
        habit_sql = f"""(tr.side = ? AND EXISTS (
            SELECT 1 FROM casts c WHERE c.game_id = tr.game_id AND c.round_no = tr.round_no AND c.team_id = tr.team_id
              AND c.ability = ? AND c.x IS NOT NULL AND c.t_ms >= {SETUP_START_MS} AND c.t_ms < {criteria.OPENING_MS}
              AND CAST(floor(floor(c.x) / {cell}) AS INTEGER) = ? AND CAST(floor(floor(c.y) / {cell}) AS INTEGER) = ?))"""
        habit_params = [side, ability, cx, cy]
    found = rows(con, f"""
        WITH scored AS (
            SELECT game_id, round_no,
                   COALESCE(SUM(CAST(won AS INTEGER)) OVER w, 0) AS score_team,
                   COALESCE(SUM(CAST(NOT won AS INTEGER)) OVER w, 0) AS score_opponent
            FROM team_rounds WHERE team_id = ?
            WINDOW w AS (PARTITION BY game_id ORDER BY round_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
        )
        SELECT tr.game_id, tr.round_no, tr.series_id, CAST(CAST(tr.scheduled_start AS DATE) AS VARCHAR) AS date,
               tr.split, tr.side, tr.buy, tr.won, tr.win_type, tr.opponent_team_id,
               COALESCE(t.name, tr.opponent_team_id) AS opponent, g.game_number,
               s.score_team, s.score_opponent,
               EXISTS (SELECT 1 FROM round_tracks rt WHERE rt.game_id = tr.game_id AND rt.round_no = tr.round_no) AS has_track,
               {habit_sql} AS habit
        FROM team_rounds tr
        JOIN games g ON g.game_id = tr.game_id
        JOIN scored s ON s.game_id = tr.game_id AND s.round_no = tr.round_no
        LEFT JOIN teams t ON t.team_id = tr.opponent_team_id
        WHERE {where}
        ORDER BY tr.scheduled_start, tr.series_id, g.game_number, tr.round_no
    """, [f.team_id, *habit_params, *params])
    return {"team_id": f.team_id, "map": f.map, "rounds": found,
            "habit": None if habit is None else {"side": habit[0], "ability": habit[1], "cell": [habit[2], habit[3]],
                                                 "cell_cm": criteria.PATTERN_CELL_CM}}


def round_replay(con: duckdb.DuckDBPyConnection, game_id: str, round_no: int) -> dict[str, Any] | None:
    """Everything needed to play one round back, or None when the round is unknown."""
    info = rows(con, """
        SELECT r.game_id, r.round_no, r.series_id, r.attacker_team_id, r.defender_team_id, r.winner_team_id, r.win_type,
               r.end_ms - r.freeze_end_ms AS duration_ms, g.map, g.game_number,
               CAST(CAST(se.scheduled_start AS DATE) AS VARCHAR) AS date, se.event, se.split,
               COALESCE(ta.name, r.attacker_team_id) AS attacker_name, COALESCE(td.name, r.defender_team_id) AS defender_name
        FROM rounds r
        JOIN games g ON g.game_id = r.game_id AND g.valid AND g.finished
        JOIN series se ON se.series_id = r.series_id
        LEFT JOIN teams ta ON ta.team_id = r.attacker_team_id
        LEFT JOIN teams td ON td.team_id = r.defender_team_id
        WHERE r.game_id = ? AND r.round_no = ?
    """, [game_id, round_no])
    if not info:
        return None
    meta = info[0]
    score = con.execute("""
        SELECT COUNT(*) FILTER (WHERE winner_team_id = ?), COUNT(*) FILTER (WHERE winner_team_id = ?)
        FROM rounds WHERE game_id = ? AND round_no < ?
    """, [meta["attacker_team_id"], meta["defender_team_id"], game_id, round_no]).fetchone()
    meta["score_attacker"], meta["score_defender"] = (score[0], score[1]) if score else (0, 0)

    players = rows(con, """
        SELECT player_id, player_name, team_id, side, agent, main_weapon, armor, loadout
        FROM round_players WHERE game_id = ? AND round_no = ? AND agent IS NOT NULL
    """, [game_id, round_no])
    blob = con.execute("SELECT track FROM round_tracks WHERE game_id = ? AND round_no = ?", [game_id, round_no]).fetchone()
    track = None
    if blob is not None:
        raw = zstandard.ZstdDecompressor().decompress(blob[0], max_output_size=MAX_TRACK_BYTES)
        track = jsonio.loads(raw)
    casts = rows(con, """
        SELECT player_id, ability, category, t_ms, CAST(floor(x) AS BIGINT) AS x, CAST(floor(y) AS BIGINT) AS y
        FROM casts WHERE game_id = ? AND round_no = ? AND x IS NOT NULL ORDER BY t_ms
    """, [game_id, round_no])
    kills = rows(con, """
        SELECT killer_id, victim_id, weapon, first_kill, t_ms,
               CAST(floor(killer_x) AS BIGINT) AS killer_x, CAST(floor(killer_y) AS BIGINT) AS killer_y,
               CAST(floor(victim_x) AS BIGINT) AS victim_x, CAST(floor(victim_y) AS BIGINT) AS victim_y
        FROM kills WHERE game_id = ? AND round_no = ? ORDER BY t_ms
    """, [game_id, round_no])
    return {**meta, "geometry": map_geometry(con, meta["map"]), "players": players, "track": track,
            "casts": casts, "kills": kills}
