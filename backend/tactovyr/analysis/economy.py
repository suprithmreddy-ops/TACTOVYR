"""Economy & Buys: what a team buys, in which situation, and how well that can be predicted.

A team's buy is read from its total loadout value when the buy phase ends
(eco, half buy or full buy, with the thresholds in the analysis plan). The
situation a round starts in is known before it is played: the result of the
previous round in the same half, how many rounds in a row the team has lost,
and whether the previous round was a pistol round. Overtime rounds, where
every team gets the same money, are left out.

The prediction is checked the same way as the habits: it is fitted on the
team's earlier matches (discovery and tuning periods) and scored on its later
matches (held-out period), which played no part in fitting it.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from typing import Any

import duckdb

from .. import criteria
from ..stats import wilson_interval
from .common import Filters, rate, rows, team_name

BUYS = ("eco", "half", "full")
LAST_REGULATION_ROUND = 24
FIRST_SECOND_HALF_ROUND = 13
# How many of the team's own rounds a situation needs before they count as much as every team's habits.
PRIOR_WEIGHT = 5
FIT_SPLITS = ("discovery", "tuning")
TEST_SPLIT = "heldout"
CLEAR_LOG_LOSS_GAIN = 0.02
# Below this many rounds of later matches, the check cannot tell the predictions apart.
MIN_TEST_ROUNDS = 40
# Below this many of the team's own rounds in a situation, the expectation is mostly every team's habit.
MIN_OWN_ROUNDS = 5
SITUATIONS = {
    "after_pistol_win": "After winning a pistol round",
    "after_pistol_loss": "After losing a pistol round",
    "after_win": "After winning a round",
    "after_loss": "After losing one round",
    "after_losses": "After losing two or more in a row",
}
def _half(round_no: int) -> int:
    return 1 if round_no < FIRST_SECOND_HALF_ROUND else 2


def situation_rows(con: duckdb.DuckDBPyConnection, f: Filters, all_teams: bool = False) -> list[dict[str, Any]]:
    """Every regulation, non-pistol round with the situation it started in."""
    scope = Filters(map=f.map, side=f.side, splits=f.splits, date_from=f.date_from, date_to=f.date_to,
                    team_id=None if all_teams else f.team_id)
    where, params = scope.round_conditions("tr")
    found = rows(con, f"""
        SELECT tr.team_id, tr.game_id, tr.round_no, tr.side, tr.split, tr.map, tr.buy, tr.won
        FROM team_rounds tr WHERE {where} AND tr.round_no <= {LAST_REGULATION_ROUND}
        ORDER BY tr.team_id, tr.game_id, tr.round_no
    """, params)
    # The previous round must be in the same game and half; filters on side never split a half.
    out = []
    prev: dict[str, Any] | None = None
    streak = 0
    for r in found:
        same = (prev is not None and prev["team_id"] == r["team_id"] and prev["game_id"] == r["game_id"]
                and _half(prev["round_no"]) == _half(r["round_no"]) and prev["round_no"] == r["round_no"] - 1)
        if not same:
            streak = 0
        if same and prev is not None and r["round_no"] not in criteria.PISTOL_ROUNDS and r["buy"] in BUYS:
            if prev["round_no"] in criteria.PISTOL_ROUNDS:
                situation = "after_pistol_win" if prev["won"] else "after_pistol_loss"
            elif prev["won"]:
                situation = "after_win"
            else:
                situation = "after_losses" if streak >= 2 else "after_loss"
            out.append({**r, "situation": situation, "prev_buy": prev["buy"]})
        # Rounds lost in a row up to and including this one, counted within the half.
        streak = 0 if r["won"] else streak + 1
        prev = r
    return out


def _distribution(rs: list[dict[str, Any]]) -> dict[str, Any]:
    counts = Counter(r["buy"] for r in rs)
    n = len(rs)
    return {"rounds": n, **{b: rate(counts[b], n) for b in BUYS},
            "win": {b: rate(sum(1 for r in rs if r["buy"] == b and r["won"]), counts[b]) for b in BUYS}}


class BuyModel:
    """Chance of each buy in a situation: the team's own record, pulled towards every team's when it is thin."""

    def __init__(self, team_rows: list[dict[str, Any]], league_rows: list[dict[str, Any]], prior_weight: float):
        self.prior_weight = prior_weight
        self.league = self._probabilities(league_rows)
        self.league_any = self.share(Counter(r["buy"] for r in league_rows), len(league_rows))
        self.team_counts: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
        for r in team_rows:
            self.team_counts[(r["situation"], r["side"])][r["buy"]] += 1

    @staticmethod
    def share(counts: Counter[str], n: int) -> dict[str, float]:
        # Add-one smoothing keeps every buy possible.
        return {b: (counts[b] + 1) / (n + len(BUYS)) for b in BUYS}

    def _probabilities(self, rs: list[dict[str, Any]]) -> dict[tuple[str, str], dict[str, float]]:
        grouped: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
        for r in rs:
            grouped[(r["situation"], r["side"])][r["buy"]] += 1
        return {k: self.share(c, sum(c.values())) for k, c in grouped.items()}

    def predict(self, situation: str, side: str) -> dict[str, float]:
        prior = self.league.get((situation, side), self.league_any)
        own = self.team_counts.get((situation, side), Counter())
        n = sum(own.values())
        return {b: (own[b] + self.prior_weight * prior[b]) / (n + self.prior_weight) for b in BUYS}


def score(model_predict: Any, test: list[dict[str, Any]]) -> dict[str, Any]:
    if not test:
        return {"rounds": 0, "correct": 0, "accuracy": None, "log_loss": None}
    correct = 0
    loss = 0.0
    for r in test:
        p = model_predict(r["situation"], r["side"])
        guess = max(BUYS, key=lambda b: (p[b], -BUYS.index(b)))
        correct += int(guess == r["buy"])
        loss -= math.log(max(p[r["buy"]], 1e-9))
    return {"rounds": len(test), "correct": correct, "accuracy": rate(correct, len(test)),
            "log_loss": round(loss / len(test), 4)}


def predictability(con: duckdb.DuckDBPyConnection, team_id: str, game_map: str | None) -> dict[str, Any]:
    """Fit on earlier matches, score on later ones, against two simpler predictions."""
    base = Filters(map=game_map, splits=criteria.SPLIT_ORDER)
    everyone = situation_rows(con, base, all_teams=True)
    fit_league = [r for r in everyone if r["split"] in FIT_SPLITS]
    team_all = [r for r in everyone if r["team_id"] == team_id]
    fit_team = [r for r in team_all if r["split"] in FIT_SPLITS]
    test = [r for r in team_all if r["split"] == TEST_SPLIT]

    model = BuyModel(fit_team, fit_league, PRIOR_WEIGHT)
    league_only = BuyModel([], fit_league, PRIOR_WEIGHT)
    habit = BuyModel.share(Counter(r["buy"] for r in fit_team), len(fit_team))

    result = {
        "fit_rounds": len(fit_team),
        "test_rounds": len(test),
        "model": score(model.predict, test),
        "league_model": score(league_only.predict, test),
        "usual_buy": score(lambda _s, _side: habit, test),
    }
    m, lg = result["model"], result["league_model"]
    # "Clearly better" needs both a lower log loss by a clear margin and no loss of accuracy.
    if not m["rounds"]:
        result["verdict"] = "untested"
    elif m["rounds"] < MIN_TEST_ROUNDS:
        result["verdict"] = "too_few"
    elif m["log_loss"] <= lg["log_loss"] - CLEAR_LOG_LOSS_GAIN and m["accuracy"] >= lg["accuracy"]:
        result["verdict"] = "better"
    elif m["log_loss"] >= lg["log_loss"] + CLEAR_LOG_LOSS_GAIN and m["accuracy"] <= lg["accuracy"]:
        result["verdict"] = "worse"
    else:
        result["verdict"] = "same"
    # What to expect next time, fitted on every period now that the check is done.
    final = BuyModel(team_all, everyone, PRIOR_WEIGHT)
    table = []
    for situation in SITUATIONS:
        for side in ("attacker", "defender"):
            own = final.team_counts.get((situation, side), Counter())
            p = final.predict(situation, side)
            likely = max(BUYS, key=lambda b: (p[b], -BUYS.index(b)))
            table.append({"situation": situation, "label": SITUATIONS[situation], "side": side,
                          "rounds": sum(own.values()), "likely": likely,
                          "own_enough": sum(own.values()) >= MIN_OWN_ROUNDS,
                          "probabilities": {b: round(p[b], 4) for b in BUYS}})
    result["expect"] = table
    return result


def weapon_choices(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    """Main weapons by buy, for the team and for every team in the same scope."""
    where, params = f.round_conditions("tr")
    lwhere, lparams = Filters(map=f.map, side=f.side, splits=f.splits, date_from=f.date_from,
                              date_to=f.date_to).round_conditions("tr")
    query = """
        SELECT tr.buy, rp.main_weapon AS weapon, COUNT(*) AS n
        FROM team_rounds tr JOIN round_players rp
          ON rp.game_id = tr.game_id AND rp.round_no = tr.round_no AND rp.team_id = tr.team_id
        WHERE {where} AND rp.agent IS NOT NULL AND rp.main_weapon IS NOT NULL AND tr.buy IN ('eco', 'half', 'full')
        GROUP BY ALL
    """
    team = rows(con, query.format(where=where), params)
    league = rows(con, query.format(where=lwhere), lparams)

    def table(rs: list[dict[str, Any]]) -> dict[str, dict[str, float | None]]:
        totals: Counter[str] = Counter()
        for r in rs:
            totals[r["buy"]] += r["n"]
        out: dict[str, dict[str, float | None]] = defaultdict(dict)
        for r in rs:
            out[r["buy"]][r["weapon"]] = rate(r["n"], totals[r["buy"]])
        return out

    t, lg = table(team), table(league)
    by_buy = []
    for buy in BUYS:
        weapons = sorted(t.get(buy, {}).items(), key=lambda kv: (-(kv[1] or 0), kv[0]))[:6]
        by_buy.append({"buy": buy, "weapons": [{"weapon": w, "share": s, "league_share": lg.get(buy, {}).get(w)}
                                               for w, s in weapons]})

    rifles = rows(con, f"""
        SELECT rp.player_id, any_value(rp.player_name) AS name,
               COUNT(*) FILTER (WHERE rp.main_weapon = 'vandal') AS vandal,
               COUNT(*) FILTER (WHERE rp.main_weapon = 'phantom') AS phantom,
               COUNT(*) FILTER (WHERE rp.main_weapon = 'operator') AS operator,
               COUNT(*) AS rounds
        FROM team_rounds tr JOIN round_players rp
          ON rp.game_id = tr.game_id AND rp.round_no = tr.round_no AND rp.team_id = tr.team_id
        WHERE {where} AND rp.agent IS NOT NULL AND tr.buy = 'full'
        GROUP BY rp.player_id ORDER BY rounds DESC
    """, params)
    for p in rifles:
        p["vandal_share"] = rate(p["vandal"], p["vandal"] + p["phantom"])
    return {"by_buy": by_buy, "players": rifles}


def economy(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    if not f.team_id:
        raise ValueError("team_id is required")
    team_rows = situation_rows(con, f)
    league_rows = situation_rows(con, f, all_teams=True)
    situations = []
    for key, label in SITUATIONS.items():
        mine = [r for r in team_rows if r["situation"] == key]
        theirs = [r for r in league_rows if r["situation"] == key]
        situations.append({"situation": key, "label": label, "team": _distribution(mine), "league": _distribution(theirs)})
    out: dict[str, Any] = {
        "team_id": f.team_id,
        "team_name": team_name(con, f.team_id),
        "map": f.map,
        "side": f.side,
        "thresholds": {"half": criteria.HALF_BUY_MIN, "full": criteria.FULL_BUY_MIN},
        "situations": situations,
        "overall": {"team": _distribution(team_rows), "league": _distribution(league_rows)},
        "weapons": weapon_choices(con, f),
        "prediction": predictability(con, f.team_id, f.map),
    }
    out["takeaway"] = takeaway(out)
    return out


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{round(value * 100)}%"


def _clear(share: float, n: int, league: float) -> bool:
    """True when the 95% interval of the team's share leaves out every team's share."""
    low, high = wilson_interval(round(share * n), n)
    return high < league or low > league


def takeaway(o: dict[str, Any]) -> list[str]:
    lines = []
    s = {x["situation"]: x for x in o["situations"]}
    loss = s["after_pistol_loss"]
    n = loss["team"]["rounds"]
    if n >= 5:
        forced = (loss["team"]["half"] or 0) + (loss["team"]["full"] or 0)
        league_forced = (loss["league"]["half"] or 0) + (loss["league"]["full"] or 0)
        clear = " That is a clear difference, not chance." if _clear(forced, n, league_forced) else ""
        lines.append(f"After losing a pistol round, {o['team_name']} buy (half or full) in {_pct(forced)} of {n} next "
                     f"rounds and save in {_pct(loss['team']['eco'])}; every team buys in {_pct(league_forced)}.{clear}")
    streak = s["after_losses"]
    if streak["team"]["rounds"] >= 5:
        lines.append(f"After two or more lost rounds in a row they full-buy {_pct(streak['team']['full'])} of the time "
                     f"(every team: {_pct(streak['league']['full'])}) and save {_pct(streak['team']['eco'])}.")
    p = o["prediction"]
    m, lg = p["model"], p["league_model"]
    if m["rounds"]:
        league = _pct(lg["accuracy"])
        verdict = {
            "too_few": f"A prediction from every team's habits got {league}; too few later rounds to tell the two apart.",
            "better": f"A prediction from every team's habits got only {league}, so their own buying style is readable.",
            "worse": f"A prediction from every team's habits did better ({league}).",
            "same": (f"A prediction from every team's habits did about as well ({league}): money, not team style, "
                     "decides most of their buys."),
        }[p["verdict"]]
        lines.append(f"Fitted on earlier matches, the prediction named their buy correctly in {m['correct']} of "
                     f"{m['rounds']} rounds of later matches ({_pct(m['accuracy'])}). {verdict}")
    return lines
