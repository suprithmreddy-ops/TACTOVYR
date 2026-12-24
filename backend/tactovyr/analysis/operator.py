"""Operator Profiler.

Possession is observed once per round: the player's inventory when the buy
phase ends. A kill credited to the Operator proves the weapon was used at that
moment. Neither proves the player kept the Operator for the whole round, and an
engagement position is a single point, not a movement history.
"""

from __future__ import annotations

from typing import Any

import duckdb

from ..stats import wilson_interval
from .common import Filters, rate, rows, team_name
from .tactical import map_geometry

ENGAGEMENT_CELL_CM = 600
MAX_POINTS = 2000


def operator_profile(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    if not f.team_id:
        raise ValueError("team_id is required")
    where, params = f.round_conditions("tr")

    players = rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where}),
        player_rounds AS (
            SELECT rp.player_id, any_value(rp.player_name) AS name, s.side, s.buy, s.split, s.won, rp.has_operator,
                   rp.agent, s.game_id, s.round_no, s.series_id
            FROM scope s JOIN round_players rp
              ON rp.game_id = s.game_id AND rp.round_no = s.round_no AND rp.team_id = s.team_id
            WHERE rp.agent IS NOT NULL
            GROUP BY ALL
        ),
        kills_in AS (
            SELECT k.killer_id AS player_id, COUNT(*) AS kills,
                   COUNT(*) FILTER (WHERE k.weapon = 'operator') AS operator_kills,
                   COUNT(*) FILTER (WHERE k.first_kill) AS first_kills,
                   COUNT(*) FILTER (WHERE k.first_kill AND k.weapon = 'operator') AS operator_first_kills
            FROM kills k JOIN scope s ON s.game_id = k.game_id AND s.round_no = k.round_no AND s.team_id = k.killer_team
            GROUP BY ALL
        ),
        opening_deaths AS (
            SELECT k.victim_id AS player_id, COUNT(*) AS first_deaths,
                   COUNT(*) FILTER (WHERE pr.has_operator) AS first_deaths_with_operator_round
            FROM kills k
            JOIN scope s ON s.game_id = k.game_id AND s.round_no = k.round_no AND s.team_id = k.victim_team
            JOIN round_players pr ON pr.game_id = k.game_id AND pr.round_no = k.round_no AND pr.player_id = k.victim_id
            WHERE k.first_kill GROUP BY ALL
        )
        SELECT p.player_id, any_value(p.name) AS name, COUNT(*) AS rounds,
               COUNT(*) FILTER (WHERE p.has_operator) AS operator_rounds,
               COUNT(*) FILTER (WHERE p.side = 'attacker') AS attack_rounds,
               COUNT(*) FILTER (WHERE p.side = 'attacker' AND p.has_operator) AS attack_operator_rounds,
               COUNT(*) FILTER (WHERE p.side = 'defender') AS defense_rounds,
               COUNT(*) FILTER (WHERE p.side = 'defender' AND p.has_operator) AS defense_operator_rounds,
               COUNT(*) FILTER (WHERE p.buy = 'full') AS full_buy_rounds,
               COUNT(*) FILTER (WHERE p.buy = 'full' AND p.has_operator) AS full_buy_operator_rounds,
               COUNT(*) FILTER (WHERE p.split = 'discovery') AS discovery_rounds,
               COUNT(*) FILTER (WHERE p.split = 'discovery' AND p.has_operator) AS discovery_operator_rounds,
               COUNT(*) FILTER (WHERE p.split = 'heldout') AS heldout_rounds,
               COUNT(*) FILTER (WHERE p.split = 'heldout' AND p.has_operator) AS heldout_operator_rounds,
               COUNT(*) FILTER (WHERE p.has_operator AND p.won) AS operator_round_wins,
               mode(p.agent) AS main_agent,
               COUNT(DISTINCT p.series_id) AS series,
               any_value(COALESCE(ki.kills, 0)) AS kills, any_value(COALESCE(ki.operator_kills, 0)) AS operator_kills,
               any_value(COALESCE(ki.first_kills, 0)) AS first_kills,
               any_value(COALESCE(ki.operator_first_kills, 0)) AS operator_first_kills,
               any_value(COALESCE(od.first_deaths, 0)) AS first_deaths,
               any_value(COALESCE(od.first_deaths_with_operator_round, 0)) AS first_deaths_operator_round
        FROM player_rounds p
        LEFT JOIN kills_in ki USING (player_id)
        LEFT JOIN opening_deaths od USING (player_id)
        GROUP BY p.player_id
        ORDER BY operator_rounds DESC, rounds DESC
    """, params)
    for p in players:
        low, high = wilson_interval(p["operator_rounds"], p["rounds"])
        p.update(
            operator_rate=rate(p["operator_rounds"], p["rounds"]),
            operator_rate_ci=[round(low, 4), round(high, 4)],
            attack_operator_rate=rate(p["attack_operator_rounds"], p["attack_rounds"]),
            defense_operator_rate=rate(p["defense_operator_rounds"], p["defense_rounds"]),
            full_buy_operator_rate=rate(p["full_buy_operator_rounds"], p["full_buy_rounds"]),
            discovery_operator_rate=rate(p["discovery_operator_rounds"], p["discovery_rounds"]),
            heldout_operator_rate=rate(p["heldout_operator_rounds"], p["heldout_rounds"]),
            operator_round_win_rate=rate(p["operator_round_wins"], p["operator_rounds"]),
        )

    by_map = rows(con, f"""
        SELECT tr.map, tr.side, COUNT(*) AS rounds, COUNT(*) FILTER (WHERE tr.operators > 0) AS operator_rounds,
               COUNT(*) FILTER (WHERE tr.buy = 'full') AS full_rounds,
               COUNT(*) FILTER (WHERE tr.buy = 'full' AND tr.operators > 0) AS full_operator_rounds,
               COUNT(*) FILTER (WHERE tr.buy = 'full' AND tr.operators > 0 AND tr.won) AS full_operator_wins,
               COUNT(*) FILTER (WHERE tr.buy = 'full' AND tr.operators = 0 AND tr.won) AS full_no_operator_wins
        FROM team_rounds tr WHERE {where} GROUP BY ALL ORDER BY tr.map, tr.side
    """, params)
    for m in by_map:
        no_op = m["full_rounds"] - m["full_operator_rounds"]
        m.update(
            operator_rate=rate(m["operator_rounds"], m["rounds"]),
            full_buy_operator_rate=rate(m["full_operator_rounds"], m["full_rounds"]),
            full_win_rate_with_operator=rate(m["full_operator_wins"], m["full_operator_rounds"]),
            full_win_rate_without_operator=rate(m["full_no_operator_wins"], no_op),
            full_rounds_without_operator=no_op,
        )

    by_buy = rows(con, f"""
        SELECT tr.buy, COUNT(*) AS rounds, COUNT(*) FILTER (WHERE tr.operators > 0) AS operator_rounds
        FROM team_rounds tr WHERE {where} GROUP BY ALL ORDER BY tr.buy
    """, params)
    for b in by_buy:
        b["operator_rate"] = rate(b["operator_rounds"], b["rounds"])

    player_clause = "AND k.killer_id = ?" if f.player_id else ""
    engagement_params = params + ([f.player_id] if f.player_id else [])
    engagements = rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT k.event_id, k.series_id, k.game_id, k.round_no, s.map, s.side, k.killer_id,
               rp.player_name AS killer_name, k.first_kill, k.t_ms,
               round(k.killer_x, 0) AS x, round(k.killer_y, 0) AS y,
               round(k.victim_x, 0) AS victim_x, round(k.victim_y, 0) AS victim_y
        FROM kills k JOIN scope s ON s.game_id = k.game_id AND s.round_no = k.round_no AND s.team_id = k.killer_team
        LEFT JOIN round_players rp ON rp.game_id = k.game_id AND rp.round_no = k.round_no AND rp.player_id = k.killer_id
        WHERE k.weapon = 'operator' AND k.killer_x IS NOT NULL {player_clause}
        ORDER BY k.series_id, k.game_id, k.round_no, k.t_ms
        LIMIT {MAX_POINTS}
    """, engagement_params)

    hotspots: dict[tuple[str, str, int, int], dict[str, Any]] = {}
    for e in engagements:
        key = (e["map"], e["side"], int(e["x"] // ENGAGEMENT_CELL_CM), int(e["y"] // ENGAGEMENT_CELL_CM))
        spot = hotspots.setdefault(key, {"map": key[0], "side": key[1], "cell": [key[2], key[3]],
                                         "cell_center": [(key[2] + 0.5) * ENGAGEMENT_CELL_CM,
                                                         (key[3] + 0.5) * ENGAGEMENT_CELL_CM],
                                         "kills": 0, "first_kills": 0, "players": set(), "series": set()})
        spot["kills"] += 1
        spot["first_kills"] += int(bool(e["first_kill"]))
        spot["players"].add(e["killer_name"] or e["killer_id"])
        spot["series"].add(e["series_id"])
    recurring = []
    for spot in hotspots.values():
        if len(spot["series"]) >= 2 and spot["kills"] >= 3:
            spot["players"] = sorted(spot["players"])
            spot["series"] = len(spot["series"])
            recurring.append(spot)
    recurring.sort(key=lambda s: -s["kills"])

    total_rounds = sum(m["rounds"] for m in by_map)
    return {
        "geometry": map_geometry(con, f.map) if f.map else None,
        "team_id": f.team_id,
        "team_name": team_name(con, f.team_id),
        "rounds": total_rounds,
        "players": players,
        "by_map": by_map,
        "by_buy": by_buy,
        "engagements": engagements,
        "engagements_truncated": len(engagements) >= MAX_POINTS,
        "recurring_engagements": recurring[:12],
        "engagement_cell_cm": ENGAGEMENT_CELL_CM,
    }
