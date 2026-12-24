from __future__ import annotations

from typing import Any

import pytest

from tactovyr.replay import SeriesReplay

SID = "500"
GAME = "game-1"


class Feed:
    def __init__(self) -> None:
        self.envelopes: list[dict[str, Any]] = []
        self.ms = 0
        self.n = 0

    def add(self, event_type: str, actor: dict[str, Any], target: dict[str, Any], **extra: Any) -> str:
        self.n += 1
        self.ms += 1000
        actor_type, action, target_type = event_type.split("-")
        event_id = extra.pop("id", f"e{self.n}")
        event = {"id": event_id, "type": event_type, "action": action,
                 "actor": {"type": actor_type, **actor}, "target": {"type": target_type, **target},
                 "includesFullState": False, "seriesStateDelta": {"id": SID, "games": [{"id": extra.pop("game", GAME)}]}}
        event.update(extra)
        seconds = self.ms // 1000
        self.envelopes.append({"id": f"env{self.n}", "occurredAt": f"2030-01-01T00:{seconds // 60:02d}:{seconds % 60:02d}.000Z",
                               "seriesId": SID, "sequenceNumber": self.n, "events": [event]})
        return event_id

    def start(self) -> None:
        self.add("grid-started-feed", {"id": "g"}, {"id": SID})

    def game(self, game_id: str = GAME) -> str:
        return self.add("series-started-game", {"id": SID}, {"id": game_id, "state": {"sequenceNumber": 1, "map": {"name": "testmap"}}},
                        game=game_id)

    def round(self, number: int, winner: str = "A", kills: int = 1) -> list[str]:
        ids = [self.add("game-started-round", {"id": GAME}, {"id": f"round-{number}", "state": {"sequenceNumber": number}})]
        teams = [{"id": "A", "side": "attacker", "players": [self._player("a1", "operator")]},
                 {"id": "B", "side": "defender", "players": [self._player("b1", "vandal")]}]
        ids.append(self.add("round-ended-freezetime", {"id": f"round-{number}"}, {"id": "freeze"}, includesFullState=True,
                            seriesState={"id": SID, "games": [{"id": GAME, "teams": teams}]}))
        for _ in range(kills):
            ids.append(self.kill("a1", "b1"))
        ids.append(self.add("team-won-round", {"id": winner, "stateDelta": {"round": {"winType": "opponentEliminated"}}},
                            {"id": f"round-{number}"}))
        ids.append(self.add("game-ended-round", {"id": GAME}, {"id": f"round-{number}"}))
        return ids

    def kill(self, killer: str, victim: str) -> str:
        return self.add("player-killed-player",
                        {"id": killer, "state": {"teamId": "A", "game": {"position": {"x": 1.0, "y": 2.0}}},
                         "stateDelta": {"round": {"weaponKills": {"operator": 1}, "firstKill": True}}},
                        {"id": victim, "state": {"teamId": "B", "game": {"position": {"x": 3.0, "y": 4.0}}}})

    def finish(self, games: list[tuple[str, int, int]], valid: bool = True) -> None:
        state = {"id": SID, "valid": valid, "games": [
            {"id": g, "sequenceNumber": i + 1, "finished": True, "map": {"name": "testmap"},
             "teams": [{"id": "A", "name": "Alpha", "score": a, "won": a > b}, {"id": "B", "name": "Beta", "score": b, "won": b > a}]}
            for i, (g, a, b) in enumerate(games)]}
        self.add("tournament-ended-series", {"id": "t"}, {"id": SID}, includesFullState=True, seriesState=state)
        self.add("grid-ended-feed", {"id": "g"}, {"id": SID})

    @staticmethod
    def _player(pid: str, weapon: str) -> dict[str, Any]:
        return {"id": pid, "name": pid.upper(), "character": {"id": "sova"}, "money": 0, "loadoutValue": 4500,
                "inventory": {"items": [{"id": weapon}, {"id": "heavyshield"}]}}


def replay(feed: Feed):
    return SeriesReplay(SID).feed(feed.envelopes)


def test_basic_round_records() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    f.finish([(GAME, 1, 0)])
    r = replay(f)
    assert [g["game_id"] for g in r.games] == [GAME]
    assert r.rounds[0]["attacker_team_id"] == "A" and r.rounds[0]["winner_team_id"] == "A"
    assert r.kills[0]["weapon"] == "operator" and r.kills[0]["first_kill"] is True
    assert {p["player_id"]: p["has_operator"] for p in r.round_players} == {"a1": True, "b1": False}
    assert r.kills[0]["t_ms"] == 1000


def test_revert_removes_exactly_the_reverted_event() -> None:
    f = Feed()
    f.start()
    f.game()
    ids = f.round(1, kills=2)
    f.add("player-!killed-player", {"id": "a1"}, {"id": "b1"}, revertedEventId=ids[2])
    f.finish([(GAME, 1, 0)])
    r = replay(f)
    assert [k["event_id"] for k in r.kills] == [ids[3]]
    assert r.stats["reverted_events"] == 1


def test_revert_of_untracked_event_is_not_an_error() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    f.add("player-!damaged-player", {"id": "a1"}, {"id": "b1"}, revertedEventId="never-seen")
    f.finish([(GAME, 1, 0)])
    assert replay(f).stats["unmatched_reverts"] == 0


def test_restarted_round_discards_first_attempt() -> None:
    f = Feed()
    f.start()
    f.game()
    f.add("game-started-round", {"id": GAME}, {"id": "round-1", "state": {"sequenceNumber": 1}})
    abandoned = f.kill("a1", "b1")
    f.round(1, winner="B", kills=0)
    f.finish([(GAME, 0, 1)])
    r = replay(f)
    assert abandoned not in {k["event_id"] for k in r.kills}
    assert len(r.rounds) == 1 and r.rounds[0]["winner_team_id"] == "B"


def test_rolled_back_game_is_dropped() -> None:
    f = Feed()
    f.start()
    started = f.game("abandoned")
    f.add("series-!started-game", {"id": SID}, {"id": "abandoned"}, revertedEventId=started, game="abandoned")
    f.game(GAME)
    f.round(1)
    f.finish([(GAME, 1, 0)])
    r = replay(f)
    assert [g["game_id"] for g in r.games] == [GAME]
    assert all(row["game_id"] == GAME for row in r.rounds)


def test_duplicate_and_malformed_events_are_counted_not_used() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    f.envelopes.append(dict(f.envelopes[-1]))
    f.envelopes.append({"id": "x", "occurredAt": "2030-01-01T00:59:00.000Z", "seriesId": SID, "sequenceNumber": 99,
                        "events": [{"id": "bad", "type": "player-killed-team", "action": "killed",
                                    "actor": {"type": "player"}, "target": {"type": "player"}}]})
    f.envelopes.append({"id": "y", "occurredAt": "not a time", "seriesId": SID, "sequenceNumber": 100, "events": []})
    f.finish([(GAME, 1, 0)])
    r = replay(f)
    assert r.stats["duplicate_events"] == 1
    assert r.stats["invalid_events"] == 2
    assert len(r.kills) == 1


def test_wrong_series_is_rejected() -> None:
    f = Feed()
    f.start()
    f.envelopes[0]["seriesId"] = "other"
    with pytest.raises(ValueError):
        replay(f)


def test_second_feed_session_is_separate() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    f.finish([(GAME, 1, 0)])
    f.start()  # second session with an empty, invalid final state
    f.add("tournament-ended-series", {"id": "t"}, {"id": SID}, includesFullState=True,
          seriesState={"id": SID, "valid": False, "games": []})
    r = replay(f)
    assert len(r.games) == 1 and r.games[0]["session"] == 1 and r.games[0]["valid"] is True


def test_partial_state_does_not_delete_players() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    # A partial state that omits the game must not remove anything already recorded.
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState={"id": SID})
    f.finish([(GAME, 1, 0)])
    assert len(replay(f).round_players) == 2


def test_round_without_freeze_state_is_skipped() -> None:
    f = Feed()
    f.start()
    f.game()
    f.add("game-started-round", {"id": GAME}, {"id": "round-1", "state": {"sequenceNumber": 1}})
    f.add("team-won-round", {"id": "A", "stateDelta": {"round": {"winType": "x"}}}, {"id": "round-1"})
    f.finish([(GAME, 1, 0)])
    r = replay(f)
    assert r.rounds == [] and r.stats["incomplete_rounds"] == 1


def _positions(a1: tuple[float, float], b1_alive: bool = True) -> dict[str, Any]:
    """Series state as real feeds send it on most events: every player's position."""
    return {"id": SID, "games": [{"id": GAME, "teams": [
        {"id": "A", "players": [{"id": "a1", "position": {"x": a1[0], "y": a1[1]}, "alive": True, "currentHealth": 100}]},
        {"id": "B", "players": [{"id": "b1", "position": {"x": 900.0, "y": 900.0}, "alive": b1_alive,
                                 "currentHealth": 70 if b1_alive else 0}]}]}]}


def test_movement_snapshots_keep_every_event_fact() -> None:
    """Positions ride on the same events as kills and round results; neither may replace the other."""
    f = Feed()
    f.start()
    f.game()
    f.add("game-started-round", {"id": GAME}, {"id": "round-1", "state": {"sequenceNumber": 1}})
    teams = [{"id": "A", "side": "attacker", "players": [Feed._player("a1", "vandal")]},
             {"id": "B", "side": "defender", "players": [Feed._player("b1", "vandal")]}]
    f.add("round-ended-freezetime", {"id": "round-1"}, {"id": "freeze"}, includesFullState=True,
          seriesState={"id": SID, "games": [{"id": GAME, "teams": teams}]})
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_positions((100.7, 200.2)))
    f.add("player-damaged-player", {"id": "a1"}, {"id": "b1"}, seriesState=_positions((150.0, 250.0)))
    kill = f.kill("a1", "b1")
    f.envelopes[-1]["events"][0]["seriesState"] = _positions((160.0, 260.0), b1_alive=False)
    f.add("team-won-round", {"id": "A", "stateDelta": {"round": {"winType": "opponentEliminated"}}}, {"id": "round-1"},
          seriesState=_positions((170.0, 270.0), b1_alive=False))
    f.add("game-ended-round", {"id": GAME}, {"id": "round-1"})
    f.finish([(GAME, 1, 0)])
    result = replay(f)

    assert len(result.rounds) == 1 and result.rounds[0]["winner_team_id"] == "A"
    assert [k["event_id"] for k in result.kills] == [kill]
    track = result.tracks[0]["track"]
    assert track["players"] == ["a1", "b1"]
    assert [frame[1:4] for frame in track["frames"]] == [[100, 200, 100], [150, 250, 100], [160, 260, 100], [170, 270, 100]]
    assert [frame[6] for frame in track["frames"]] == [70, 70, -1, -1]
    assert [d[:3] for d in track["damage"]] == [[track["frames"][1][0], 0, 1]]
    assert track["deaths"] == [[track["frames"][2][0], 1, 0, "kill"]]
    assert track["revives"] == []


def test_snapshots_are_thinned_and_reverts_drop_them_silently() -> None:
    f = Feed()
    f.start()
    f.game()
    f.round(1)
    # Rewind the clock so the next events share one timestamp, as bursts of real events do.
    f.ms -= 1000
    for x in (10.0, 20.0, 30.0):
        f.ms -= 1000
        f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_positions((x, x)))
    f.ms -= 1000
    damage = f.add("player-damaged-player", {"id": "a1"}, {"id": "b1"}, seriesState=_positions((40.0, 40.0)))
    f.add("player-!damaged-player", {"id": "a1"}, {"id": "b1"}, revertedEventId=damage)
    f.finish([(GAME, 1, 0)])
    result = replay(f)

    frames = result.tracks[0]["track"]["frames"]
    assert [frame[1] for frame in frames] == [10]
    assert result.tracks[0]["track"]["damage"] == []
    assert result.stats["reverted_events"] == 0
    assert result.stats["unmatched_reverts"] == 0


def _hit(feed: Feed, attacker: str, victim: str, health: int, amount: int, *, kind: str = "damaged", part: str = "head",
         weapon: str = "vandal", state: dict[str, Any] | None = None) -> str:
    """A damage event laid out as GRID sends it: amount, weapon and body part on the attacker, health after on the victim."""
    dealt = {"damageDealtSources": [{"source": {"name": weapon}, "damageAmount": amount}],
             "damageDealtTargets": [{"target": {"name": part}, "damageAmount": amount}]}
    return feed.add(f"player-{kind}-player",
                    {"id": attacker, "state": {"game": {"position": {"x": 10.0, "y": 20.0}}}, "stateDelta": {"game": dealt}},
                    {"id": victim, "state": {"game": {"position": {"x": 30.5, "y": 40.5}, "currentHealth": health}}},
                    **({"seriesState": state} if state else {}))


def _state(b1: tuple[float, float], b1_health: int = 100) -> dict[str, Any]:
    """Series state without the alive flag, as most real events carry it."""
    return {"id": SID, "games": [{"id": GAME, "teams": [
        {"id": "A", "players": [{"id": "a1", "position": {"x": 0.0, "y": 0.0}, "currentHealth": 100}]},
        {"id": "B", "players": [{"id": "b1", "position": {"x": b1[0], "y": b1[1]}, "currentHealth": b1_health}]}]}]}


def _round_open(feed: Feed) -> None:
    feed.start()
    feed.game()
    feed.add("game-started-round", {"id": GAME}, {"id": "round-1", "state": {"sequenceNumber": 1}})
    teams = [{"id": "A", "side": "attacker", "players": [Feed._player("a1", "vandal")]},
             {"id": "B", "side": "defender", "players": [Feed._player("b1", "vandal")]}]
    feed.add("round-ended-freezetime", {"id": "round-1"}, {"id": "freeze"}, includesFullState=True,
             seriesState={"id": SID, "games": [{"id": GAME, "teams": teams}]})


def _round_close(feed: Feed) -> dict[str, Any]:
    feed.add("team-won-round", {"id": "A", "stateDelta": {"round": {"winType": "opponentEliminated"}}}, {"id": "round-1"})
    feed.add("game-ended-round", {"id": GAME}, {"id": "round-1"})
    feed.finish([(GAME, 1, 0)])
    result = replay(feed)
    assert len(result.tracks) == 1
    return result.tracks[0]["track"]


def test_hits_keep_amount_health_part_weapon_and_positions() -> None:
    f = Feed()
    _round_open(f)
    _hit(f, "a1", "b1", 74, 26, part="body", weapon="classic", state=_state((30.0, 40.0), 74))
    _hit(f, "b1", "b1", 66, 8, kind="selfdamaged", part="leg", weapon="paint-shells")
    _hit(f, "a1", "b1", 0, 160, kind="damaged", part="unknownpart")
    track = _round_close(f)
    assert track["v"] == 2
    first, own, last = track["damage"]
    assert first[1:] == [0, 1, 26, 74, "body", "enemy", "classic", 10, 20, 30, 40]
    assert own[1:8] == [1, 1, 8, 66, "leg", "self", "paint-shells"]
    assert last[3:6] == [160, 0, None]


def test_death_follows_the_kill_even_without_the_alive_flag() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.kill("a1", "b1")
    # Real feeds often keep the dead player's last health and leave out the alive flag.
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 30))
    track = _round_close(f)
    assert [frame[6] for frame in track["frames"]] == [100, -1]


def test_self_and_team_kills_are_deaths_but_not_kills() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.add("player-selfkilled-player", {"id": "b1"}, {"id": "b1", "state": {"game": {"position": {"x": 5.0, "y": 6.0}}}})
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    track = _round_close(f)
    result = replay(f)
    assert result.kills == []
    assert [d[1:] for d in track["deaths"]] == [[1, 1, "self"]]
    assert track["frames"][-1][6] == -1


def test_a_dead_player_who_takes_damage_later_was_revived() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.kill("a1", "b1")
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 0))
    revived = _hit(f, "a1", "b1", 60, 40, state=_state((50.0, 50.0), 60))
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((70.0, 70.0), 60))
    track = _round_close(f)
    assert len(track["revives"]) == 1 and track["revives"][0][1] == 1
    assert [frame[6] for frame in track["frames"]] == [100, -1, 60, 60]
    assert revived


def test_a_dead_player_seen_moving_away_was_revived_and_can_die_again() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.kill("a1", "b1")
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 0))
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((900.0, 900.0), 100))
    f.kill("a1", "b1")
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((900.0, 900.0), 0))
    track = _round_close(f)
    assert [d[3] for d in track["deaths"]] == ["kill", "kill"]
    assert len(track["revives"]) == 1
    assert [frame[6] for frame in track["frames"]] == [100, -1, 100, -1]


def test_a_hit_reporting_zero_health_is_not_a_death() -> None:
    """Shotgun bursts and shields can take the reported health to 0 or below while the player lives on."""
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    _hit(f, "a1", "b1", 0, 100)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 20))
    track = _round_close(f)
    assert track["deaths"] == []
    assert [frame[6] for frame in track["frames"]] == [100, 20]


def test_a_hit_that_lands_just_after_the_kill_is_not_a_revive() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.kill("a1", "b1")
    f.ms -= 1000
    _hit(f, "a1", "b1", 0, 30)
    track = _round_close(f)
    assert track["revives"] == []
    assert [d[3] for d in track["deaths"]] == ["kill"]


def test_a_revive_event_gives_the_exact_time() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    killed = f.ms + 1000
    f.kill("a1", "b1")
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 0))
    back = f.ms + 1000
    f.add("player-selfrevived-player", {"id": "b1"}, {"id": "b1", "state": {"game": {"currentHealth": 100}}})
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0), 100))
    track = _round_close(f)
    freeze = killed - track["deaths"][0][0]
    assert [[t + freeze, i] for t, i in track["revives"]] == [[back, 1]]
    assert [frame[6] for frame in track["frames"]] == [100, -1, 100]


def test_a_revive_event_for_a_living_player_changes_nothing() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    f.add("player-revived-player", {"id": "a1"}, {"id": "b1"})
    track = _round_close(f)
    assert track["revives"] == [] and track["deaths"] == []


def test_health_reported_below_zero_is_kept_as_zero() -> None:
    f = Feed()
    _round_open(f)
    f.add("game-set-gameClock", {"id": GAME}, {"id": "clock"}, seriesState=_state((50.0, 50.0)))
    _hit(f, "a1", "b1", -11, 30)
    track = _round_close(f)
    assert track["damage"][0][4] == 0
