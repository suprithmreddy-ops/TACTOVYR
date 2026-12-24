"""Round replays: storage, the walkable map area, and the round endpoints."""

from __future__ import annotations

import pytest
import zstandard
from fastapi.testclient import TestClient

from tactovyr import criteria, jsonio
from tactovyr.analysis.common import Filters
from tactovyr.analysis.patterns import occurrence_table
from tactovyr.api import create_app


@pytest.fixture(scope="module")
def client(test_db, tmp_path_factory):
    settings, _ = test_db
    with TestClient(create_app(settings, static_dir=tmp_path_factory.mktemp("static")), base_url="http://localhost") as c:
        yield c


def test_every_ingested_round_has_a_track(con) -> None:
    rounds = con.execute("SELECT COUNT(*) FROM rounds").fetchone()[0]
    tracks = con.execute("SELECT COUNT(*) FROM round_tracks").fetchone()[0]
    assert rounds > 0 and tracks == rounds


def test_track_frames_are_consistent_with_kills(con) -> None:
    """A victim is alive in every frame before the kill and dead in every frame after it."""
    game_id, round_no, blob = con.execute(
        "SELECT game_id, round_no, track FROM round_tracks ORDER BY game_id, round_no LIMIT 1 OFFSET 40").fetchone()
    track = jsonio.loads(zstandard.ZstdDecompressor().decompress(blob))
    players = track["players"]
    assert len(players) == 10
    assert all(len(frame) == 1 + 3 * len(players) for frame in track["frames"])
    times = [frame[0] for frame in track["frames"]]
    assert times == sorted(times)
    for victim, t_kill in con.execute("SELECT victim_id, t_ms FROM kills WHERE game_id = ? AND round_no = ?",
                                      [game_id, round_no]).fetchall():
        slot = 3 + players.index(victim) * 3
        assert all(f[slot] >= 0 for f in track["frames"] if f[0] < t_kill - 500)
        assert all(f[slot] == -1 for f in track["frames"] if f[0] > t_kill + 500)


def test_walkable_area_comes_from_movement(con) -> None:
    occupied = con.execute("SELECT COUNT(*) FROM occupancy").fetchone()[0]
    cells = dict(con.execute("SELECT map, COUNT(*) FROM map_footprint GROUP BY map").fetchall())
    assert occupied > 0
    assert set(cells) == {"meridian", "solace", "tundra"}
    assert all(n > 500 for n in cells.values())


def test_schema_upgrade_keeps_existing_data(tmp_path) -> None:
    import duckdb

    from tactovyr.config import Settings
    from tactovyr.db import connect_writer

    path = tmp_path / "old.duckdb"
    old = duckdb.connect(str(path))
    old.execute("CREATE TABLE schema_info (version INTEGER NOT NULL); INSERT INTO schema_info VALUES (1);")
    old.execute("CREATE TABLE teams (team_id VARCHAR PRIMARY KEY, name VARCHAR); INSERT INTO teams VALUES ('1', 'Kept');")
    old.close()
    con = connect_writer(Settings(data_dir=tmp_path, db_path=path, duckdb_memory_limit="256MB", duckdb_threads=1))
    try:
        assert con.execute("SELECT version FROM schema_info").fetchone()[0] == 2
        assert con.execute("SELECT name FROM teams").fetchone()[0] == "Kept"
        assert con.execute("SELECT COUNT(*) FROM round_tracks").fetchone()[0] == 0
    finally:
        con.close()


def test_round_list_is_ordered_and_scored(client) -> None:
    body = client.get("/api/rounds?team_id=9001&map=meridian").json()
    rounds = body["rounds"]
    assert body["habit"] is None and rounds and not any(r["habit"] for r in rounds)
    first_game = [r for r in rounds if r["game_id"] == rounds[0]["game_id"]]
    assert [r["round_no"] for r in first_game] == sorted(r["round_no"] for r in first_game)
    assert (first_game[0]["score_team"], first_game[0]["score_opponent"]) == (0, 0)
    for before, after in zip(first_game, first_game[1:]):
        assert after["score_team"] + after["score_opponent"] == before["score_team"] + before["score_opponent"] + 1
        assert after["score_team"] - before["score_team"] == int(before["won"])


def test_habit_rounds_match_the_pattern_analysis(client, con) -> None:
    """The replay list marks exactly the rounds the pattern analysis counted."""
    finding = next(f for f in client.get("/api/validation").json()["findings"] if f["heldout"]["status"] == "supported")
    for split in criteria.SPLIT_ORDER:
        table = occurrence_table(con, Filters(team_id=finding["team_id"], map=finding["map"], splits=(split,)))
        expected = next((row["rounds_with"] for row in table
                         if row["team_id"] == finding["team_id"] and row["side"] == finding["side"]
                         and row["ability"] == finding["ability"] and [row["cx"], row["cy"]] == finding["cell"]), 0)
        body = client.get("/api/rounds", params={
            "team_id": finding["team_id"], "map": finding["map"], "splits": split, "side": finding["side"],
            "ability": finding["ability"], "cx": finding["cell"][0], "cy": finding["cell"][1]}).json()
        assert sum(r["habit"] for r in body["rounds"]) == expected, split
        assert all(r["side"] == finding["side"] for r in body["rounds"] if r["habit"])


def test_round_replay_payload(client) -> None:
    row = client.get("/api/rounds?team_id=9002&map=solace").json()["rounds"][7]
    body = client.get(f"/api/round?game_id={row['game_id']}&round_no={row['round_no']}").json()
    assert body["map"] == "solace" and len(body["players"]) == 10
    assert {p["side"] for p in body["players"]} == {"attacker", "defender"}
    assert body["track"]["players"] and body["track"]["frames"]
    assert body["geometry"]["footprint"] and body["geometry"]["footprint_cell_cm"] == 200
    assert body["score_attacker"] + body["score_defender"] == row["round_no"] - 1
    assert all(k["victim_id"] in {p["player_id"] for p in body["players"]} for k in body["kills"])


@pytest.mark.parametrize(("url", "status"), [
    ("/api/round?game_id=nope&round_no=3", 404),
    ("/api/round?game_id=g1;DROP%20TABLE%20rounds&round_no=3", 422),
    ("/api/round?game_id=g1&round_no=0", 422),
    ("/api/round?game_id=g1&round_no=999", 422),
    ("/api/round?game_id=" + "a" * 65 + "&round_no=1", 422),
    ("/api/rounds?team_id=9001&map=meridian&side=attacker", 400),
    ("/api/rounds?team_id=9001&map=meridian&side=both&ability=turret&cx=1&cy=1", 422),
    ("/api/rounds?team_id=9001", 422),
    ("/api/rounds?team_id=424242&map=meridian", 404),
])
def test_round_endpoints_reject_bad_input(client, url: str, status: int) -> None:
    response = client.get(url)
    assert response.status_code == status
    assert set(response.json()) <= {"error", "fields"}


def test_database_from_before_replays_asks_for_a_new_ingestion(test_db, tmp_path) -> None:
    """Other pages keep working; replay endpoints say what to do instead of failing."""
    import shutil

    import duckdb

    from tactovyr.config import Settings

    settings, _ = test_db
    old = tmp_path / "old.duckdb"
    shutil.copy(settings.db_path, old)
    con = duckdb.connect(str(old))
    con.execute("DROP TABLE round_tracks; DROP TABLE occupancy; UPDATE schema_info SET version = 1;")
    con.close()
    old_settings = Settings(data_dir=tmp_path, db_path=old, duckdb_memory_limit="256MB", duckdb_threads=1)
    with TestClient(create_app(old_settings, static_dir=tmp_path), base_url="http://localhost") as c:
        assert c.get("/api/tactical?team_id=9001&map=solace").status_code == 200
        for url in ("/api/rounds?team_id=9001&map=solace", "/api/round?game_id=g1&round_no=2"):
            response = c.get(url)
            assert response.status_code == 409
            assert "ingest" in response.json()["error"]


def test_benched_players_are_left_out(test_db, tmp_path) -> None:
    """Feeds can list a sixth team member with no agent; they did not play that round."""
    import shutil

    import duckdb

    from tactovyr.config import Settings

    settings, _ = test_db
    copy = tmp_path / "bench.duckdb"
    shutil.copy(settings.db_path, copy)
    con = duckdb.connect(str(copy))
    game_id, round_no, team_id, side = con.execute(
        "SELECT game_id, round_no, team_id, side FROM round_players WHERE team_id = '9001' LIMIT 1").fetchone()
    con.execute("""INSERT INTO round_players (series_id, game_id, round_no, player_id, player_name, team_id, side, agent,
                   money, loadout, main_weapon, armor, has_operator)
                   SELECT series_id, game_id, round_no, 'bench-1', 'Benched', team_id, side, NULL, 0, 0, NULL, NULL, FALSE
                   FROM round_players WHERE game_id = ? AND round_no = ? AND team_id = ? LIMIT 1""", [game_id, round_no, team_id])
    con.close()
    bench = Settings(data_dir=tmp_path, db_path=copy, duckdb_memory_limit="256MB", duckdb_threads=1)
    with TestClient(create_app(bench, static_dir=tmp_path), base_url="http://localhost") as c:
        replay = c.get(f"/api/round?game_id={game_id}&round_no={round_no}").json()
        assert len(replay["players"]) == 10 and "Benched" not in {p["player_name"] for p in replay["players"]}
        game_map = c.get(f"/api/round?game_id={game_id}&round_no={round_no}").json()["map"]
        assert "Benched" not in {p["name"] for p in c.get(f"/api/tactical?team_id=9001&map={game_map}").json()["players"]}
        assert "Benched" not in {p["name"] for p in c.get("/api/operator?team_id=9001").json()["players"]}
