"""Chronological validation of team tendencies.

Tendencies are discovered on the discovery split only. The minimum frequency
is chosen on the tuning split from the candidates in the analysis plan, and the
chosen rule is then applied once to the held-out split. Splits are assigned per
series, so related rounds never cross a boundary.

A tendency is
- supported: in the evaluation split the team still has enough rounds, its
  frequency's lower 95% Wilson bound is above the other teams' rate, and its
  upper bound reaches the discovery threshold;
- not_consistent: enough evaluation rounds, but the test above fails;
- insufficient: fewer than TENDENCY_EVAL_MIN_ROUNDS evaluation rounds.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

import duckdb

from .. import criteria
from ..stats import wilson_interval
from .common import Filters, rows
from .patterns import describe, occurrence_table

Key = tuple[str, str, str, str, int, int]  # team, map, side, ability, cx, cy


def _split_tables(con: duckdb.DuckDBPyConnection, split: str) -> dict[str, Any]:
    occ = {(r["team_id"], r["map"], r["side"], r["ability"], r["cx"], r["cy"]): r
           for r in occurrence_table(con, Filters(splits=(split,)))}
    totals = {(r["team_id"], r["map"], r["side"]): r["n"] for r in rows(con, """
        SELECT team_id, map, side, COUNT(*) AS n FROM team_rounds WHERE split = ? GROUP BY ALL
    """, [split])}
    league_hits: dict[tuple[str, str, str, int, int], int] = defaultdict(int)
    for (_team, game_map, side, ability, cx, cy), r in occ.items():
        league_hits[(game_map, side, ability, cx, cy)] += r["rounds_with"]
    league_totals: dict[tuple[str, str], int] = defaultdict(int)
    for (_team, game_map, side), n in totals.items():
        league_totals[(game_map, side)] += n
    agent_rounds = {(r["team_id"], r["map"], r["side"], r["agent"]): r["n"] for r in rows(con, """
        SELECT tr.team_id, tr.map, tr.side, rp.agent, COUNT(*) AS n
        FROM team_rounds tr JOIN round_players rp
          ON rp.game_id = tr.game_id AND rp.round_no = tr.round_no AND rp.team_id = tr.team_id
        WHERE tr.split = ? AND rp.agent IS NOT NULL GROUP BY ALL
    """, [split])}
    return {"occ": occ, "totals": totals, "league_hits": league_hits, "league_totals": league_totals,
            "agent_rounds": agent_rounds}


def ability_agents(con: duckdb.DuckDBPyConnection) -> dict[str, str]:
    """The agent that owns each ability, taken from observed casts."""
    return {r["ability"]: r["agent"] for r in rows(con, """
        SELECT ability, mode(agent) AS agent FROM casts WHERE agent IS NOT NULL AND agent <> '' GROUP BY ability
    """)}


def _candidates(table: dict[str, Any]) -> list[tuple[Key, dict[str, Any]]]:
    out = []
    for key, r in table["occ"].items():
        if r["rounds_total"] >= criteria.TENDENCY_MIN_ROUNDS and r["rounds_with"] >= criteria.TENDENCY_MIN_OCCURRENCES:
            out.append((key, describe(r)))
    return out


def _evaluate(key: Key, table: dict[str, Any], min_freq: float, agents: dict[str, str] | None = None) -> dict[str, Any]:
    team, game_map, side, ability, cx, cy = key
    n = table["totals"].get((team, game_map, side), 0)
    hit_row = table["occ"].get(key)
    k = hit_row["rounds_with"] if hit_row else 0
    others_n = table["league_totals"].get((game_map, side), 0) - n
    others_k = table["league_hits"].get((game_map, side, ability, cx, cy), 0) - k
    league = others_k / others_n if others_n else None
    low, high = wilson_interval(k, n)
    if n < criteria.TENDENCY_EVAL_MIN_ROUNDS or league is None:
        status = "insufficient"
    elif low > league and high >= min_freq:
        status = "supported"
    else:
        status = "not_consistent"
    agent = (agents or {}).get(ability)
    agent_rounds = table["agent_rounds"].get((team, game_map, side, agent), 0) if agent else None
    return {
        "status": status, "rounds_with": k, "rounds_total": n,
        "agent": agent, "agent_rounds": agent_rounds,
        "frequency": round(k / n, 4) if n else None,
        "frequency_ci": [round(low, 4), round(high, 4)],
        "league_frequency": round(league, 4) if league is not None else None,
        "series": hit_row["series_with"] if hit_row else 0,
    }


def _discovered(candidates: list[tuple[Key, dict[str, Any]]], min_freq: float) -> list[tuple[Key, dict[str, Any]]]:
    return [(k, d) for k, d in candidates if d["frequency"] >= min_freq and d["distinctive"]]


def _summary(results: list[dict[str, Any]]) -> dict[str, Any]:
    counts = {s: sum(1 for r in results if r["status"] == s) for s in ("supported", "not_consistent", "insufficient")}
    judged = counts["supported"] + counts["not_consistent"]
    return {**counts, "total": len(results), "support_rate": round(counts["supported"] / judged, 4) if judged else None}


def tendency_validation(con: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    discovery = _split_tables(con, "discovery")
    tuning = _split_tables(con, "tuning")
    heldout = _split_tables(con, "heldout")
    candidates = _candidates(discovery)
    agents = ability_agents(con)

    tuning_report = []
    for threshold in criteria.TENDENCY_FREQ_CANDIDATES:
        found = _discovered(candidates, threshold)
        tuning_report.append({"min_frequency": threshold,
                              **_summary([_evaluate(k, tuning, threshold) for k, _ in found])})
    decidable = [t for t in tuning_report if (t["supported"] + t["not_consistent"]) >= 5]
    if decidable:
        best = max(decidable, key=lambda t: (t["support_rate"], -t["min_frequency"]))
        chosen = best["min_frequency"]
    else:
        chosen = criteria.TENDENCY_DEFAULT_MIN_FREQ

    findings = []
    discovered_keys = set()
    for key, disc in _discovered(candidates, chosen):
        discovered_keys.add(key)
        team, game_map, side, ability, cx, cy = key
        findings.append({
            "id": f"T-{team}-{game_map}-{side}-{ability}-{cx}-{cy}",
            "team_id": team, "map": game_map, "side": side, "ability": ability,
            "category": disc["category"], "cell": [cx, cy], "cell_center": disc["cell_center"],
            "discovery": {k: disc[k] for k in ("rounds_with", "rounds_total", "frequency", "frequency_ci",
                                                "league_frequency", "series_with", "win_rate_with",
                                                "win_rate_without")},
            "heldout": _evaluate(key, heldout, chosen, agents),
        })
    # Baseline: candidates that did not pass discovery, judged by the same held-out test.
    baseline = [_evaluate(k, heldout, chosen) for k, _ in candidates if k not in discovered_keys]
    findings.sort(key=lambda f: ({"supported": 0, "not_consistent": 1, "insufficient": 2}[f["heldout"]["status"]],
                                 -f["discovery"]["frequency"]))
    return {
        "plan_version": criteria.PLAN_VERSION,
        "chosen_min_frequency": chosen,
        "tuning": tuning_report,
        "heldout_summary": _summary([f["heldout"] for f in findings]),
        "baseline_summary": _summary(baseline),
        "findings": findings,
    }
