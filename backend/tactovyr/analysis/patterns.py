"""Recurring utility location patterns.

A pattern is (team, map, side, ability, cell): the team cast that ability from
that PATTERN_CELL_CM grid cell during setup or the opening window of a round.
Its frequency is the share of the team's rounds on that map and side in which
it happened at least once. The league baseline is the same share across every
other team. Positions are cast positions, not landing positions.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import duckdb

from .. import criteria
from ..catalog import ANALYSED_CATEGORIES
from ..stats import wilson_interval
from .common import SETUP_START_MS, Filters, rows

CELL = criteria.PATTERN_CELL_CM


def occurrence_table(con: duckdb.DuckDBPyConnection, f: Filters) -> list[dict[str, Any]]:
    """Rounds per (team, map, side, ability, cell) in which the pattern occurred, plus team round totals."""
    where, params = f.round_conditions("tr")
    categories = ", ".join(f"'{c}'" for c in ANALYSED_CATEGORIES)
    return rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where}),
        hits AS (
            SELECT s.team_id, s.map, s.side, c.ability, any_value(c.category) AS category,
                   CAST(floor(c.x / {CELL}) AS INTEGER) AS cx, CAST(floor(c.y / {CELL}) AS INTEGER) AS cy,
                   COUNT(DISTINCT s.game_id || ':' || s.round_no) AS rounds_with,
                   COUNT(DISTINCT s.game_id || ':' || s.round_no) FILTER (WHERE s.won) AS wins_with,
                   COUNT(DISTINCT s.series_id) AS series_with
            FROM scope s
            JOIN casts c ON c.game_id = s.game_id AND c.round_no = s.round_no AND c.team_id = s.team_id
            WHERE c.x IS NOT NULL AND c.t_ms >= {SETUP_START_MS} AND c.t_ms < {criteria.OPENING_MS}
              AND c.category IN ({categories})
            GROUP BY s.team_id, s.map, s.side, c.ability, cx, cy
        ),
        totals AS (
            SELECT team_id, map, side, COUNT(*) AS rounds_total, COUNT(*) FILTER (WHERE won) AS wins_total,
                   COUNT(DISTINCT series_id) AS series_total
            FROM scope GROUP BY ALL
        ),
        league AS (
            SELECT map, side, ability, cx, cy, SUM(rounds_with) AS league_with FROM hits GROUP BY ALL
        ),
        league_totals AS (SELECT map, side, SUM(rounds_total) AS league_total FROM totals GROUP BY ALL)
        SELECT h.*, t.rounds_total, t.wins_total, t.series_total,
               l.league_with - h.rounds_with AS others_with, lt.league_total - t.rounds_total AS others_total
        FROM hits h
        JOIN totals t USING (team_id, map, side)
        JOIN league l USING (map, side, ability, cx, cy)
        JOIN league_totals lt USING (map, side)
    """, params)


def describe(row: dict[str, Any]) -> dict[str, Any]:
    """Add rates, intervals and the present/absent win-rate comparison to an occurrence row."""
    n, k = row["rounds_total"], row["rounds_with"]
    low, high = wilson_interval(k, n)
    others = row["others_total"] or 0
    without = n - k
    return {
        "ability": row["ability"],
        "category": row["category"],
        "cell": [row["cx"], row["cy"]],
        "cell_center": [(row["cx"] + 0.5) * CELL, (row["cy"] + 0.5) * CELL],
        "rounds_with": k,
        "rounds_total": n,
        "series_with": row["series_with"],
        "frequency": round(k / n, 4) if n else None,
        "frequency_ci": [round(low, 4), round(high, 4)],
        "league_frequency": round(row["others_with"] / others, 4) if others else None,
        "win_rate_with": round(row["wins_with"] / k, 4) if k else None,
        "win_rate_without": round((row["wins_total"] - row["wins_with"]) / without, 4) if without else None,
        "rounds_without": without,
        "distinctive": bool(others) and low > row["others_with"] / others,
    }


def team_patterns(con: duckdb.DuckDBPyConnection, f: Filters, min_freq: float) -> list[dict[str, Any]]:
    """Patterns for one team that clear the discovery thresholds in the filtered rounds."""
    found = []
    # The league baseline needs every team's rounds, so the team filter is applied afterwards.
    for row in occurrence_table(con, replace(f, team_id=None)):
        if row["team_id"] != f.team_id:
            continue
        if row["rounds_total"] < criteria.TENDENCY_MIN_ROUNDS or row["rounds_with"] < criteria.TENDENCY_MIN_OCCURRENCES:
            continue
        item = describe(row)
        if item["frequency"] is not None and item["frequency"] >= min_freq and item["distinctive"]:
            item.update(map=row["map"], side=row["side"])
            found.append(item)
    found.sort(key=lambda p: (-p["frequency"], -p["rounds_with"]))
    return found
