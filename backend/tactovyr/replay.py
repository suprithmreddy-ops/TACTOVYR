"""Replay one GRID series feed into normalized round-level records.

The feed is processed in order. Every record that TACTOVYR keeps is stored as a
fact keyed by its GRID event ID, so a later event carrying ``revertedEventId``
removes exactly the fact it undoes. A restarted round discards the facts of the
earlier attempt, and a rolled-back game start removes the whole game.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .catalog import ability_category, main_weapon

ENVELOPE_KEYS = ("id", "occurredAt", "seriesId", "sequenceNumber", "events")
# Player positions are kept from the series state carried by events, at most one
# snapshot per round in this interval, to bound storage while keeping movement.
SNAPSHOT_MIN_GAP_MS = 500
# Replay facts that are not analysed: reverting one of them is not counted in the stats.
TRACK_KINDS = frozenset({"snapshot", "damage", "death", "revive", "spike"})
# Damage events by type: who caused it relative to the victim.
DAMAGE_KINDS = {"player-damaged-player": "enemy", "player-teamdamaged-player": "team", "player-selfdamaged-player": "self"}
# Deaths that are not kills by an opponent; they appear in replays but not in the kill analyses.
DEATH_KINDS = {"player-selfkilled-player": "self", "player-teamkilled-player": "team"}
HIT_PARTS = frozenset({"head", "body", "leg"})
# Revives are recorded as events (Sage's resurrection, Clove's self-revive). As a fallback, a
# dead player who takes damage this long after their death, or is seen this far from where
# they died, has been revived.
REVIVE_MIN_MS = 1_000
REVIVE_MOVE_CM = 150
# Snapshots are stored beside the fact their event produced, under a derived key.
SNAPSHOT_KEY = "{}#snapshot"


def parse_time_ms(value: Any) -> int | None:
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def as_id(value: Any) -> str | None:
    if isinstance(value, str) and 0 < len(value) <= 64:
        return value
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    return None


def as_position(value: Any) -> tuple[float, float] | None:
    if not isinstance(value, dict):
        return None
    x, y = value.get("x"), value.get("y")
    if isinstance(x, (int, float)) and isinstance(y, (int, float)) and math.isfinite(x) and math.isfinite(y):
        if abs(x) < 1e6 and abs(y) < 1e6:
            return float(x), float(y)
    return None


@dataclass(eq=False)
class Fact:
    event_id: str
    kind: str
    session: int
    game_id: str
    round_no: int
    occurred_ms: int
    payload: dict[str, Any]


@dataclass
class SeriesResult:
    series_id: str
    games: list[dict[str, Any]] = field(default_factory=list)
    rounds: list[dict[str, Any]] = field(default_factory=list)
    round_players: list[dict[str, Any]] = field(default_factory=list)
    casts: list[dict[str, Any]] = field(default_factory=list)
    kills: list[dict[str, Any]] = field(default_factory=list)
    plants: list[dict[str, Any]] = field(default_factory=list)
    tracks: list[dict[str, Any]] = field(default_factory=list)
    stats: dict[str, int] = field(default_factory=dict)


class SeriesReplay:
    def __init__(self, series_id: str) -> None:
        self.series_id = series_id
        self.facts: dict[str, Fact] = {}
        self.seen_event_ids: set[str] = set()
        self.session = 0
        self.game_id: str | None = None
        self.round_no = 0
        self.final_states: dict[int, dict[str, Any]] = {}
        self.last_snapshot: dict[tuple[int, str, int], int] = {}
        self.stats: dict[str, int] = {
            "envelopes": 0, "events": 0, "invalid_events": 0, "duplicate_events": 0,
            "reverted_events": 0, "unmatched_reverts": 0, "events_outside_game": 0,
        }

    def feed(self, envelopes: Iterable[dict[str, Any]]) -> SeriesResult:
        for envelope in envelopes:
            self._envelope(envelope)
        return self._finish()

    def _envelope(self, envelope: dict[str, Any]) -> None:
        if any(key not in envelope for key in ENVELOPE_KEYS) or not isinstance(envelope["events"], list):
            self.stats["invalid_events"] += 1
            return
        if as_id(envelope["seriesId"]) != self.series_id:
            raise ValueError("envelope belongs to a different series")
        occurred = parse_time_ms(envelope["occurredAt"])
        if occurred is None:
            self.stats["invalid_events"] += 1
            return
        self.stats["envelopes"] += 1
        for event in envelope["events"]:
            self._event(event, occurred)

    def _event(self, event: Any, occurred: int) -> None:
        if not isinstance(event, dict):
            self.stats["invalid_events"] += 1
            return
        event_id = as_id(event.get("id"))
        actor, target = event.get("actor"), event.get("target")
        if event_id is None or not isinstance(actor, dict) or not isinstance(target, dict):
            self.stats["invalid_events"] += 1
            return
        event_type = event.get("type")
        if event_type != f"{actor.get('type')}-{event.get('action')}-{target.get('type')}":
            self.stats["invalid_events"] += 1
            return
        if event_id in self.seen_event_ids:
            self.stats["duplicate_events"] += 1
            return
        self.seen_event_ids.add(event_id)
        self.stats["events"] += 1

        if event_type == "grid-started-feed":
            self.session += 1
            self.game_id, self.round_no = None, 0
            return
        if self.session == 0:
            self.session = 1

        reverted = event.get("revertedEventId")
        if reverted is not None:
            self._revert(as_id(reverted), event_type.replace("!", "", 1))
            return

        if event.get("includesFullState") and isinstance(event.get("seriesState"), dict):
            self.final_states[self.session] = event["seriesState"]

        handler = HANDLERS.get(event_type) or TRACK_HANDLERS.get(event_type)
        if handler is not None:
            handler(self, event, event_id, occurred)
        if isinstance(event.get("seriesState"), dict) and self.round_no > 0:
            self._snapshot(event, event_id, occurred)

    def _current_game(self, event: dict[str, Any]) -> str | None:
        delta = event.get("seriesStateDelta")
        if isinstance(delta, dict):
            games = delta.get("games")
            if isinstance(games, list) and len(games) == 1 and isinstance(games[0], dict):
                game_id = as_id(games[0].get("id"))
                if game_id:
                    return game_id
        return self.game_id

    def _add(self, event_id: str, kind: str, game_id: str | None, occurred: int, payload: dict[str, Any]) -> None:
        if game_id is None:
            self.stats["events_outside_game"] += 1
            return
        self.facts[event_id] = Fact(event_id, kind, self.session, game_id, self.round_no, occurred, payload)

    def _revert(self, event_id: str | None, original_type: str) -> None:
        if event_id:
            self.facts.pop(SNAPSHOT_KEY.format(event_id), None)
        fact = self.facts.pop(event_id, None) if event_id else None
        if fact is None:
            # Reverts of event types TACTOVYR does not keep (damage, item pickups, clock) have nothing to undo.
            if original_type in HANDLERS:
                self.stats["unmatched_reverts"] += 1
            return
        if fact.kind in TRACK_KINDS:
            return
        self.stats["reverted_events"] += 1
        if fact.kind == "round_start" and fact.game_id == self.game_id:
            started = [f.round_no for f in self.facts.values() if f.kind == "round_start" and f.game_id == fact.game_id]
            self.round_no = max(started, default=0)
        if fact.kind == "game_start" and fact.game_id == self.game_id:
            self.game_id, self.round_no = None, 0

    # Event handlers -----------------------------------------------------

    def on_game_start(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        target = event["target"]
        game_id = as_id(target.get("id"))
        state = target.get("state") if isinstance(target.get("state"), dict) else {}
        game_map = state.get("map") if isinstance(state.get("map"), dict) else {}
        self.game_id, self.round_no = game_id, 0
        self._add(event_id, "game_start", game_id, occurred, {
            "map": str(game_map.get("name") or "unknown")[:40],
            "number": state.get("sequenceNumber") if isinstance(state.get("sequenceNumber"), int) else None,
        })

    def on_round_start(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        number = event["target"].get("state", {}).get("sequenceNumber") if isinstance(event["target"].get("state"), dict) else None
        if not isinstance(number, int) or not 0 < number < 200:
            self.stats["invalid_events"] += 1
            return
        game_id = self._current_game(event)
        # A second start of the same round means the earlier attempt was abandoned.
        for key in [k for k, f in self.facts.items() if f.game_id == game_id and f.session == self.session and f.round_no == number]:
            del self.facts[key]
        self.game_id, self.round_no = game_id, number
        self._add(event_id, "round_start", game_id, occurred, {})

    def on_freeze_end(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        game_id = self._current_game(event)
        state = event.get("seriesState") if event.get("includesFullState") else None
        teams: list[dict[str, Any]] = []
        players: list[dict[str, Any]] = []
        if isinstance(state, dict):
            for game in state.get("games") or []:
                if isinstance(game, dict) and as_id(game.get("id")) == game_id:
                    for team in game.get("teams") or []:
                        team_id = as_id(team.get("id"))
                        side = team.get("side") if team.get("side") in ("attacker", "defender") else None
                        teams.append({"team_id": team_id, "side": side})
                        for player in team.get("players") or []:
                            items = [as_id(i.get("id")) for i in (player.get("inventory") or {}).get("items") or [] if isinstance(i, dict)]
                            items = [i for i in items if i]
                            character = player.get("character") if isinstance(player.get("character"), dict) else {}
                            players.append({
                                "player_id": as_id(player.get("id")),
                                "player_name": str(player.get("name") or "")[:40],
                                "team_id": team_id,
                                "side": side,
                                "agent": str(character.get("id") or "")[:32] or None,
                                "money": _int(player.get("money")),
                                "loadout": _int(player.get("loadoutValue")),
                                "main_weapon": main_weapon(items),
                                "has_operator": "operator" in items,
                                "armor": "heavy" if "heavyshield" in items else "light" if "lightshield" in items else "none",
                            })
        self._add(event_id, "freeze_end", game_id, occurred, {"teams": teams, "players": [p for p in players if p["player_id"]]})

    def on_round_won(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        delta = event["actor"].get("stateDelta") if isinstance(event["actor"].get("stateDelta"), dict) else {}
        round_delta = delta.get("round") if isinstance(delta.get("round"), dict) else {}
        self._add(event_id, "round_won", self._current_game(event), occurred, {
            "team_id": as_id(event["actor"].get("id")),
            "win_type": str(round_delta.get("winType") or "unknown")[:32],
        })

    def on_round_end(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        self._add(event_id, "round_end", self._current_game(event), occurred, {})

    def on_ability(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor_state = event["actor"].get("state") if isinstance(event["actor"].get("state"), dict) else {}
        game_state = actor_state.get("game") if isinstance(actor_state.get("game"), dict) else {}
        ability = as_id(event["target"].get("id"))
        self._add(event_id, "cast", self._current_game(event), occurred, {
            "player_id": as_id(event["actor"].get("id")),
            "team_id": as_id(actor_state.get("teamId")),
            "side": actor_state.get("side") if actor_state.get("side") in ("attacker", "defender") else None,
            "ability": ability,
            "category": ability_category(ability),
            "position": as_position(game_state.get("position")),
        })

    def on_kill(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor, target = event["actor"], event["target"]
        actor_state = actor.get("state") if isinstance(actor.get("state"), dict) else {}
        target_state = target.get("state") if isinstance(target.get("state"), dict) else {}
        delta = actor.get("stateDelta") if isinstance(actor.get("stateDelta"), dict) else {}
        round_delta = delta.get("round") if isinstance(delta.get("round"), dict) else {}
        weapon_delta = round_delta.get("weaponKills") if isinstance(round_delta.get("weaponKills"), dict) else {}
        weapons = [w for w in weapon_delta if isinstance(w, str)]
        self._add(event_id, "kill", self._current_game(event), occurred, {
            "killer_id": as_id(actor.get("id")),
            "killer_team": as_id(actor_state.get("teamId")),
            "victim_id": as_id(target.get("id")),
            "victim_team": as_id(target_state.get("teamId")),
            "weapon": weapons[0][:24] if len(weapons) == 1 else None,
            "first_kill": round_delta.get("firstKill") is True,
            "killer_pos": as_position((actor_state.get("game") or {}).get("position")),
            "victim_pos": as_position((target_state.get("game") or {}).get("position")),
        })

    def on_plant(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor_state = event["actor"].get("state") if isinstance(event["actor"].get("state"), dict) else {}
        self._add(event_id, "plant", self._current_game(event), occurred, {
            "player_id": as_id(event["actor"].get("id")),
            "team_id": as_id(actor_state.get("teamId")),
            "position": as_position((actor_state.get("game") or {}).get("position")),
        })

    # Movement and round detail for replays -------------------------------

    def _snapshot(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        game_id = self._current_game(event)
        if game_id is None:
            return
        key = (self.session, game_id, self.round_no)
        previous = self.last_snapshot.get(key)
        if previous is not None and 0 <= occurred - previous < SNAPSHOT_MIN_GAP_MS:
            return
        players: dict[str, tuple[float, float, bool, int | None]] = {}
        for game in event["seriesState"].get("games") or []:
            if not isinstance(game, dict) or as_id(game.get("id")) != game_id:
                continue
            for team in game.get("teams") or []:
                if not isinstance(team, dict):
                    continue
                for player in team.get("players") or []:
                    if not isinstance(player, dict):
                        continue
                    player_id, position = as_id(player.get("id")), as_position(player.get("position"))
                    if player_id and position:
                        health = _int(player.get("currentHealth"))
                        players[player_id] = (position[0], position[1], player.get("alive") is not False,
                                              health if health is not None and 0 <= health <= 1000 else None)
        if players:
            self.last_snapshot[key] = occurred
            self._add(SNAPSHOT_KEY.format(event_id), "snapshot", game_id, occurred, {"players": players})

    def on_damage(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor, target = event["actor"], event["target"]
        actor_state = actor.get("state") if isinstance(actor.get("state"), dict) else {}
        target_state = target.get("state") if isinstance(target.get("state"), dict) else {}
        delta = actor.get("stateDelta") if isinstance(actor.get("stateDelta"), dict) else {}
        game_delta = delta.get("game") if isinstance(delta.get("game"), dict) else {}
        sources = [s for s in game_delta.get("damageDealtSources") or [] if isinstance(s, dict)]
        parts = [p for p in game_delta.get("damageDealtTargets") or [] if isinstance(p, dict)]
        amount = sum(a for a in (_int(s.get("damageAmount")) for s in sources) if a is not None and 0 < a <= 1000)
        weapon = (sources[0].get("source") or {}).get("name") if len(sources) == 1 and isinstance(sources[0].get("source"), dict) else None
        part = (parts[0].get("target") or {}).get("name") if len(parts) == 1 and isinstance(parts[0].get("target"), dict) else None
        health = _int((target_state.get("game") or {}).get("currentHealth"))
        # A burst can report health below 0 for a hit the player survives or dies to; store it as 0.
        health = max(0, health) if health is not None and -1000 <= health <= 1000 else None
        self._add(event_id, "damage", self._current_game(event), occurred, {
            "attacker_id": as_id(actor.get("id")),
            "victim_id": as_id(target.get("id")),
            "kind": DAMAGE_KINDS[event["type"]],
            "amount": amount or None,
            "health": health,
            "part": part if part in HIT_PARTS else None,
            "weapon": weapon[:24] if isinstance(weapon, str) else None,
            "attacker_pos": as_position((actor_state.get("game") or {}).get("position")),
            "victim_pos": as_position((target_state.get("game") or {}).get("position")),
        })

    def on_revive(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        self._add(event_id, "revive", self._current_game(event), occurred, {"player_id": as_id(event["target"].get("id"))})

    def on_other_death(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor, target = event["actor"], event["target"]
        actor_state = actor.get("state") if isinstance(actor.get("state"), dict) else {}
        target_state = target.get("state") if isinstance(target.get("state"), dict) else {}
        self._add(event_id, "death", self._current_game(event), occurred, {
            "killer_id": as_id(actor.get("id")),
            "victim_id": as_id(target.get("id")),
            "kind": DEATH_KINDS[event["type"]],
            "killer_pos": as_position((actor_state.get("game") or {}).get("position")),
            "victim_pos": as_position((target_state.get("game") or {}).get("position")),
        })

    def on_spike(self, event: dict[str, Any], event_id: str, occurred: int) -> None:
        actor_state = event["actor"].get("state") if isinstance(event["actor"].get("state"), dict) else {}
        action = "defuse" if "defuse" in event["type"].lower() else "explode"
        self._add(event_id, "spike", self._current_game(event), occurred, {
            "action": action,
            "player_id": as_id(event["actor"].get("id")),
            "position": as_position((actor_state.get("game") or {}).get("position")),
        })

    # Finalization -------------------------------------------------------

    def _finish(self) -> SeriesResult:
        result = SeriesResult(self.series_id, stats=dict(self.stats))
        games = self._final_games()
        started = {(f.session, f.game_id): f for f in self.facts.values() if f.kind == "game_start"}
        kept_games = {key for key in started if key in games}
        result.stats["rolled_back_or_unfinished_games"] = len(set(started) ^ set(games))

        for key in sorted(kept_games, key=lambda k: (k[0], games[k]["game_number"] or 0)):
            info = dict(games[key])
            info["map"] = started[key].payload["map"] if info["map"] == "unknown" else info["map"]
            result.games.append(info)

        rounds: dict[tuple[int, str, int], dict[str, Any]] = {}
        for fact in self.facts.values():
            if (fact.session, fact.game_id) not in kept_games or fact.round_no == 0:
                continue
            key = (fact.session, fact.game_id, fact.round_no)
            entry = rounds.setdefault(key, {"facts": []})
            entry["facts"].append(fact)

        for (_session, game_id, round_no), entry in sorted(rounds.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2])):
            self._emit_round(result, game_id, round_no, entry["facts"])
        return result

    def _final_games(self) -> dict[tuple[int, str], dict[str, Any]]:
        games: dict[tuple[int, str], dict[str, Any]] = {}
        for session, state in self.final_states.items():
            valid = state.get("valid") is True
            for game in state.get("games") or []:
                if not isinstance(game, dict):
                    continue
                game_id = as_id(game.get("id"))
                teams = [t for t in game.get("teams") or [] if isinstance(t, dict)]
                if not game_id or len(teams) != 2:
                    continue
                winner = next((as_id(t.get("id")) for t in teams if t.get("won") is True), None)
                game_map = game.get("map") if isinstance(game.get("map"), dict) else {}
                bounds = game_map.get("bounds") if isinstance(game_map.get("bounds"), dict) else {}
                low, high = as_position(bounds.get("min")), as_position(bounds.get("max"))
                games[(session, game_id)] = {
                    "min_x": low[0] if low else None, "min_y": low[1] if low else None,
                    "max_x": high[0] if high else None, "max_y": high[1] if high else None,
                    "game_id": game_id,
                    "session": session,
                    "game_number": _int(game.get("sequenceNumber")),
                    "map": str(game_map.get("name") or "unknown")[:40],
                    "finished": game.get("finished") is True,
                    "valid": valid,
                    "team1_id": as_id(teams[0].get("id")),
                    "team1_name": str(teams[0].get("name") or "")[:60],
                    "team1_score": _int(teams[0].get("score")),
                    "team2_id": as_id(teams[1].get("id")),
                    "team2_name": str(teams[1].get("name") or "")[:60],
                    "team2_score": _int(teams[1].get("score")),
                    "winner_team_id": winner,
                }
        return games

    @staticmethod
    def _emit_round(result: SeriesResult, game_id: str, round_no: int, facts: list[Fact]) -> None:
        def last(kind: str) -> Fact | None:
            matches = [f for f in facts if f.kind == kind]
            return matches[-1] if matches else None

        start, freeze, won, end = last("round_start"), last("freeze_end"), last("round_won"), last("round_end")
        if freeze is None or won is None:
            result.stats["incomplete_rounds"] = result.stats.get("incomplete_rounds", 0) + 1
            return
        sides = {t["side"]: t["team_id"] for t in freeze.payload["teams"] if t["side"]}
        if set(sides) != {"attacker", "defender"}:
            result.stats["incomplete_rounds"] = result.stats.get("incomplete_rounds", 0) + 1
            return
        freeze_ms = freeze.occurred_ms
        result.rounds.append({
            "game_id": game_id,
            "round_no": round_no,
            "attacker_team_id": sides["attacker"],
            "defender_team_id": sides["defender"],
            "winner_team_id": won.payload["team_id"],
            "win_type": won.payload["win_type"],
            "start_ms": start.occurred_ms if start else None,
            "freeze_end_ms": freeze_ms,
            "end_ms": end.occurred_ms if end else won.occurred_ms,
        })
        agents = {}
        for player in freeze.payload["players"]:
            agents[player["player_id"]] = player["agent"]
            result.round_players.append({"game_id": game_id, "round_no": round_no, **player})

        for fact in facts:
            event_id, p = fact.event_id, fact.payload
            t_ms = fact.occurred_ms - freeze_ms
            if fact.kind == "cast" and p["player_id"]:
                x, y = p["position"] if p["position"] else (None, None)
                result.casts.append({
                    "event_id": event_id, "game_id": game_id, "round_no": round_no,
                    "player_id": p["player_id"], "team_id": p["team_id"], "side": p["side"],
                    "agent": agents.get(p["player_id"]), "ability": p["ability"], "category": p["category"],
                    "t_ms": t_ms, "occurred_ms": fact.occurred_ms, "grid_x": x, "grid_y": y,
                })
            elif fact.kind == "kill" and p["killer_id"] and p["victim_id"]:
                kx, ky = p["killer_pos"] if p["killer_pos"] else (None, None)
                vx, vy = p["victim_pos"] if p["victim_pos"] else (None, None)
                result.kills.append({
                    "event_id": event_id, "game_id": game_id, "round_no": round_no,
                    "killer_id": p["killer_id"], "killer_team": p["killer_team"],
                    "victim_id": p["victim_id"], "victim_team": p["victim_team"],
                    "weapon": p["weapon"], "first_kill": p["first_kill"], "t_ms": t_ms,
                    "killer_x": kx, "killer_y": ky, "victim_x": vx, "victim_y": vy,
                })
            elif fact.kind == "plant":
                x, y = p["position"] if p["position"] else (None, None)
                result.plants.append({
                    "event_id": event_id, "game_id": game_id, "round_no": round_no,
                    "player_id": p["player_id"], "team_id": p["team_id"], "t_ms": t_ms, "x": x, "y": y,
                })
        end_ms = end.occurred_ms if end else won.occurred_ms
        track = round_track(facts, [p["player_id"] for p in freeze.payload["players"]], freeze_ms, end_ms)
        if track is not None:
            result.tracks.append({"game_id": game_id, "round_no": round_no, "track": track})


def _lives(player: str, facts: list[Fact], snapshots: list[Fact]) -> tuple[list[tuple[int, str, str | None]], list[int]]:
    """When one player died and came back in a round, from event evidence.

    Returns deaths as (time, kind, killer) and revive times, both in feed milliseconds.
    The ``alive`` flag in series state is often missing, and a dead player's health
    there keeps its last value, so neither is used. Health in damage events can reach
    0 or below while the player lives on, so it is not used either. A death is a kill,
    self-kill or team-kill event. A dead player is back at their revive event; if that
    event is missing, once they take damage or are seen away from where they died.
    """
    recorded = sorted(
        (f.occurred_ms, "kill" if f.kind == "kill" else f.payload["kind"], f.payload["killer_id"])
        for f in facts if f.kind in ("kill", "death") and f.payload["victim_id"] == player
    )
    evidence: list[tuple[int, int, Any]] = [(t, 0, (kind, killer)) for t, kind, killer in recorded]
    evidence += [(f.occurred_ms, 1, None) for f in facts if f.kind == "damage" and f.payload["victim_id"] == player]
    evidence += [(f.occurred_ms, 3, None) for f in facts if f.kind == "revive" and f.payload["player_id"] == player]
    for snap in snapshots:
        found = snap.payload["players"].get(player)
        if found is not None:
            evidence.append((snap.occurred_ms, 2, (found[0], found[1])))
    # At the same moment a death comes first and a revive event before other signs of life.
    evidence.sort(key=lambda e: (e[0], {0: 0, 3: 1, 1: 2, 2: 3}[e[1]]))

    deaths: list[tuple[int, str, str | None]] = []
    revives: list[int] = []
    dead_since: int | None = None
    # Where the body lies: a dead player's position stays where the first snapshot after the death puts it.
    body: tuple[float, float] | None = None
    for t, what, value in evidence:
        if what == 2:
            if dead_since is None:
                continue
            if body is None:
                body = value
            elif t - dead_since >= REVIVE_MIN_MS and math.dist(value, body) > REVIVE_MOVE_CM:
                revives.append(t)
                dead_since = None
            continue
        if what == 0:
            if dead_since is None:
                deaths.append((t, value[0], value[1]))
                dead_since, body = t, None
            continue
        if what == 3:
            if dead_since is not None:
                revives.append(t)
                dead_since = None
            continue
        if dead_since is not None and t - dead_since >= REVIVE_MIN_MS:
            revives.append(t)
            dead_since = None
    return deaths, revives


def _dead_at(t: int, deaths: list[tuple[int, str, str | None]], revives: list[int]) -> bool:
    last_death = max((d[0] for d in deaths if d[0] <= t), default=None)
    if last_death is None:
        return False
    return not any(last_death < r <= t for r in revives)


def _xy(position: tuple[float, float] | None) -> list[int | None]:
    return [math.floor(position[0]), math.floor(position[1])] if position else [None, None]


def round_track(facts: list[Fact], player_ids: list[str], freeze_ms: int, end_ms: int) -> dict[str, Any] | None:
    """Movement, health, damage, deaths and spike events of one round in a compact, replayable form.

    Positions are whole centimetres and times are relative to the end of the buy phase.
    Each frame is [t_ms, then x, y, health per player in ``players`` order]; health is
    -1 while a player is dead and x, y are null when the player was not in that snapshot.
    Each damage entry is [t_ms, attacker, victim, amount, health after, part, kind,
    weapon, attacker x, attacker y, victim x, victim y], with players as indexes.
    Deaths are [t_ms, victim, killer or null, kind], kind being kill, team or self,
    and revives [t_ms, player].
    """
    snapshots = sorted((f for f in facts if f.kind == "snapshot" and f.occurred_ms <= end_ms), key=lambda f: f.occurred_ms)
    if not snapshots or not player_ids:
        return None
    index = {player_id: i for i, player_id in enumerate(player_ids)}
    ordered = sorted((f for f in facts if f.occurred_ms <= end_ms), key=lambda f: f.occurred_ms)
    lives = {player_id: _lives(player_id, ordered, snapshots) for player_id in player_ids}

    frames = []
    for snap in snapshots:
        frame: list[int | None] = [snap.occurred_ms - freeze_ms]
        for player_id in player_ids:
            found = snap.payload["players"].get(player_id)
            if found is None:
                frame += [None, None, None]
                continue
            x, y, _alive, health = found
            dead = _dead_at(snap.occurred_ms, *lives[player_id])
            frame += [math.floor(x), math.floor(y), -1 if dead else (health if health is not None else 100)]
        frames.append(frame)

    damage = []
    for f in ordered:
        p = f.payload
        if f.kind == "damage" and p["attacker_id"] in index and p["victim_id"] in index:
            damage.append([f.occurred_ms - freeze_ms, index[p["attacker_id"]], index[p["victim_id"]], p["amount"], p["health"],
                           p["part"], p["kind"], p["weapon"], *_xy(p["attacker_pos"]), *_xy(p["victim_pos"])])
    deaths: list[list[Any]] = []
    revives: list[list[int]] = []
    for player_id, (player_deaths, player_revives) in lives.items():
        for t, kind, killer in player_deaths:
            deaths.append([t - freeze_ms, index[player_id], index.get(killer) if killer else None, kind])
        revives += [[t - freeze_ms, index[player_id]] for t in player_revives]
    spike = []
    for f in ordered:
        if f.kind == "plant" or f.kind == "spike":
            position = f.payload.get("position")
            spike.append([f.occurred_ms - freeze_ms, "plant" if f.kind == "plant" else f.payload["action"],
                          math.floor(position[0]) if position else None, math.floor(position[1]) if position else None])
    return {"v": 2, "players": player_ids, "frames": frames, "damage": damage, "deaths": sorted(deaths, key=lambda d: (d[0], d[1])), "revives": sorted(revives), "spike": spike}


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


HANDLERS = {
    "series-started-game": SeriesReplay.on_game_start,
    "game-started-round": SeriesReplay.on_round_start,
    "round-ended-freezetime": SeriesReplay.on_freeze_end,
    "team-won-round": SeriesReplay.on_round_won,
    "game-ended-round": SeriesReplay.on_round_end,
    "player-used-ability": SeriesReplay.on_ability,
    "player-killed-player": SeriesReplay.on_kill,
    "player-completed-plantBomb": SeriesReplay.on_plant,
}

# Events kept only for round replays, not for analysis.
TRACK_HANDLERS = {
    "player-damaged-player": SeriesReplay.on_damage,
    "player-teamdamaged-player": SeriesReplay.on_damage,
    "player-selfdamaged-player": SeriesReplay.on_damage,
    "player-selfkilled-player": SeriesReplay.on_other_death,
    "player-teamkilled-player": SeriesReplay.on_other_death,
    "player-revived-player": SeriesReplay.on_revive,
    "player-selfrevived-player": SeriesReplay.on_revive,
    "player-completed-defuseBomb": SeriesReplay.on_spike,
    "player-completed-explodeBomb": SeriesReplay.on_spike,
}
