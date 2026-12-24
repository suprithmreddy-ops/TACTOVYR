"""Tactical Map: where a team casts utility and where its fights happen.

Positions are observed cast positions (supplement interpolation when
available, otherwise GRID's 2D position) and observed kill positions. Landing
points, smoke coverage and trajectories are not in the data and are not drawn.
The map outline is a footprint of every observed position on that map, not an
official map image.
"""

from __future__ import annotations

from typing import Any

import duckdb

from .. import criteria
from .common import SETUP_START_MS, Filters, rows, team_name
from .patterns import team_patterns

MAX_CASTS = 30000
MAX_ENGAGEMENTS = 10000
FOOTPRINT_CELL_CM = 200  # must match ingest.OCCUPANCY_CELL_CM
PHASES = {"setup": (SETUP_START_MS, 0), "opening": (0, criteria.OPENING_MS), "late": (criteria.OPENING_MS, None)}


def map_geometry(con: duckdb.DuckDBPyConnection, game_map: str) -> dict[str, Any]:
    bounds = rows(con, "SELECT min_x, min_y, max_x, max_y FROM map_bounds WHERE map = ?", [game_map])
    footprint = con.execute("SELECT cx, cy FROM map_footprint WHERE map = ? ORDER BY cx, cy", [game_map]).fetchall()
    return {
        "bounds": bounds[0] if bounds else None,
        "footprint_cell_cm": FOOTPRINT_CELL_CM,
        "footprint": [[cx, cy] for cx, cy in footprint],
    }


def tactical_map(con: duckdb.DuckDBPyConnection, f: Filters,
                 min_freq: float = criteria.TENDENCY_DEFAULT_MIN_FREQ) -> dict[str, Any]:
    """All casts and engagements of one team on one map, in compact arrays.

    Positions are floored to whole centimetres, never rounded, so a cast falls in
    the same grid cell in the browser as in the pattern analysis.

    Side, player, agent, ability, category and phase filters are applied by the
    client over this payload, so every filter combination uses the same data.
    """
    if not f.team_id or not f.map:
        raise ValueError("team_id and map are required")
    where, params = f.round_conditions("tr")

    round_rows = rows(con, f"""
        SELECT tr.series_id, tr.game_id, tr.round_no, tr.side, tr.won, tr.buy, tr.split,
               CAST(CAST(tr.scheduled_start AS DATE) AS VARCHAR) AS date
        FROM team_rounds tr WHERE {where}
        ORDER BY tr.scheduled_start, tr.game_id, tr.round_no
    """, params)
    round_index = {(r["game_id"], r["round_no"]): i for i, r in enumerate(round_rows)}

    cast_rows = con.execute(f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT c.game_id, c.round_no, c.player_id, c.agent, c.ability, c.category, c.t_ms,
               floor(c.x), floor(c.y), c.pos_source = 'grid', COALESCE(c.low_rate, FALSE)
        FROM casts c
        JOIN scope s ON s.game_id = c.game_id AND s.round_no = c.round_no AND s.team_id = c.team_id
        WHERE c.x IS NOT NULL AND c.t_ms >= {SETUP_START_MS}
        ORDER BY c.game_id, c.round_no, c.t_ms
        LIMIT {MAX_CASTS + 1}
    """, params).fetchall()
    truncated = len(cast_rows) > MAX_CASTS
    cast_rows = cast_rows[:MAX_CASTS]

    players = rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT rp.player_id AS id, any_value(rp.player_name) AS name, list(DISTINCT rp.agent ORDER BY rp.agent) AS agents
        FROM round_players rp JOIN scope s ON s.game_id = rp.game_id AND s.round_no = rp.round_no AND s.team_id = rp.team_id
        WHERE rp.agent IS NOT NULL
        GROUP BY rp.player_id ORDER BY name
    """, params)
    player_index = {p["id"]: i for i, p in enumerate(players)}
    abilities: list[dict[str, Any]] = []
    ability_index: dict[tuple[str, str], int] = {}
    casts = []
    for game_id, round_no, player_id, agent, ability, category, t_ms, x, y, from_grid, low_rate in cast_rows:
        key = (ability or "", agent or "")
        if key not in ability_index:
            ability_index[key] = len(abilities)
            abilities.append({"ability": ability, "agent": agent, "category": category})
        casts.append([round_index[(game_id, round_no)], player_index.get(player_id, -1), ability_index[key],
                      t_ms, x, y, int(from_grid), int(low_rate)])

    engagement_rows = con.execute(f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT k.game_id, k.round_no, k.killer_team = s.team_id AS won_duel, k.first_kill, k.weapon, k.t_ms,
               CASE WHEN k.killer_team = s.team_id THEN k.killer_id ELSE k.victim_id END AS player_id,
               round(CASE WHEN k.killer_team = s.team_id THEN k.killer_x ELSE k.victim_x END, 0) AS x,
               round(CASE WHEN k.killer_team = s.team_id THEN k.killer_y ELSE k.victim_y END, 0) AS y
        FROM kills k JOIN scope s ON s.game_id = k.game_id AND s.round_no = k.round_no
         AND (k.killer_team = s.team_id OR k.victim_team = s.team_id)
        WHERE k.killer_x IS NOT NULL AND k.victim_x IS NOT NULL AND k.killer_team <> k.victim_team
        ORDER BY k.game_id, k.round_no, k.t_ms
        LIMIT {MAX_ENGAGEMENTS}
    """, params).fetchall()
    weapons: list[str] = []
    engagements = []
    for game_id, round_no, won_duel, first_kill, weapon, t_ms, player_id, x, y in engagement_rows:
        weapon = weapon or "unknown"
        if weapon not in weapons:
            weapons.append(weapon)
        engagements.append([round_index[(game_id, round_no)], player_index.get(player_id, -1), int(bool(won_duel)),
                            int(bool(first_kill)), weapons.index(weapon), t_ms, x, y])

    sources = rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT COUNT(*) AS casts, COUNT(*) FILTER (WHERE c.pos_source = 'supplement') AS supplement,
               COUNT(*) FILTER (WHERE c.low_rate) AS low_rate, COUNT(*) FILTER (WHERE c.x IS NULL) AS no_position
        FROM casts c JOIN scope s ON s.game_id = c.game_id AND s.round_no = c.round_no AND s.team_id = c.team_id
    """, params)[0]

    patterns = team_patterns(con, Filters(team_id=f.team_id, map=f.map, splits=f.splits,
                                          date_from=f.date_from, date_to=f.date_to), min_freq)
    series_ids = sorted({r["series_id"] for r in round_rows})
    return {
        "team_id": f.team_id,
        "team_name": team_name(con, f.team_id),
        "map": f.map,
        "geometry": map_geometry(con, f.map),
        "rounds": round_rows,
        "players": players,
        "abilities": abilities,
        "weapons": weapons,
        "cast_columns": ["round", "player", "ability", "t_ms", "x", "y", "grid_position", "low_rate"],
        "casts": casts,
        "casts_truncated": truncated,
        "engagement_columns": ["round", "player", "won_duel", "first_kill", "weapon", "t_ms", "x", "y"],
        "engagements": engagements,
        "engagements_truncated": len(engagements) >= MAX_ENGAGEMENTS,
        "patterns": patterns[:30],
        "pattern_cell_cm": criteria.PATTERN_CELL_CM,
        "pattern_min_frequency": min_freq,
        "phases": {name: list(bounds) for name, bounds in PHASES.items()},
        "pattern_window": [SETUP_START_MS, criteria.OPENING_MS],
        "coverage": {
            "series": len(series_ids),
            "rounds": len(round_rows),
            "first_match": round_rows[0]["date"] if round_rows else None,
            "last_match": round_rows[-1]["date"] if round_rows else None,
            **sources,
        },
    }
