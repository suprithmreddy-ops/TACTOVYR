"""Counter-Strategy Lab: how observable responses performed against a tendency.

A situation is an opponent behaviour seen in a round, on one map, with the
opponent on one side. The comparison pool is every round in which any team
showed that behaviour, restricted to full buys on both sides and to rounds that
lasted at least the opening window, so the response could have happened.

A response is something the responding team visibly did: holding its own
Operator at the end of the buy phase, or using a utility category in the first
OPENING_MS after the barriers dropped. For each response, rounds where the
responder did it are compared with pool rounds where it did not. Rounds of the
same series are correlated, so intervals come from a series-level bootstrap.
These are historical associations, not causal effects.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import duckdb

from .. import criteria
from ..catalog import display_name
from ..stats import cluster_bootstrap_diff
from .common import SETUP_START_MS, rate, rows

CELL = criteria.PATTERN_CELL_CM
RESPONSES: dict[str, str] = {
    "own_operator": "Responder held an Operator at the end of the buy phase",
    "recon": "Responder used recon utility in the opening window",
    "flash": "Responder used a flash in the opening window",
    "smoke": "Responder used a smoke in the opening window",
    "damage": "Responder used damage utility in the opening window",
    "control": "Responder used crowd-control utility in the opening window",
}
UTILITY_RESPONSES = ("recon", "flash", "smoke", "damage", "control")


@dataclass(frozen=True)
class Situation:
    kind: str                     # "operator" or "pattern"
    map: str | None               # None pools every map; pattern situations always need a map
    opponent_side: str            # side of the team showing the tendency
    ability: str | None = None
    cx: int | None = None
    cy: int | None = None

    def label(self) -> str:
        role = "attackers" if self.opponent_side == "attacker" else "defenders"
        where = f"on {display_name(self.map)}" if self.map else "on any map"
        if self.kind == "operator":
            return f"{role.capitalize()} hold an Operator {where}"
        return f"{role.capitalize()} cast {display_name(self.ability)} from the same spot {where} (cell {self.cx}, {self.cy})"


def pool_rounds(con: duckdb.DuckDBPyConnection, situation: Situation, splits: tuple[str, ...]) -> list[dict[str, Any]]:
    """One row per comparable round with opponent and responder fields side by side."""
    flags = ", ".join(
        f"bool_or(c.category = '{cat}' AND c.t_ms >= 0 AND c.t_ms < {criteria.OPENING_MS}) AS {cat}"
        for cat in UTILITY_RESPONSES
    )
    pattern_params: list[Any] = []
    pattern = "FALSE"
    if situation.kind == "pattern":
        pattern = (f"bool_or(c.ability = ? AND CAST(floor(c.x / {CELL}) AS INTEGER) = ? "
                   f"AND CAST(floor(c.y / {CELL}) AS INTEGER) = ? "
                   f"AND c.t_ms >= {SETUP_START_MS} AND c.t_ms < {criteria.OPENING_MS})")
        pattern_params = [situation.ability, situation.cx, situation.cy]
    split_marks = ", ".join("?" for _ in splits)
    return rows(con, f"""
        WITH scope AS (
            SELECT * FROM team_rounds
            WHERE (map = ? OR ? IS NULL) AND split IN ({split_marks}) AND buy = 'full' AND opp_buy = 'full'
              AND duration_ms >= {criteria.COUNTER_MIN_ROUND_DURATION_MS}
        ),
        flags AS (
            SELECT c.game_id, c.round_no, c.team_id, {flags}, {pattern} AS pattern_hit
            FROM casts c JOIN scope s ON s.game_id = c.game_id AND s.round_no = c.round_no AND s.team_id = c.team_id
            GROUP BY ALL
        )
        SELECT o.series_id, o.game_id, o.round_no, o.split, o.team_id AS opponent_id, r.team_id AS responder_id,
               o.operators AS opp_operators, r.operators AS own_operators, r.won AS responder_won,
               COALESCE(fo.pattern_hit, FALSE) AS pattern_hit,
               {", ".join(f"COALESCE(fr.{cat}, FALSE) AS {cat}" for cat in UTILITY_RESPONSES)}
        FROM scope o
        JOIN scope r ON r.game_id = o.game_id AND r.round_no = o.round_no AND r.team_id = o.opponent_team_id
        LEFT JOIN flags fo ON fo.game_id = o.game_id AND fo.round_no = o.round_no AND fo.team_id = o.team_id
        LEFT JOIN flags fr ON fr.game_id = r.game_id AND fr.round_no = r.round_no AND fr.team_id = r.team_id
        WHERE o.side = ?
    """, [situation.map, situation.map, *splits, *pattern_params, situation.opponent_side])


def _present(row: dict[str, Any], situation: Situation) -> bool:
    if situation.kind == "operator":
        return (row["opp_operators"] or 0) > 0
    return bool(row["pattern_hit"])


def _responded(row: dict[str, Any], response: str) -> bool:
    if response == "own_operator":
        return (row["own_operators"] or 0) > 0
    return bool(row[response])


def compare(pool: list[dict[str, Any]], situation: Situation, response: str) -> dict[str, Any]:
    present = [r for r in pool if _present(r, situation)]
    treated = [(r["series_id"], bool(r["responder_won"])) for r in present if _responded(r, response)]
    control = [(r["series_id"], bool(r["responder_won"])) for r in present if not _responded(r, response)]
    out: dict[str, Any] = {
        "response": response,
        "description": RESPONSES[response],
        "rounds_with": len(treated), "rounds_without": len(control),
        "series_with": len({s for s, _ in treated}), "series_without": len({s for s, _ in control}),
        "win_rate_with": rate(sum(w for _, w in treated), len(treated)),
        "win_rate_without": rate(sum(w for _, w in control), len(control)),
        "difference": None, "interval": None,
    }
    enough = (
        len(treated) >= criteria.COUNTER_MIN_ROUNDS_PER_ARM and len(control) >= criteria.COUNTER_MIN_ROUNDS_PER_ARM
        and out["series_with"] >= criteria.COUNTER_MIN_SERIES_PER_ARM
        and out["series_without"] >= criteria.COUNTER_MIN_SERIES_PER_ARM
    )
    out["sufficient"] = enough
    if enough:
        point, low, high = cluster_bootstrap_diff(treated, control, criteria.BOOTSTRAP_RESAMPLES,
                                                  criteria.BOOTSTRAP_SEED, criteria.CONFIDENCE)
        out["difference"] = round(point, 4)
        out["interval"] = [round(low, 4), round(high, 4)]
    return out


def situation_context(pool: list[dict[str, Any]], situation: Situation) -> dict[str, Any]:
    present = [r for r in pool if _present(r, situation)]
    absent = [r for r in pool if not _present(r, situation)]
    return {
        "pool_rounds": len(pool),
        "situation_rounds": len(present),
        "situation_series": len({r["series_id"] for r in present}),
        "responder_win_rate_in_situation": rate(sum(bool(r["responder_won"]) for r in present), len(present)),
        "responder_win_rate_otherwise": rate(sum(bool(r["responder_won"]) for r in absent), len(absent)),
        "rounds_otherwise": len(absent),
    }


def status(discovery: dict[str, Any], heldout: dict[str, Any]) -> tuple[str, str]:
    if not discovery["sufficient"]:
        return "insufficient", "Too few comparable discovery rounds or series to compare."
    low, high = discovery["interval"]
    if low <= 0 <= high:
        return "observation", "The discovery interval includes zero, so no association is claimed."
    if not heldout["sufficient"]:
        return "insufficient", "The association was found in discovery data but held-out data is too thin to check it."
    same_sign = (heldout["difference"] > 0) == (discovery["difference"] > 0)
    h_low, h_high = heldout["interval"]
    if same_sign and not (h_low <= 0 <= h_high):
        return "supported", "Same direction in held-out matches, with an interval that excludes zero."
    if same_sign:
        return "not_consistent", "Same direction in held-out matches, but the interval includes zero."
    return "not_consistent", "The held-out difference points the other way."


def evaluate(con: duckdb.DuckDBPyConnection, situation: Situation) -> dict[str, Any]:
    pools = {split: pool_rounds(con, situation, (split,)) for split in ("discovery", "heldout")}
    results = []
    for response in RESPONSES:
        disc = compare(pools["discovery"], situation, response)
        held = compare(pools["heldout"], situation, response)
        state, reason = status(disc, held)
        results.append({"response": response, "description": RESPONSES[response], "status": state,
                        "reason": reason, "discovery": disc, "heldout": held})
    order = {"supported": 0, "not_consistent": 1, "observation": 2, "insufficient": 3}
    results.sort(key=lambda r: (order[r["status"]], -(abs(r["discovery"]["difference"] or 0))))
    return {
        "situation": {"kind": situation.kind, "map": situation.map, "opponent_side": situation.opponent_side,
                      "ability": situation.ability, "cell": [situation.cx, situation.cy] if situation.kind == "pattern" else None,
                      "label": situation.label()},
        "context": {split: situation_context(pool, situation) for split, pool in pools.items()},
        "responses": results,
        "plan_version": criteria.PLAN_VERSION,
    }


def opponent_frequency(con: duckdb.DuckDBPyConnection, team_id: str, situation: Situation,
                       splits: tuple[str, ...]) -> dict[str, Any]:
    """How often a specific opponent shows the situation's behaviour in full-buy rounds."""
    pool = [r for r in pool_rounds(con, situation, splits) if r["opponent_id"] == team_id]
    hits = sum(1 for r in pool if _present(r, situation))
    return {"team_id": team_id, "rounds": len(pool), "rounds_with": hits, "frequency": rate(hits, len(pool))}


class CounterCache:
    """Per-database cache: each evaluation runs thousands of bootstrap resamples."""

    def __init__(self, con: duckdb.DuckDBPyConnection) -> None:
        self._con = con
        self._run = lru_cache(maxsize=256)(self._evaluate)

    def _evaluate(self, situation: Situation) -> dict[str, Any]:
        return evaluate(self._con, situation)

    def get(self, situation: Situation) -> dict[str, Any]:
        return self._run(situation)
