"""Filters and query helpers shared by every analysis module."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any

import duckdb

from .. import criteria

SETUP_START_MS = -60_000  # buy phase casts count as setup for the round they precede


@dataclass(frozen=True)
class Filters:
    team_id: str | None = None
    map: str | None = None
    side: str | None = None
    splits: tuple[str, ...] = field(default_factory=lambda: criteria.SPLIT_ORDER)
    date_from: date | None = None
    date_to: date | None = None
    player_id: str | None = None

    def round_conditions(self, alias: str = "tr") -> tuple[str, list[Any]]:
        """WHERE clause over team_rounds for the team, map, side, split and date filters."""
        clauses = [f"{alias}.split IN ({', '.join('?' for _ in self.splits)})"]
        params: list[Any] = list(self.splits)
        if self.team_id:
            clauses.append(f"{alias}.team_id = ?")
            params.append(self.team_id)
        if self.map:
            clauses.append(f"{alias}.map = ?")
            params.append(self.map)
        if self.side:
            clauses.append(f"{alias}.side = ?")
            params.append(self.side)
        if self.date_from:
            clauses.append(f"CAST({alias}.scheduled_start AS DATE) >= ?")
            params.append(self.date_from)
        if self.date_to:
            clauses.append(f"CAST({alias}.scheduled_start AS DATE) <= ?")
            params.append(self.date_to)
        return " AND ".join(clauses), params


def rows(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any] | None = None) -> list[dict[str, Any]]:
    cursor = con.execute(sql, params or [])
    names = [d[0] for d in cursor.description]
    return [dict(zip(names, values, strict=True)) for values in cursor.fetchall()]


def team_name(con: duckdb.DuckDBPyConnection, team_id: str) -> str:
    found = con.execute("SELECT name FROM teams WHERE team_id = ?", [team_id]).fetchone()
    return found[0] if found else team_id


def rate(numerator: int, denominator: int) -> float | None:
    return round(numerator / denominator, 4) if denominator else None
