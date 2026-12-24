"""Opening Duels: the first kill of each round.

The first kill decides a lot: across the data the team that gets it wins about
seven rounds in ten. This module shows how often a team wins that duel, who
takes it for them, where and when it happens, and how much the round result
depends on it, each next to the same figure for every team in scope.
"""

from __future__ import annotations

from typing import Any

import duckdb

from ..stats import wilson_interval
from .common import Filters, rate, rows, team_name
from .tactical import map_geometry

DUEL_CELL_CM = 600
MAX_POINTS = 1500
# Seconds after the barriers drop, as the clock reads in the round.
TIME_BUCKETS = ((0, 10_000, "0:00 to 0:10"), (10_000, 20_000, "0:10 to 0:20"), (20_000, 40_000, "0:20 to 0:40"),
                (40_000, 10**9, "after 0:40"))
MIN_PLAYER_DUELS = 10


def _ci(successes: int, trials: int) -> list[float] | None:
    if not trials:
        return None
    low, high = wilson_interval(successes, trials)
    return [round(low, 4), round(high, 4)]


def _league(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    """Opening figures for every team over the same maps, sides and periods."""
    league = Filters(map=f.map, side=f.side, splits=f.splits, date_from=f.date_from, date_to=f.date_to)
    where, params = league.round_conditions("tr")
    found = rows(con, f"""
        SELECT COUNT(*) AS rounds,
               COUNT(*) FILTER (WHERE tr.first_kill) AS openings_won,
               COUNT(*) FILTER (WHERE tr.first_kill AND tr.won) AS won_after_opening,
               COUNT(*) FILTER (WHERE NOT tr.first_kill AND tr.won) AS won_after_losing_opening,
               COUNT(*) FILTER (WHERE NOT tr.first_kill) AS openings_lost
        FROM team_rounds tr WHERE {where} AND tr.first_kill IS NOT NULL
    """, params)[0]
    timing = rows(con, f"""
        SELECT k.t_ms FROM kills k
        JOIN team_rounds tr ON tr.game_id = k.game_id AND tr.round_no = k.round_no AND tr.team_id = k.killer_team
        WHERE k.first_kill AND {where}
    """, params)
    return {
        "rounds": found["rounds"],
        "opening_rate": rate(found["openings_won"], found["rounds"]),
        "win_after_opening": rate(found["won_after_opening"], found["openings_won"]),
        "win_after_losing_opening": rate(found["won_after_losing_opening"], found["openings_lost"]),
        "timing": _timing([t["t_ms"] for t in timing]),
    }


def _timing(times: list[int]) -> list[dict[str, Any]]:
    total = len(times)
    out = []
    for low, high, label in TIME_BUCKETS:
        n = sum(1 for t in times if low <= t < high)
        out.append({"label": label, "duels": n, "share": rate(n, total)})
    return out


def opening_duels(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    if not f.team_id:
        raise ValueError("team_id is required")
    where, params = f.round_conditions("tr")

    totals = rows(con, f"""
        SELECT COUNT(*) AS rounds,
               COUNT(*) FILTER (WHERE tr.first_kill) AS openings_won,
               COUNT(*) FILTER (WHERE NOT tr.first_kill) AS openings_lost,
               COUNT(*) FILTER (WHERE tr.first_kill AND tr.won) AS won_after_opening,
               COUNT(*) FILTER (WHERE NOT tr.first_kill AND tr.won) AS won_after_losing_opening,
               COUNT(*) FILTER (WHERE tr.split = 'discovery') AS discovery_rounds,
               COUNT(*) FILTER (WHERE tr.split = 'discovery' AND tr.first_kill) AS discovery_openings_won,
               COUNT(*) FILTER (WHERE tr.split = 'heldout') AS heldout_rounds,
               COUNT(*) FILTER (WHERE tr.split = 'heldout' AND tr.first_kill) AS heldout_openings_won
        FROM team_rounds tr WHERE {where} AND tr.first_kill IS NOT NULL
    """, params)[0]
    team = {
        **totals,
        "opening_rate": rate(totals["openings_won"], totals["rounds"]),
        "opening_rate_ci": _ci(totals["openings_won"], totals["rounds"]),
        "win_after_opening": rate(totals["won_after_opening"], totals["openings_won"]),
        "win_after_losing_opening": rate(totals["won_after_losing_opening"], totals["openings_lost"]),
        "discovery_opening_rate": rate(totals["discovery_openings_won"], totals["discovery_rounds"]),
        "heldout_opening_rate": rate(totals["heldout_openings_won"], totals["heldout_rounds"]),
    }

    duels = rows(con, f"""
        WITH scope AS (SELECT * FROM team_rounds tr WHERE {where})
        SELECT k.game_id, k.round_no, s.map, s.side, s.won AS round_won, s.split,
               CAST(CAST(s.scheduled_start AS DATE) AS VARCHAR) AS date,
               (k.killer_team = s.team_id) AS team_won_duel,
               k.killer_id, k.victim_id, k.weapon, k.t_ms,
               round(k.killer_x, 0) AS killer_x, round(k.killer_y, 0) AS killer_y,
               round(k.victim_x, 0) AS victim_x, round(k.victim_y, 0) AS victim_y
        FROM kills k JOIN scope s ON s.game_id = k.game_id AND s.round_no = k.round_no
        WHERE k.first_kill AND (k.killer_team = s.team_id OR k.victim_team = s.team_id)
        ORDER BY s.scheduled_start, k.game_id, k.round_no
    """, params)

    names = {r["player_id"]: r["name"] for r in rows(con, f"""
        SELECT rp.player_id, any_value(rp.player_name) AS name FROM round_players rp
        JOIN team_rounds tr ON tr.game_id = rp.game_id AND tr.round_no = rp.round_no AND tr.team_id = rp.team_id
        WHERE {where} AND rp.agent IS NOT NULL GROUP BY ALL
    """, params)}

    # Per player: duels taken for the team (as killer or victim) and how they went.
    # Every team's opening success by side, over the same maps and periods, is what a player is compared with.
    lwhere, lparams = Filters(map=f.map, splits=f.splits, date_from=f.date_from, date_to=f.date_to).round_conditions("tr")
    league_side = rows(con, f"""
        SELECT tr.side, COUNT(*) FILTER (WHERE tr.first_kill) AS won, COUNT(*) AS duels
        FROM team_rounds tr WHERE {lwhere} AND tr.first_kill IS NOT NULL GROUP BY ALL
    """, lparams)
    league_by_side = {r["side"]: rate(r["won"], r["duels"]) for r in league_side}
    players: dict[str, dict[str, Any]] = {}
    for d in duels:
        pid = d["killer_id"] if d["team_won_duel"] else d["victim_id"]
        if pid not in names:
            continue
        p = players.setdefault(pid, {"player_id": pid, "name": names[pid], "duels": 0, "won": 0,
                                     "attack_duels": 0, "attack_won": 0, "defense_duels": 0, "defense_won": 0,
                                     "discovery_duels": 0, "discovery_won": 0, "heldout_duels": 0, "heldout_won": 0,
                                     "weapons": {}})
        side = "attack" if d["side"] == "attacker" else "defense"
        for prefix in ("", f"{side}_", f"{d['split']}_" if d["split"] in ("discovery", "heldout") else None):
            if prefix is None:
                continue
            p[f"{prefix}duels"] += 1
            p[f"{prefix}won"] += int(d["team_won_duel"])
        if d["team_won_duel"] and d["weapon"]:
            p["weapons"][d["weapon"]] = p["weapons"].get(d["weapon"], 0) + 1
    total_duels = sum(p["duels"] for p in players.values())
    player_list = []
    for p in players.values():
        expected = ((p["attack_duels"] * (league_by_side.get("attacker") or 0))
                    + (p["defense_duels"] * (league_by_side.get("defender") or 0))) / max(1, p["duels"])
        top_weapon = max(p["weapons"].items(), key=lambda kv: (kv[1], kv[0]))[0] if p["weapons"] else None
        player_list.append({
            "player_id": p["player_id"], "name": p["name"], "duels": p["duels"], "won": p["won"],
            "share": rate(p["duels"], total_duels),
            "success": rate(p["won"], p["duels"]),
            "success_ci": _ci(p["won"], p["duels"]),
            "league_success": round(expected, 4),
            "attack_duels": p["attack_duels"], "attack_success": rate(p["attack_won"], p["attack_duels"]),
            "defense_duels": p["defense_duels"], "defense_success": rate(p["defense_won"], p["defense_duels"]),
            "discovery_duels": p["discovery_duels"], "discovery_success": rate(p["discovery_won"], p["discovery_duels"]),
            "heldout_duels": p["heldout_duels"], "heldout_success": rate(p["heldout_won"], p["heldout_duels"]),
            "top_weapon": top_weapon,
            "enough": p["duels"] >= MIN_PLAYER_DUELS,
        })
    player_list.sort(key=lambda row: (-row["duels"], row["name"].lower()))

    # Where the duels happen: the point between the two players, in 6 m cells, per map and side.
    spots: dict[tuple[str, str, int, int], dict[str, Any]] = {}
    for d in duels:
        mx = (d["killer_x"] + d["victim_x"]) / 2
        my = (d["killer_y"] + d["victim_y"]) / 2
        key = (d["map"], d["side"], int(mx // DUEL_CELL_CM), int(my // DUEL_CELL_CM))
        s = spots.setdefault(key, {"map": key[0], "side": key[1], "cell": [key[2], key[3]], "duels": 0, "won": 0})
        s["duels"] += 1
        s["won"] += int(d["team_won_duel"])
    spot_list = sorted(spots.values(), key=lambda row: (-row["duels"], row["map"], row["side"], row["cell"]))[:12]
    for s in spot_list:
        s["success"] = rate(s["won"], s["duels"])

    league = _league(con, f)
    weapons: dict[str, int] = {}
    for d in duels:
        if d["team_won_duel"] and d["weapon"]:
            weapons[d["weapon"]] = weapons.get(d["weapon"], 0) + 1
    won_total = sum(weapons.values())

    points = [{k: d[k] for k in ("game_id", "round_no", "map", "side", "team_won_duel", "round_won", "t_ms", "weapon",
                                 "killer_x", "killer_y", "victim_x", "victim_y", "date")}
              | {"team_player": names.get(d["killer_id"] if d["team_won_duel"] else d["victim_id"])}
              for d in duels[-MAX_POINTS:]]

    out: dict[str, Any] = {
        "team_id": f.team_id,
        "team_name": team_name(con, f.team_id),
        "map": f.map,
        "side": f.side,
        "team": team,
        "league": league,
        "timing": _timing([d["t_ms"] for d in duels]),
        "players": player_list,
        "spots": spot_list,
        "duel_cell_cm": DUEL_CELL_CM,
        "weapons": [{"weapon": w, "kills": n, "share": rate(n, won_total)}
                    for w, n in sorted(weapons.items(), key=lambda kv: (-kv[1], kv[0]))[:6]],
        "points": points,
        "geometry": map_geometry(con, f.map) if f.map else None,
    }
    out["takeaway"] = takeaway(out)
    return out


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{round(value * 100)}%"


def takeaway(o: dict[str, Any]) -> list[str]:
    """Plain sentences a coach can act on, built only from the figures above."""
    t, lg = o["team"], o["league"]
    if not t["rounds"]:
        return []
    where = f" on {o['map'].capitalize()}" if o["map"] else ""
    lines = [f"{o['team_name']} win the opening duel in {_pct(t['opening_rate'])} of rounds{where} "
             f"(every team: {_pct(lg['opening_rate'])}). After winning it they take {_pct(t['win_after_opening'])} "
             f"of rounds; after losing it, {_pct(t['win_after_losing_opening'])}."]
    regulars = [p for p in o["players"] if p["enough"]]
    if regulars:
        lead = max(regulars, key=lambda p: (p["share"] or 0, p["name"]))
        lines.append(f"{lead['name']} takes the most opening duels for them ({_pct(lead['share'])}) and wins "
                     f"{_pct(lead['success'])} of them, against {_pct(lead['league_success'])} expected for the same sides.")
    # A player whose 95% interval sits wholly above or below the expected rate is a clear strength or weakness.
    for p in regulars:
        ci = p["success_ci"]
        if ci and (ci[1] < p["league_success"] or ci[0] > p["league_success"]):
            word = "only " if ci[1] < p["league_success"] else ""
            verdict = "a gap too large to be chance" if word else "clearly above what chance would give"
            lines.append(f"{p['name']} wins {word}{_pct(p['success'])} of {p['duels']} opening duels against "
                         f"{_pct(p['league_success'])} expected, {verdict}.")
    early = sum(b["share"] or 0 for b in o["timing"][:2])
    league_early = sum(b["share"] or 0 for b in lg["timing"][:2])
    if o["timing"] and lg["timing"]:
        pace = "earlier than" if early > league_early + 0.05 else "later than" if early < league_early - 0.05 else "at about the same time as"
        lines.append(f"{_pct(early)} of their opening duels happen in the first 20 seconds, {pace} most teams "
                     f"({_pct(league_early)}).")
    return lines
