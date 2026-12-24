"""Opening Duels and Economy & Buys on the generated test feed."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tactovyr.analysis.common import Filters
from tactovyr.analysis.economy import BUYS, BuyModel, situation_rows
from tactovyr.api import create_app


@pytest.fixture(scope="module")
def client(test_db, tmp_path_factory):
    settings, _ = test_db
    with TestClient(create_app(settings, static_dir=tmp_path_factory.mktemp("static")), base_url="http://localhost") as c:
        yield c


def test_openings_add_up(client) -> None:
    body = client.get("/api/openings?team_id=9001").json()
    team = body["team"]
    assert team["rounds"] == team["openings_won"] + team["openings_lost"] > 0
    assert 0 <= team["opening_rate"] <= 1
    # Every opening duel the team took is credited to exactly one of its players.
    assert sum(p["duels"] for p in body["players"]) == team["rounds"]
    assert sum(p["won"] for p in body["players"]) == team["openings_won"]
    assert sum(b["duels"] for b in body["timing"]) == team["rounds"]
    assert body["takeaway"] and body["team_name"] in body["takeaway"][0]
    assert body["geometry"] is None


def test_openings_follow_map_and_side(client) -> None:
    everything = client.get("/api/openings?team_id=9001").json()
    one = client.get("/api/openings?team_id=9001&map=solace&side=attacker").json()
    assert 0 < one["team"]["rounds"] < everything["team"]["rounds"]
    assert {p["map"] for p in one["points"]} == {"solace"} and {p["side"] for p in one["points"]} == {"attacker"}
    assert one["geometry"]["bounds"]


def test_league_opening_rate_is_even_without_filters(client) -> None:
    # Every first kill is won by one team and lost by the other.
    body = client.get("/api/openings?team_id=9001").json()
    assert body["league"]["opening_rate"] == pytest.approx(0.5, abs=0.001)


def test_situations_follow_the_previous_round(con) -> None:
    found = situation_rows(con, Filters(team_id="9001"))
    assert found
    assert all(r["round_no"] not in (1, 13) and r["round_no"] <= 24 for r in found)
    after_pistol = [r for r in found if r["situation"].startswith("after_pistol")]
    assert after_pistol and all(r["round_no"] in (2, 14) for r in after_pistol)
    assert not [r for r in found if r["situation"] == "after_losses" and r["round_no"] in (2, 14)]


def test_buy_model_leans_on_every_team_when_thin() -> None:
    league = [{"situation": "after_win", "side": "attacker", "buy": "full"}] * 50
    own = [{"situation": "after_win", "side": "attacker", "buy": "eco"}]
    p = BuyModel(own, league, prior_weight=5).predict("after_win", "attacker")
    assert sum(p.values()) == pytest.approx(1)
    assert max(BUYS, key=lambda b: p[b]) == "full"
    unseen = BuyModel([], league, prior_weight=5).predict("after_losses", "defender")
    assert all(v > 0 for v in unseen.values())


def test_economy_payload(client) -> None:
    body = client.get("/api/economy?team_id=9001").json()
    assert [s["situation"] for s in body["situations"]] == [
        "after_pistol_win", "after_pistol_loss", "after_win", "after_loss", "after_losses"]
    for s in body["situations"]:
        if s["team"]["rounds"]:
            assert sum(s["team"][b] for b in BUYS) == pytest.approx(1, abs=0.001)
    p = body["prediction"]
    assert p["verdict"] in {"better", "same", "worse", "untested", "too_few"}
    assert all("own_enough" in e for e in p["expect"])
    assert p["test_rounds"] == p["model"]["rounds"]
    assert len(p["expect"]) == 10
    assert [b["buy"] for b in body["weapons"]["by_buy"]] == list(BUYS)


@pytest.mark.parametrize(("url", "status"), [
    ("/api/openings", 422),
    ("/api/openings?team_id=424242", 404),
    ("/api/openings?team_id=9001&map=nowhere", 404),
    ("/api/openings?team_id=9001&side=middle", 422),
    ("/api/economy?team_id=9001&map=../x", 422),
    ("/api/economy?team_id=424242", 404),
])
def test_bad_input(client, url: str, status: int) -> None:
    assert client.get(url).status_code == status
