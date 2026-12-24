"""Positioning: sampled positions of a team's players through the round."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tactovyr.analysis.positions import END_MS, START_MS, STEP_MS, sample_track
from tactovyr.api import create_app


@pytest.fixture(scope="module")
def client(test_db, tmp_path_factory):
    settings, _ = test_db
    with TestClient(create_app(settings, static_dir=tmp_path_factory.mktemp("static")), base_url="http://localhost") as c:
        yield c


def test_sampling_interpolates_and_stops_at_death() -> None:
    track = {"players": ["a", "b"], "frames": [
        [0, 0, 0, 100, 1000, 0, 100],
        [2000, 200, 0, 100, 1000, 0, 40],
        [4000, 400, 0, 100, 1000, 0, -1],
    ]}
    sampled = sample_track(track, ["a", "b", "missing"], None, [-1000, 0, 1000, 2000, 3000, 4000, 5000])
    assert set(sampled) == {"a", "b"}
    assert sampled["a"] == [None, None, 0, 0, 100, 0, 200, 0, 300, 0, 400, 0, None, None]
    # b's last snapshot is at 2000 and b is dead from 4000: no position after 2000.
    assert sampled["b"] == [None, None, 1000, 0, 1000, 0, 1000, 0, None, None, None, None, None, None]


def test_sampling_skips_tracking_glitches() -> None:
    frames = [[0, 1000, 1000, 100], [500, 9000, 1000, 100], [1000, 1100, 1000, 100], [1500, 99999, 1000, 100]]
    bounds = {"min_x": 0, "min_y": 0, "max_x": 10000, "max_y": 10000}
    sampled = sample_track({"players": ["a"], "frames": frames}, ["a"], bounds, [500, 1000])
    assert sampled["a"] == [1050, 1000, 1100, 1000]


def test_positions_payload(client) -> None:
    body = client.get("/api/positions?team_id=9001&map=solace").json()
    assert body["steps"] == (END_MS - START_MS) // STEP_MS + 1 and body["start_ms"] == START_MS
    assert 5 <= len(body["players"]) <= 7
    assert body["rounds"] and body["samples"]
    assert {r["side"] for r in body["rounds"]} == {"attacker", "defender"}
    players_per_round: dict[int, int] = {}
    for round_index, player, agent, coords in body["samples"]:
        assert 0 <= player < len(body["players"]) and agent
        assert len(coords) == 2 * body["steps"]
        players_per_round[round_index] = players_per_round.get(round_index, 0) + 1
    assert set(players_per_round.values()) == {5}
    assert all("track" not in r for r in body["rounds"])


def test_positions_follow_period_filter(client) -> None:
    everything = client.get("/api/positions?team_id=9001&map=solace").json()
    discovery = client.get("/api/positions?team_id=9001&map=solace&splits=discovery").json()
    assert 0 < len(discovery["rounds"]) < len(everything["rounds"])
    assert {r["split"] for r in discovery["rounds"]} == {"discovery"}


@pytest.mark.parametrize(("url", "status"), [
    ("/api/positions?team_id=9001", 422),
    ("/api/positions?team_id=9001&map=../x", 422),
    ("/api/positions?team_id=424242&map=solace", 404),
    ("/api/positions?team_id=9001&map=nowhere", 404),
])
def test_positions_reject_bad_input(client, url: str, status: int) -> None:
    assert client.get(url).status_code == status
