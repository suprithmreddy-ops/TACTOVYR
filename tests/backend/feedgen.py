"""Generate a test dataset in the same file format as the licensed data.

The matches, teams, players and maps are invented. The generator plants a few
known tendencies and one response effect so the tests
have something real to find, and it writes GRID-style feeds, ability
supplements and index files so the normal ingestion pipeline reads them.
Nothing here is derived from the licensed dataset.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import random
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import zstandard


def _json(value: Any) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode("utf-8")


# Event names of the generated matches, mapped to the analysis periods.
TEST_SPLIT_EVENTS: dict[str, tuple[str, ...]] = {
    "discovery": ("Test League - Opening Split",),
    "tuning": ("Test League - Invitational",),
    "heldout": ("Test League - Closing Split",),
}

MAPS = {
    "meridian": {"a_site": (2400, 7600), "b_site": (7600, 7400), "mid": (5000, 5200), "a_main": (2200, 4200),
                 "b_main": (7800, 4000), "attacker_spawn": (5000, 1200), "defender_spawn": (5000, 8900)},
    "solace": {"a_site": (2000, 6800), "b_site": (8000, 7800), "mid": (5200, 4800), "a_main": (2600, 3400),
               "b_main": (7400, 3600), "attacker_spawn": (5000, 900), "defender_spawn": (5200, 9100)},
    "tundra": {"a_site": (2800, 8000), "b_site": (7200, 7000), "mid": (4600, 5600), "a_main": (1800, 4800),
               "b_main": (8200, 4600), "attacker_spawn": (4800, 1000), "defender_spawn": (5000, 9200)},
}
BOUNDS = {"min": {"x": 0.0, "y": 0.0}, "max": {"x": 10000.0, "y": 10000.0}}

AGENTS = {
    "omen": ("dark-cover", "paranoia", "shrouded-step"),
    "viper": ("toxic-screen", "poison-cloud", "snake-bite"),
    "sova": ("recon-bolt", "owl-drone", "shock-bolt"),
    "killjoy": ("turret", "alarmbot", "nanoswarm"),
    "cypher": ("trapwire", "spycam", "cyber-cage"),
    "jett": ("cloudburst", "updraft", "tailwind"),
    "breach": ("flashpoint", "fault-line", "aftershock"),
    "raze": ("paint-shells", "boom-bot", "blast-pack"),
    "fade": ("haunt", "prowler", "seize"),
    "kay/o": ("flash-drive", "zero-point", "frag-ment"),
}
FLASHES = {"paranoia", "flashpoint", "flash-drive"}

TEAMS = [
    ("9001", "Northwind", ["Halden", "Mirek", "Sefa", "Tovin", "Qiro"]),
    ("9002", "Ember Coast", ["Lusk", "Arvo", "Pell", "Nadi", "Vence"]),
    ("9003", "Granite Owls", ["Brask", "Oteo", "Wynn", "Calder", "Isko"]),
    ("9004", "Static Bloom", ["Remy", "Juno", "Faro", "Kestel", "Dace"]),
    ("9005", "Tidebreak", ["Sorell", "Ivar", "Mako", "Teague", "Lior"]),
    ("9006", "Velvet Circuit", ["Pryce", "Ondra", "Zell", "Hask", "Emry"]),
]
COMPOSITIONS = [
    ("omen", "sova", "killjoy", "jett", "breach"),
    ("viper", "fade", "cypher", "raze", "kay/o"),
    ("omen", "breach", "cypher", "jett", "sova"),
]


@dataclass
class Signature:
    agent: str
    ability: str
    side: str
    zone: str
    early: float     # chance per round in the opening and invitational events
    late: float      # chance per round in the closing event
    setup: bool      # cast during the buy phase


@dataclass
class TeamModel:
    team_id: str
    name: str
    players: list[tuple[str, str]]
    strength: float
    awper: int
    operator_rate: float
    signatures: dict[str, list[Signature]] = field(default_factory=dict)
    comps: dict[str, tuple[str, ...]] = field(default_factory=dict)


def build_teams(rng: random.Random) -> list[TeamModel]:
    teams = []
    for index, (team_id, name, names) in enumerate(TEAMS):
        players = [(f"{team_id}{i}", n) for i, n in enumerate(names)]
        team = TeamModel(team_id, name, players, strength=rng.uniform(-0.06, 0.06), awper=3,
                         operator_rate=[0.65, 0.25, 0.5, 0.15, 0.45, 0.35][index])
        for map_index, game_map in enumerate(MAPS):
            comp = COMPOSITIONS[(index + map_index) % len(COMPOSITIONS)]
            sentinel = next(a for a in comp if a in ("killjoy", "cypher"))
            controller = comp[0]
            sigs = [
                Signature(sentinel, AGENTS[sentinel][0], "defender", rng.choice(["a_site", "b_site"]), 0.75, 0.75, True),
                Signature(controller, AGENTS[controller][0], "attacker", rng.choice(["a_main", "b_main"]), 0.6,
                          0.6 if index % 2 == 0 else 0.05, False),
                Signature(comp[1], AGENTS[comp[1]][0], "attacker", "mid", 0.5, 0.45 if index % 3 else 0.05, False),
            ]
            team.signatures[game_map] = sigs
            team.comps[game_map] = comp
        teams.append(team)
    return teams


def iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms % 1000:03d}Z"


class FeedWriter:
    """Collects envelopes and supplement records for one series."""

    def __init__(self, series_id: str) -> None:
        self.series_id = series_id
        self.sequence = 0
        self.envelopes: list[dict[str, Any]] = []
        self.supplement: list[dict[str, Any]] = []
        self.counter = 0

    def next_id(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}-{self.series_id}-{self.counter:06d}"

    def emit(self, ms: int, event: dict[str, Any]) -> str:
        self.sequence += 1
        event_id = event.get("id") or self.next_id("ev")
        event["id"] = event_id
        event.setdefault("includesFullState", False)
        self.envelopes.append({"id": self.next_id("env"), "correlationId": self.next_id("cor"), "occurredAt": iso(ms),
                               "seriesId": self.series_id, "sequenceNumber": self.sequence, "events": [event]})
        return event_id


def _event(actor_type: str, actor_id: str, action: str, target_type: str, target_id: str, **extra: Any) -> dict[str, Any]:
    event = {"type": f"{actor_type}-{action}-{target_type}", "action": action,
             "actor": {"type": actor_type, "id": actor_id}, "target": {"type": target_type, "id": target_id}}
    event.update(extra)
    return event


def _near(rng: random.Random, point: tuple[int, int], spread: float) -> tuple[float, float]:
    return (round(min(9900, max(100, rng.gauss(point[0], spread))), 1),
            round(min(9900, max(100, rng.gauss(point[1], spread))), 1))


def simulate_series(rng: random.Random, series_id: str, start_ms: int, team_a: TeamModel, team_b: TeamModel,
                    maps: list[str], late: bool, quirks: bool = False) -> FeedWriter:
    w = FeedWriter(series_id)
    ms = start_ms
    w.emit(ms, _event("grid", "grid", "started", "feed", series_id))
    finished_games = []
    for game_number, game_map in enumerate(maps, start=1):
        game_id = f"g{series_id}-{game_number}"
        ms += 60_000
        state = {"id": game_id, "sequenceNumber": game_number, "map": {"name": game_map, "bounds": BOUNDS}}
        w.emit(ms, _event("series", series_id, "started", "game", game_id, target={"type": "game", "id": game_id, "state": state},
                          seriesStateDelta={"id": series_id, "games": [{"id": game_id}]}))
        score = {team_a.team_id: 0, team_b.team_id: 0}
        round_no = 0
        while max(score.values()) < 13 and round_no < 25:
            round_no += 1
            attackers, defenders = (team_a, team_b) if round_no <= 12 else (team_b, team_a)
            ms = simulate_round(rng, w, series_id, game_id, game_map, round_no, ms, attackers, defenders, score, late,
                                quirks and game_number == 1 and round_no == 3)
        winner = max(score, key=lambda k: score[k])
        finished_games.append({"id": game_id, "sequenceNumber": game_number, "map": {"name": game_map, "bounds": BOUNDS},
                               "finished": True, "teams": [
                                   {"id": t.team_id, "name": t.name, "score": score[t.team_id], "won": t.team_id == winner}
                                   for t in (team_a, team_b)]})
        ms += 1000
        w.emit(ms, _event("series", series_id, "ended", "game", game_id,
                          seriesStateDelta={"id": series_id, "games": [{"id": game_id}]}))
    ms += 1000
    final = {"id": series_id, "valid": True, "finished": True, "games": finished_games,
             "teams": [{"id": t.team_id, "name": t.name} for t in (team_a, team_b)]}
    w.emit(ms, _event("tournament", "t", "ended", "series", series_id, includesFullState=True, seriesState=final))
    w.emit(ms + 1, _event("grid", "grid", "ended", "feed", series_id))
    return w


def simulate_round(rng: random.Random, w: FeedWriter, series_id: str, game_id: str, game_map: str, round_no: int,
                   ms: int, attackers: TeamModel, defenders: TeamModel, score: dict[str, int], late: bool,
                   restart: bool) -> int:
    zones = MAPS[game_map]
    delta = {"id": series_id, "games": [{"id": game_id}]}
    ms += 5000
    round_state = {"id": f"round-{round_no}", "sequenceNumber": round_no}
    if restart:
        # An abandoned first attempt: its events must be discarded by ingestion.
        w.emit(ms, _event("game", game_id, "started", "round", round_state["id"], target={"type": "round", "id": round_state["id"], "state": round_state}, seriesStateDelta=delta))
        p = attackers.players[0]
        w.emit(ms + 500, _event("player", p[0], "used", "ability", "dark-cover",
                                actor={"type": "player", "id": p[0], "state": {"teamId": attackers.team_id, "side": "attacker", "game": {"position": {"x": 5000.0, "y": 5000.0}}}},
                                seriesStateDelta=delta))
        ms += 2000
    w.emit(ms, _event("game", game_id, "started", "round", round_state["id"], target={"type": "round", "id": round_state["id"], "state": round_state}, seriesStateDelta=delta))

    pistol = round_no in (1, 13)
    loadouts: dict[str, dict[str, Any]] = {}
    buy: dict[str, str] = {}
    for team, side in ((attackers, "attacker"), (defenders, "defender")):
        roll = rng.random()
        buy[team.team_id] = "pistol" if pistol else "eco" if roll < 0.13 else "half" if roll < 0.26 else "full"
        comp = team.comps[game_map]
        players = []
        for index, (pid, pname) in enumerate(team.players):
            kind = buy[team.team_id]
            items = ["melee", "classic"]
            if kind == "pistol":
                value = rng.randint(700, 950)
                items.append("ghost" if rng.random() < 0.5 else "classic")
            elif kind == "eco":
                value = rng.randint(900, 1700)
                items.append("sheriff")
            elif kind == "half":
                value = rng.randint(2300, 3300)
                items += [rng.choice(["spectre", "bulldog", "marshal"]), "lightshield"]
            else:
                value = rng.randint(3900, 4800)
                rate = team.operator_rate * (0.5 if late and team.team_id in ("9003", "9005") else 1)
                gun = "operator" if index == team.awper and rng.random() < rate else rng.choice(["vandal", "phantom"])
                items += [gun, "heavyshield"]
            players.append({"id": pid, "name": pname, "character": {"id": comp[index]}, "money": rng.randint(0, 800),
                            "loadoutValue": value, "inventory": {"items": [{"id": i} for i in items]}})
        loadouts[team.team_id] = {"side": side, "players": players}

    ms += 30_000
    freeze_end = ms
    full = {"id": series_id, "games": [{"id": game_id, "map": {"name": game_map, "bounds": BOUNDS}, "teams": [
        {"id": t.team_id, "name": t.name, "side": loadouts[t.team_id]["side"], "players": loadouts[t.team_id]["players"]}
        for t in (attackers, defenders)]}]}
    w.emit(ms, _event("round", round_state["id"], "ended", "freezetime", f"freezetime-{round_no}", includesFullState=True,
                      seriesState=full, seriesStateDelta=delta))

    def has_operator(model: TeamModel) -> bool:
        return any(i["id"] == "operator" for player in loadouts[model.team_id]["players"] for i in player["inventory"]["items"])

    early_flash = False
    casts: list[tuple[int, TeamModel, str, str, str, tuple[float, float]]] = []
    for team, side in ((attackers, "attacker"), (defenders, "defender")):
        comp = team.comps[game_map]
        for sig in team.signatures[game_map]:
            if sig.side != side or sig.agent not in comp:
                continue
            if rng.random() < (sig.late if late else sig.early):
                pid = team.players[comp.index(sig.agent)][0]
                t = rng.randint(-25_000, -3_000) if sig.setup else rng.randint(2_000, 18_000)
                casts.append((t, team, side, pid, sig.ability, _near(rng, zones[sig.zone], 150)))
        for index, (pid, _) in enumerate(team.players):
            agent = comp[index]
            if rng.random() < 0.55:
                ability = rng.choice(AGENTS[agent])
                zone = rng.choice(list(zones))
                t = rng.randint(0, 70_000)
                casts.append((t, team, side, pid, ability, _near(rng, zones[zone], 900)))
                if side == "attacker" and ability in FLASHES and t < 25_000:
                    early_flash = True
        if side == "attacker" and buy[team.team_id] == "full" and rng.random() < 0.45:
            flasher = next((i for i, a in enumerate(comp) if any(x in FLASHES for x in AGENTS[a])), None)
            if flasher is not None:
                ability = next(x for x in AGENTS[comp[flasher]] if x in FLASHES)
                casts.append((rng.randint(3_000, 20_000), team, side, team.players[flasher][0], ability,
                              _near(rng, zones[rng.choice(["a_main", "b_main", "mid"])], 500)))
                early_flash = True

    marks: dict[str, list[tuple[int, float, float]]] = {}
    for t, team, side, pid, ability, (x, y) in sorted(casts, key=lambda c: c[0]):
        marks.setdefault(pid, []).append((t, x, y))
        event_id = w.emit(freeze_end + t, _event("player", pid, "used", "ability", ability,
                          actor={"type": "player", "id": pid, "state": {"teamId": team.team_id, "side": side,
                                                                         "game": {"position": {"x": x, "y": y}}}},
                          seriesStateDelta=delta))
        quality = "missing_both" if rng.random() < 0.02 else "ok"
        record = {"series_id": series_id, "game_id": game_id, "grid_event_id": event_id, "in_grid": True,
                  "occurred_at": iso(freeze_end + t), "player_id": pid, "ability": ability, "slot": "ABILITY_1",
                  "charges_consumed": 1, "quality": quality,
                  "frame_before": None if quality != "ok" else {"offset_ms": -90, "position": {"x": x, "y": y, "z": 0.0}},
                  "frame_after": None if quality != "ok" else {"offset_ms": 110, "position": {"x": x, "y": y, "z": 0.0}},
                  "interpolated": None if quality != "ok" else {
                      "weight": 0.45, "position": {"x": round(x + rng.uniform(-40, 40), 1), "y": round(y + rng.uniform(-40, 40), 1), "z": 0.0},
                      "view": {"x": 0.0, "y": 1.0, "z": 0.0}, "velocity": {"x": 0.0, "y": 0.0, "z": 0.0}}}
        w.supplement.append(record)

    value = {"pistol": 0, "eco": -0.32, "half": -0.15, "full": 0}
    p_attack = 0.47 + attackers.strength - defenders.strength + value[buy[attackers.team_id]] - value[buy[defenders.team_id]]
    if has_operator(defenders) and buy[attackers.team_id] == "full":
        p_attack -= 0.1
        if early_flash:
            p_attack += 0.26
    p_attack = min(0.92, max(0.08, p_attack))
    attackers_win = rng.random() < p_attack
    winner, loser = (attackers, defenders) if attackers_win else (defenders, attackers)

    alive = {attackers.team_id: [p[0] for p in attackers.players], defenders.team_id: [p[0] for p in defenders.players]}
    victims = [(loser, v) for v in alive[loser.team_id]] + [(winner, v) for v in rng.sample(alive[winner.team_id], rng.randint(0, 3))]
    rng.shuffle(victims)
    if rng.random() < 0.68:
        victims.sort(key=lambda v: v[0] is winner)
    t = rng.randint(12_000, 30_000)
    first = True
    planted = False
    planter_spot: tuple[str, float, float] | None = None
    kills: list[tuple[int, str, str]] = []
    for victim_team, victim in victims:
        killer_team = attackers if victim_team is defenders else defenders
        if not alive[killer_team.team_id] or victim not in alive[victim_team.team_id]:
            continue
        killer = rng.choice(alive[killer_team.team_id])
        killer_items = next(p for p in loadouts[killer_team.team_id]["players"] if p["id"] == killer)["inventory"]["items"]
        guns = [i["id"] for i in killer_items if i["id"] not in ("melee", "heavyshield", "lightshield")]
        weapon = "operator" if "operator" in guns and rng.random() < 0.75 else guns[-1]
        spot = rng.choice(["a_site", "b_site", "mid", "a_main", "b_main"])
        kx, ky = _near(rng, zones[spot], 700)
        vx, vy = _near(rng, (int(kx), int(ky)), 900)
        w.emit(freeze_end + t, _event(
            "player", killer, "killed", "player", victim,
            actor={"type": "player", "id": killer, "state": {"teamId": killer_team.team_id, "game": {"position": {"x": kx, "y": ky}}},
                   "stateDelta": {"round": {"weaponKills": {weapon: 1}, **({"firstKill": True} if first else {})}}},
            target={"type": "player", "id": victim, "state": {"teamId": victim_team.team_id, "game": {"position": {"x": vx, "y": vy}}}},
            seriesStateDelta=delta))
        alive[victim_team.team_id].remove(victim)
        marks.setdefault(killer, []).append((t, kx, ky))
        marks.setdefault(victim, []).append((t, vx, vy))
        kills.append((t, killer, victim))
        first = False
        t += rng.randint(2_000, 9_000)
        if not planted and attackers_win and alive[attackers.team_id] and rng.random() < 0.3:
            planted = True
            planter = rng.choice(alive[attackers.team_id])
            px, py = _near(rng, zones[rng.choice(["a_site", "b_site"])], 300)
            marks.setdefault(planter, []).append((t, px, py))
            planter_spot = (planter, px, py)
            w.emit(freeze_end + t, _event("player", planter, "completed", "plantBomb", "plantBomb",
                                          actor={"type": "player", "id": planter, "state": {"teamId": attackers.team_id, "game": {"position": {"x": px, "y": py}}}},
                                          seriesStateDelta=delta))
    if not restart and round_no == 4 and rng.random() < 0.5:
        # A kill that GRID later reverts.
        p, q = attackers.players[0][0], defenders.players[0][0]
        undone = w.emit(freeze_end + t, _event("player", p, "killed", "player", q,
                        actor={"type": "player", "id": p, "state": {"teamId": attackers.team_id, "game": {"position": {"x": 5000.0, "y": 5000.0}}},
                               "stateDelta": {"round": {"weaponKills": {"vandal": 1}}}},
                        target={"type": "player", "id": q, "state": {"teamId": defenders.team_id, "game": {"position": {"x": 5100.0, "y": 5000.0}}}},
                        seriesStateDelta=delta))
        w.emit(freeze_end + t + 10, _event("player", p, "!killed", "player", q, revertedEventId=undone, seriesStateDelta=delta))
    end = freeze_end + max(t, 40_000) + rng.randint(1_000, 8_000)
    win_type = "bombExploded" if planted and attackers_win else "opponentEliminated"
    simulate_movement(random.Random(f"{game_id}:{round_no}"), w, series_id, game_id, game_map, freeze_end, end,
                      attackers, defenders, marks, kills)
    if planter_spot and attackers_win:
        planter, px, py = planter_spot
        w.emit(end - 200, _event("player", planter, "completed", "explodeBomb", "explodeBomb",
                                 actor={"type": "player", "id": planter, "state": {"teamId": attackers.team_id, "game": {"position": {"x": px, "y": py}}}},
                                 seriesStateDelta=delta))
    score[winner.team_id] += 1
    w.emit(end, _event("team", winner.team_id, "won", "round", round_state["id"],
                       actor={"type": "team", "id": winner.team_id, "stateDelta": {"round": {"won": True, "winType": win_type}}},
                       seriesStateDelta=delta))
    w.emit(end + 1, _event("game", game_id, "ended", "round", round_state["id"], seriesStateDelta=delta))
    return end


HOLDS = ("a_site", "a_site", "mid", "b_site", "b_site")


def simulate_movement(rng: random.Random, w: FeedWriter, series_id: str, game_id: str, game_map: str, freeze_end: int,
                      end: int, attackers: TeamModel, defenders: TeamModel, marks: dict[str, list[tuple[int, float, float]]],
                      kills: list[tuple[int, str, str]]) -> None:
    """Emit clock events carrying every player's position, and damage before each kill.

    Each player follows waypoints (spawn, then a lane and a site for attackers, a
    held position for defenders) and passes exactly through the places where the
    round's casts, kills and plants happened. Movement uses its own random stream
    so the rest of the generated data does not change.
    """
    zones = MAPS[game_map]
    delta = {"id": series_id, "games": [{"id": game_id}]}
    target = rng.choice(["a_site", "b_site"])
    lane = "a_main" if target == "a_site" else "b_main"
    deaths = {victim: t for t, _, victim in kills}
    paths: dict[str, list[tuple[int, float, float]]] = {}
    for team, side in ((attackers, "attacker"), (defenders, "defender")):
        for index, (pid, _) in enumerate(team.players):
            spawn = _near(rng, zones[f"{side}_spawn"], 300)
            if side == "attacker":
                route = lane if index < 3 else "mid"
                points = [(rng.randint(6_000, 12_000), *_near(rng, zones[route], 400)),
                          (rng.randint(24_000, 34_000), *_near(rng, zones[lane], 350)),
                          (rng.randint(38_000, 48_000), *_near(rng, zones[target], 450))]
            else:
                hold = HOLDS[index]
                points = [(rng.randint(4_000, 9_000), *_near(rng, zones[hold], 400)),
                          (rng.randint(20_000, 30_000), *_near(rng, zones[hold], 300)),
                          (rng.randint(40_000, 55_000), *_near(rng, zones[hold], 300))]
            events = marks.get(pid, [])
            # Waypoints close in time to a recorded event give way to it, so paths do not zig-zag.
            points = [p for p in points if all(abs(p[0] - e[0]) > 5_000 for e in events)]
            paths[pid] = sorted([(-30_000, *spawn), *points, *events])

    def position(player: str, at: int) -> tuple[float, float]:
        path = paths[player]
        if at <= path[0][0]:
            return path[0][1], path[0][2]
        for (t0, x0, y0), (t1, x1, y1) in zip(path, path[1:]):
            if t0 <= at <= t1:
                share = (at - t0) / (t1 - t0) if t1 > t0 else 1.0
                return round(x0 + (x1 - x0) * share, 1), round(y0 + (y1 - y0) * share, 1)
        return path[-1][1], path[-1][2]

    hits = {victim: t - 400 for t, _, victim in kills}
    for t, killer, victim in kills:
        w.emit(freeze_end + t - 400, _event("player", killer, "damaged", "player", victim, seriesStateDelta=delta))

    t = -28_000
    while freeze_end + t < end:
        teams = []
        for team in (attackers, defenders):
            players = []
            for pid, _ in team.players:
                dead = pid in deaths and t >= deaths[pid]
                stop = deaths[pid] if dead else t
                x, y = position(pid, stop)
                health = 0 if dead else 30 if pid in hits and t >= hits[pid] else 100
                players.append({"id": pid, "position": {"x": x, "y": y}, "alive": not dead, "currentHealth": health})
            teams.append({"id": team.team_id, "players": players})
        state = {"id": series_id, "games": [{"id": game_id, "teams": teams}]}
        w.emit(freeze_end + t, _event("game", game_id, "set", "gameClock", f"clock-{game_id}", seriesState=state,
                                      seriesStateDelta=delta))
        t += 4_000 if t < 0 else 1_500


def schedule(rng: random.Random, teams: list[TeamModel]) -> Iterator[tuple[str, str, datetime, TeamModel, TeamModel, bool]]:
    pairs = [(a, b) for i, a in enumerate(teams) for b in teams[i + 1:]]
    plans = [("discovery", datetime(2030, 2, 1, tzinfo=timezone.utc), 2, False),
             ("tuning", datetime(2030, 5, 10, tzinfo=timezone.utc), 1, False),
             ("heldout", datetime(2030, 7, 5, tzinfo=timezone.utc), 2, True)]
    for split, start, cycles, late in plans:
        event = TEST_SPLIT_EVENTS[split][0]
        day = 0
        for _ in range(cycles):
            order = pairs[:]
            rng.shuffle(order)
            if split == "tuning":
                order = order[:8]
            for a, b in order:
                yield event, split, start + timedelta(days=day, hours=18), a, b, late
                day += 1


def write_dataset(out_dir: Path, seed: int = 7, quirks: bool = True) -> dict[str, int]:
    rng = random.Random(seed)
    teams = build_teams(rng)
    (out_dir / "val").mkdir(parents=True, exist_ok=True)
    (out_dir / "val-ability-supplements").mkdir(parents=True, exist_ok=True)
    (out_dir / "meta").mkdir(parents=True, exist_ok=True)
    compressor = zstandard.ZstdCompressor(level=6)
    index_rows = []
    rounds = 0
    for number, (event, split, when, a, b, late) in enumerate(schedule(rng, teams), start=1):
        series_id = str(990000 + number)
        maps = rng.sample(list(MAPS), 3 if rng.random() < 0.35 else 2)
        writer = simulate_series(rng, series_id, int(when.timestamp() * 1000), a, b, maps, late,
                                 quirks=quirks and number == 1)
        rounds += sum(1 for e in writer.envelopes if e["events"][0]["type"] == "team-won-round")
        feed = f"val/events_{series_id}_grid.jsonl.zst"
        supplement = f"val-ability-supplements/{series_id}.jsonl.zst"
        (out_dir / feed).write_bytes(compressor.compress(b"\n".join(_json(e) for e in writer.envelopes) + b"\n"))
        (out_dir / supplement).write_bytes(compressor.compress(b"\n".join(_json(r) for r in writer.supplement) + b"\n"))
        index_rows.append({"series_id": series_id, "event": event, "stage": "Regular Season",
                           "scheduled_start": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "teams": f"{a.name} vs {b.name}",
                           "file": feed, "ability_supplement": supplement})
    with (out_dir / "val" / "series.csv").open("w", newline="", encoding="utf-8") as handle:
        writer_csv = csv.DictWriter(handle, fieldnames=list(index_rows[0]))
        writer_csv.writeheader()
        writer_csv.writerows(index_rows)
    buffer = io.StringIO()
    team_csv = csv.writer(buffer)
    team_csv.writerow(["title", "team_id", "name"])
    for t in teams:
        team_csv.writerow(["val", t.team_id, t.name])
    (out_dir / "meta" / "teams.csv").write_text(buffer.getvalue(), encoding="utf-8")
    return {"series": len(index_rows), "rounds": rounds}


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Write the test dataset.")
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args(argv)
    print(json.dumps(write_dataset(args.out_dir, args.seed)))


if __name__ == "__main__":
    main()
