"""The SQL query pack in queries/ runs on the database the app builds, and agrees with the app."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tactovyr.analysis.common import Filters
from tactovyr.analysis.openings import opening_duels

QUERIES = sorted((Path(__file__).resolve().parents[2] / "queries").glob("*.sql"))
TEAM_LINE = re.compile(r"SET VARIABLE team = '[^']*';")


def _for_team(sql: str, name: str) -> str:
    return TEAM_LINE.sub(f"SET VARIABLE team = '{name}';", sql)


def _team_name(con, team_id: str) -> str:
    return con.execute("SELECT name FROM teams WHERE team_id = ?", [team_id]).fetchone()[0]


def test_the_pack_is_there() -> None:
    assert len(QUERIES) >= 8


@pytest.mark.parametrize("path", QUERIES, ids=lambda p: p.name)
def test_query_runs_and_returns_rows(con, path: Path) -> None:
    sql = path.read_text(encoding="utf-8")
    assert sql.startswith("--"), "every query starts with a comment saying what it answers"
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|COPY|ATTACH)\b", sql, re.IGNORECASE)
    rows = con.execute(_for_team(sql, _team_name(con, "9001"))).fetchall()
    assert rows


def test_opening_duels_query_matches_the_app(con) -> None:
    sql = (QUERIES[0].parent / "opening_duels.sql").read_text(encoding="utf-8")
    by_sql = {r[0]: (r[1], r[2]) for r in con.execute(_for_team(sql, _team_name(con, "9001"))).fetchall()}
    by_app = {p["name"]: (p["duels"], p["won"]) for p in opening_duels(con, Filters(team_id="9001"))["players"]
              if p["duels"] >= 10}
    assert by_sql == by_app
