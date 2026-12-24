from __future__ import annotations

import re

import pytest

from tactovyr import criteria
from tactovyr.analysis.brief import coach_brief
from tactovyr.analysis.common import Filters
from tactovyr.analysis.counter import CounterCache, Situation, compare, evaluate, pool_rounds
from tactovyr.analysis.operator import operator_profile
from tactovyr.analysis.patterns import team_patterns
from tactovyr.analysis.tactical import tactical_map
from tactovyr.analysis.validation import tendency_validation

TEAM = "9001"


def test_tactical_denominators(con) -> None:
    result = tactical_map(con, Filters(team_id=TEAM, map="meridian"))
    expected = con.execute("SELECT COUNT(*) FROM team_rounds WHERE team_id = ? AND map = 'meridian'", [TEAM]).fetchone()[0]
    assert len(result["rounds"]) == expected == result["coverage"]["rounds"]
    assert all(0 <= c[0] < len(result["rounds"]) for c in result["casts"])
    total = con.execute("""SELECT COUNT(*) FROM casts c JOIN team_rounds t ON t.game_id = c.game_id AND t.round_no = c.round_no
                           AND t.team_id = c.team_id WHERE t.team_id = ? AND t.map = 'meridian' AND c.x IS NOT NULL
                           AND c.t_ms >= -60000""", [TEAM]).fetchone()[0]
    assert len(result["casts"]) == total


def test_pattern_frequency_matches_manual_count(con) -> None:
    patterns = team_patterns(con, Filters(team_id=TEAM, splits=("discovery",)), 0.25)
    assert patterns
    p = patterns[0]
    cx, cy = p["cell"]
    manual = con.execute(f"""
        SELECT COUNT(DISTINCT t.game_id || ':' || t.round_no) FROM team_rounds t JOIN casts c
          ON c.game_id = t.game_id AND c.round_no = t.round_no AND c.team_id = t.team_id
        WHERE t.team_id = ? AND t.map = ? AND t.side = ? AND t.split = 'discovery' AND c.ability = ?
          AND floor(c.x / {criteria.PATTERN_CELL_CM}) = ? AND floor(c.y / {criteria.PATTERN_CELL_CM}) = ?
          AND c.t_ms >= -60000 AND c.t_ms < {criteria.OPENING_MS}
    """, [TEAM, p["map"], p["side"], p["ability"], cx, cy]).fetchone()[0]
    total = con.execute("SELECT COUNT(*) FROM team_rounds WHERE team_id = ? AND map = ? AND side = ? AND split = 'discovery'",
                        [TEAM, p["map"], p["side"]]).fetchone()[0]
    assert (p["rounds_with"], p["rounds_total"]) == (manual, total)
    assert p["frequency"] == round(manual / total, 4)
    assert p["frequency_ci"][0] <= p["frequency"] <= p["frequency_ci"][1]


def test_validation_discovers_on_discovery_split_only(con) -> None:
    v = tendency_validation(con)
    discovery_only = {(p["map"], p["side"], p["ability"], tuple(p["cell"])): p
                      for p in team_patterns(con, Filters(team_id=TEAM, splits=("discovery",)), v["chosen_min_frequency"])}
    mine = [f for f in v["findings"] if f["team_id"] == TEAM]
    assert mine
    for f in mine:
        source = discovery_only[(f["map"], f["side"], f["ability"], tuple(f["cell"]))]
        assert f["discovery"]["rounds_with"] == source["rounds_with"]
        assert f["discovery"]["rounds_total"] == source["rounds_total"]


def test_validation_threshold_chosen_from_candidates(con) -> None:
    v = tendency_validation(con)
    assert v["chosen_min_frequency"] in criteria.TENDENCY_FREQ_CANDIDATES
    assert v["plan_version"] == criteria.PLAN_VERSION


def test_validation_reports_every_outcome_honestly(con) -> None:
    v = tendency_validation(con)
    statuses = {f["heldout"]["status"] for f in v["findings"]}
    assert "supported" in statuses and "not_consistent" in statuses
    for f in v["findings"]:
        h = f["heldout"]
        if h["status"] == "supported":
            assert h["rounds_total"] >= criteria.TENDENCY_EVAL_MIN_ROUNDS
            assert h["frequency_ci"][0] > h["league_frequency"]
            assert h["frequency_ci"][1] >= v["chosen_min_frequency"]
        if h["status"] == "insufficient":
            assert h["rounds_total"] < criteria.TENDENCY_EVAL_MIN_ROUNDS or h["league_frequency"] is None


def test_counter_pool_respects_conditions(con) -> None:
    situation = Situation("operator", None, "defender")
    pool = pool_rounds(con, situation, ("discovery",))
    assert pool
    keys = [(r["game_id"], r["round_no"]) for r in pool]
    assert len(keys) == len(set(keys))
    checked = con.execute(f"""
        SELECT COUNT(*) FROM team_rounds WHERE split = 'discovery' AND side = 'defender' AND buy = 'full'
          AND opp_buy = 'full' AND duration_ms >= {criteria.OPENING_MS}""").fetchone()[0]
    assert len(pool) == checked


def test_counter_finds_planted_effect(con) -> None:
    result = evaluate(con, Situation("operator", None, "defender"))
    flash = next(r for r in result["responses"] if r["response"] == "flash")
    assert flash["status"] == "supported"
    assert flash["discovery"]["difference"] > 0 and flash["heldout"]["difference"] > 0
    arms = flash["discovery"]
    assert arms["rounds_with"] + arms["rounds_without"] == result["context"]["discovery"]["situation_rounds"]


def test_pattern_situation_matches_its_finding(con) -> None:
    finding = next(f for f in tendency_validation(con)["findings"] if f["team_id"] == TEAM)
    situation = Situation("pattern", finding["map"], finding["side"], finding["ability"], *finding["cell"])
    pool = pool_rounds(con, situation, ("discovery",))
    own = [r for r in pool if r["opponent_id"] == TEAM]
    assert own and sum(r["pattern_hit"] for r in own) > 0
    # Every round where the finding's team showed the pattern must be flagged in the pool.
    flagged = {(r["game_id"], r["round_no"]) for r in own if r["pattern_hit"]}
    cx, cy = finding["cell"]
    expected = {tuple(x) for x in con.execute(f"""
        SELECT DISTINCT t.game_id, t.round_no FROM team_rounds t JOIN casts c
          ON c.game_id = t.game_id AND c.round_no = t.round_no AND c.team_id = t.team_id
        WHERE t.team_id = ? AND t.map = ? AND t.side = ? AND t.split = 'discovery' AND t.buy = 'full' AND t.opp_buy = 'full'
          AND t.duration_ms >= {criteria.OPENING_MS} AND c.ability = ?
          AND floor(c.x / {criteria.PATTERN_CELL_CM}) = ? AND floor(c.y / {criteria.PATTERN_CELL_CM}) = ?
          AND c.t_ms >= -60000 AND c.t_ms < {criteria.OPENING_MS}""",
        [TEAM, finding["map"], finding["side"], finding["ability"], cx, cy]).fetchall()}
    assert flagged == expected


def test_counter_insufficient_evidence(con) -> None:
    result = evaluate(con, Situation("pattern", "meridian", "defender", "turret", 999, 999))
    assert all(r["status"] == "insufficient" for r in result["responses"])
    assert all(r["discovery"]["difference"] is None for r in result["responses"])


def test_compare_needs_minimum_series() -> None:
    pool = [{"series_id": "only", "responder_won": i % 2 == 0, "opp_operators": 1, "own_operators": 0,
             "pattern_hit": False, "flash": i % 2 == 0, "recon": False, "smoke": False, "damage": False, "control": False}
            for i in range(200)]
    out = compare(pool, Situation("operator", None, "defender"), "flash")
    assert out["rounds_with"] == 100 and out["sufficient"] is False and out["interval"] is None


def test_operator_rates_match_raw_rows(con) -> None:
    profile = operator_profile(con, Filters(team_id=TEAM))
    top = profile["players"][0]
    raw = con.execute("""
        SELECT COUNT(*), COUNT(*) FILTER (WHERE rp.has_operator) FROM round_players rp
        JOIN team_rounds t ON t.game_id = rp.game_id AND t.round_no = rp.round_no AND t.team_id = rp.team_id
        WHERE rp.player_id = ?""", [top["player_id"]]).fetchone()
    assert (top["rounds"], top["operator_rounds"]) == raw
    kills = con.execute("SELECT COUNT(*) FROM kills k JOIN team_rounds t ON t.game_id = k.game_id AND t.round_no = k.round_no "
                        "AND t.team_id = k.killer_team WHERE k.killer_id = ? AND k.weapon = 'operator'",
                        [top["player_id"]]).fetchone()[0]
    assert top["operator_kills"] == kills


def test_brief_claims_trace_to_results(con) -> None:
    v = tendency_validation(con)
    brief = coach_brief(con, TEAM, None, v, CounterCache(con))
    findings = {f["id"]: f for f in v["findings"]}
    for t in brief["tendencies"]:
        d = findings[t["id"]]["discovery"]
        assert f"{d['rounds_with']} of {d['rounds_total']}" in t["text"]
    for p in brief["operator_threats"]:
        assert f"{p['operator_rounds']} of {p['rounds']}" in p["text"]
    for item in brief["priorities"]:
        for number in re.findall(r"\d+(?=%)", item["text"]):
            assert 0 <= int(number) <= 100
    assert brief["evidence"] and all(e["series_id"] for e in brief["evidence"])


def test_unknown_team_brief_is_empty_not_invented(con) -> None:
    brief = coach_brief(con, "123456", None, tendency_validation(con), CounterCache(con))
    assert brief["tendencies"] == [] and brief["overview"] == [] and brief["priorities"] == []


@pytest.mark.parametrize("field", ["team_id", "map"])
def test_tactical_requires_team_and_map(con, field) -> None:
    kwargs = {"team_id": TEAM, "map": "meridian"}
    kwargs[field] = None
    with pytest.raises(ValueError):
        tactical_map(con, Filters(**kwargs))


def test_browser_recount_matches_every_pattern(con) -> None:
    """The Tactical Map recounts each pattern in the browser; the same rule must give the same numbers."""
    data = tactical_map(con, Filters(team_id=TEAM, map="meridian"), 0.25)
    cell = data["pattern_cell_cm"]
    start, end = data["pattern_window"]
    assert data["patterns"]
    for p in data["patterns"]:
        rounds_in_scope = {i for i, r in enumerate(data["rounds"]) if r["side"] == p["side"]}
        hits = set()
        for rnd, _, ability_index, t_ms, x, y, _, _ in data["casts"]:
            a = data["abilities"][ability_index]
            if (rnd in rounds_in_scope and a["ability"] == p["ability"] and start <= t_ms < end
                    and int(x // cell) == p["cell"][0] and int(y // cell) == p["cell"][1]):
                hits.add(rnd)
        assert (len(hits), len(rounds_in_scope)) == (p["rounds_with"], p["rounds_total"])
