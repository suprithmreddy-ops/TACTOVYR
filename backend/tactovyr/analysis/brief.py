"""Coach Brief: a deterministic summary built only from computed results.

Every sentence in the brief is filled from a template with numbers taken from
the other modules, so the same data always gives the same brief. A section with
no qualifying evidence says so instead of being filled with advice.
"""

from __future__ import annotations

from typing import Any

import duckdb

from .. import criteria
from ..catalog import display_name
from ..stats import wilson_interval
from .common import Filters, rate, rows, team_name
from .counter import CounterCache, Situation
from .economy import economy
from .openings import opening_duels
from .operator import operator_profile

OPERATOR_THREAT_MIN_ROUNDS = 30
OPERATOR_THREAT_MIN_RATE = 0.15
TEAM_OPERATOR_SITUATION_MIN_RATE = 0.2
MAX_TENDENCIES = 6


def weaknesses(con: duckdb.DuckDBPyConnection, team_id: str, game_map: str | None) -> list[dict[str, Any]]:
    """Situations where the team's win rate is clearly below every other team's in the same situation."""
    map_clause = "AND map = ?" if game_map else ""
    params: list[Any] = [game_map] if game_map else []
    situations = {
        "full_buy": ("Full-buy rounds", "buy = 'full' AND opp_buy = 'full'"),
        "pistol": ("Pistol rounds", "buy = 'pistol'"),
        "retake": ("Retakes after the spike is planted", "side = 'defender' AND planted"),
        "post_plant": ("Holding a planted spike", "side = 'attacker' AND planted"),
        "lost_opening": ("Rounds after losing the opening duel", "first_kill = FALSE"),
    }
    found = []
    for key, (label, condition) in situations.items():
        for r in rows(con, f"""
            SELECT map, side,
                   COUNT(*) FILTER (WHERE team_id = ?) AS n, COUNT(*) FILTER (WHERE team_id = ? AND won) AS w,
                   COUNT(*) FILTER (WHERE team_id <> ?) AS league_n, COUNT(*) FILTER (WHERE team_id <> ? AND won) AS league_w,
                   COUNT(DISTINCT series_id) FILTER (WHERE team_id = ?) AS series
            FROM team_rounds WHERE {condition} {map_clause}
            GROUP BY map, side
        """, [team_id] * 5 + params):
            if r["n"] < criteria.WEAKNESS_MIN_ROUNDS or not r["league_n"]:
                continue
            low, high = wilson_interval(r["w"], r["n"])
            league = r["league_w"] / r["league_n"]
            if high < league:
                found.append({
                    "id": f"W-{key}-{r['map']}-{r['side']}", "situation": key, "label": label,
                    "map": r["map"], "side": r["side"], "rounds": r["n"], "series": r["series"],
                    "win_rate": rate(r["w"], r["n"]), "win_rate_ci": [round(low, 4), round(high, 4)],
                    "league_win_rate": round(league, 4), "gap": round(r["w"] / r["n"] - league, 4),
                })
    found.sort(key=lambda w: w["gap"])
    return found


def _tendency_text(t: dict[str, Any], self_scout: bool) -> str:
    d, h = t["discovery"], t["heldout"]
    who = "We" if self_scout else "They"
    base = (f"{who} cast {display_name(t['ability'])} from the same {criteria.PATTERN_CELL_CM // 100} m area in "
            f"{d['rounds_with']} of {d['rounds_total']} {t['side']} rounds on {display_name(t['map'])} "
            f"({d['frequency']:.0%}; other teams {d['league_frequency']:.0%}).")
    if h["status"] == "supported":
        return base + f" It held in later matches: {h['rounds_with']} of {h['rounds_total']} rounds."
    if h["status"] == "not_consistent":
        extra = ""
        if h.get("agent") and h.get("agent_rounds") == 0:
            extra = f" {display_name(h['agent'])} was not played there in later matches."
        return base + f" It did not hold in later matches ({h['rounds_with']} of {h['rounds_total']} rounds).{extra}"
    return base + " Later matches on this map and side are too few to check it."


def coach_brief(con: duckdb.DuckDBPyConnection, team_id: str, game_map: str | None, validation: dict[str, Any],
                counters: CounterCache, self_scout: bool = False) -> dict[str, Any]:
    name = team_name(con, team_id)
    map_clause = "AND map = ?" if game_map else ""
    params: list[Any] = [team_id] + ([game_map] if game_map else [])

    overview = rows(con, f"""
        SELECT map, COUNT(DISTINCT game_id) AS games, COUNT(*) AS rounds, COUNT(*) FILTER (WHERE won) AS round_wins,
               COUNT(*) FILTER (WHERE side = 'attacker') AS attack_rounds,
               COUNT(*) FILTER (WHERE side = 'attacker' AND won) AS attack_wins,
               COUNT(*) FILTER (WHERE side = 'defender') AS defense_rounds,
               COUNT(*) FILTER (WHERE side = 'defender' AND won) AS defense_wins
        FROM team_rounds WHERE team_id = ? {map_clause} GROUP BY map ORDER BY rounds DESC
    """, params)
    for o in overview:
        o.update(round_win_rate=rate(o["round_wins"], o["rounds"]),
                 attack_win_rate=rate(o["attack_wins"], o["attack_rounds"]),
                 defense_win_rate=rate(o["defense_wins"], o["defense_rounds"]))
    evidence = rows(con, f"""
        SELECT DISTINCT s.series_id, s.event, s.stage, CAST(s.scheduled_start AS VARCHAR) AS scheduled_start,
               s.teams_label, s.split
        FROM team_rounds tr JOIN series s USING (series_id)
        WHERE tr.team_id = ? {map_clause.replace('map', 'tr.map')} ORDER BY scheduled_start
    """, params)

    team_findings = [f for f in validation["findings"] if f["team_id"] == team_id and (not game_map or f["map"] == game_map)]
    tendencies = []
    for t in team_findings[:MAX_TENDENCIES]:
        tendencies.append({**t, "text": _tendency_text(t, self_scout)})

    profile = operator_profile(con, Filters(team_id=team_id, map=game_map))
    threats = [p for p in profile["players"]
               if p["rounds"] >= OPERATOR_THREAT_MIN_ROUNDS and (p["operator_rate"] or 0) >= OPERATOR_THREAT_MIN_RATE]
    for p in threats:
        p["text"] = (f"{p['name']} started {p['operator_rounds']} of {p['rounds']} rounds with an Operator "
                     f"({p['operator_rate']:.0%}) and got {p['operator_kills']} Operator kills, "
                     f"{p['operator_first_kills']} of them opening kills.")

    weak = weaknesses(con, team_id, game_map)
    for w in weak:
        w["text"] = (f"{w['label']} on {display_name(w['map'])} as {w['side']}: {w['win_rate']:.0%} won over {w['rounds']} rounds, "
                     f"against {w['league_win_rate']:.0%} for other teams.")

    responses = []
    situations: list[tuple[Situation, str]] = []
    for m in profile["by_map"]:
        if (m["full_buy_operator_rate"] or 0) >= TEAM_OPERATOR_SITUATION_MIN_RATE and m["full_rounds"] >= 10:
            situations.append((Situation("operator", m["map"], m["side"]),
                               f"{name} start {m['full_buy_operator_rate']:.0%} of full buys on {display_name(m['map'])} "
                               f"{m['side']} side with an Operator."))
    for t in tendencies:
        if t["heldout"]["status"] == "supported":
            situations.append((Situation("pattern", t["map"], t["side"], t["ability"], t["cell"][0], t["cell"][1]),
                               t["text"]))
    for situation, reason in situations[:6]:
        result = counters.get(situation)
        supported = [r for r in result["responses"] if r["status"] == "supported"]
        responses.append({
            "situation": result["situation"], "why": reason,
            "suggested": [r for r in supported if r["heldout"]["difference"] > 0],
            "cautions": [r for r in supported if r["heldout"]["difference"] < 0],
            "checked": len(result["responses"]),
            "statuses": {r["response"]: r["status"] for r in result["responses"]},
        })

    priorities = []
    for t in tendencies:
        if t["heldout"]["status"] == "supported":
            priorities.append({"kind": "tendency", "ref": t["id"], "text": t["text"]})
    for w in weak[:3]:
        priorities.append({"kind": "weakness", "ref": w["id"], "text": w["text"]})
    for p in threats[:2]:
        priorities.append({"kind": "operator", "ref": f"O-{p['player_id']}", "text": p["text"]})
    for r in responses:
        for kind, items in (("response", r["suggested"]), ("caution", r["cautions"])):
            for s in items:
                d = s["heldout"]
                priorities.append({"kind": kind, "ref": r["situation"]["label"],
                                   "text": f"{r['situation']['label']}: when the {s['description'][0].lower()}"
                                           f"{s['description'][1:]}, responders won {d['win_rate_with']:.0%} of "
                                           f"held-out rounds, against {d['win_rate_without']:.0%} when they did not."})

    rounds_total = sum(o["rounds"] for o in overview)
    limitations = [
        "Positions are where abilities were cast and where kills happened, not where utility landed.",
        "Operator possession is checked once per round, at the end of the buy phase.",
        "Response comparisons are historical associations between teams, not proof that a response causes a win.",
        f"Coverage: {len(evidence)} series and {rounds_total} rounds from the configured events.",
    ]
    if any(e["event"].startswith("VCT Americas") for e in evidence):
        limitations.append("VCT Americas 2025 movement data is sampled once per second, so cast positions there can be off by several metres.")
    return {
        "team_id": team_id, "team_name": name, "map": game_map, "self_scout": self_scout,
        "plan_version": criteria.PLAN_VERSION,
        "overview": overview,
        "tendencies": tendencies,
        "tendency_counts": {s: sum(1 for t in team_findings if t["heldout"]["status"] == s)
                            for s in ("supported", "not_consistent", "insufficient")},
        "operator_threats": threats,
        "operator_hotspots": profile["recurring_engagements"][:5],
        "weaknesses": weak,
        "responses": responses,
        "priorities": priorities,
        "openings": opening_duels(con, Filters(team_id=team_id, map=game_map))["takeaway"],
        "buys": economy(con, Filters(team_id=team_id, map=game_map))["takeaway"],
        "limitations": limitations,
        "evidence": evidence,
    }
