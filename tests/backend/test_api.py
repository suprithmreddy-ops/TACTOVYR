from __future__ import annotations

import warnings

import pytest

with warnings.catch_warnings():
    warnings.simplefilter("ignore", DeprecationWarning)
    from fastapi.testclient import TestClient

from tactovyr.api import create_app


@pytest.fixture(scope="module")
def client(test_db, tmp_path_factory):
    settings, _ = test_db
    static = tmp_path_factory.mktemp("static")
    (static / "index.html").write_text("<!doctype html><title>t</title>")
    (static / "app.js").write_text("console.log(1)")
    with TestClient(create_app(settings, static_dir=static), base_url="http://localhost") as c:
        yield c


def test_endpoints_respond(client) -> None:
    for url in ["/api/meta", "/api/tactical?team_id=9001&map=meridian", "/api/operator?team_id=9001",
                "/api/counter/catalog?team_id=9001", "/api/counter?kind=operator&opponent_side=defender",
                "/api/validation", "/api/brief?team_id=9001&self_scout=true"]:
        response = client.get(url)
        assert response.status_code == 200, url
        assert response.headers["content-security-policy"].startswith("default-src 'self'")
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["cache-control"] == "no-store"


def test_meta_lists_teams_maps_and_periods(client) -> None:
    meta = client.get("/api/meta").json()
    assert "dataset" not in meta
    assert meta["teams"] and meta["maps"] and [s["split"] for s in meta["splits"]] == ["discovery", "tuning", "heldout"]
    for team in meta["teams"]:
        assert team["top_map"] in team["maps"]


@pytest.mark.parametrize("url", [
    "/api/tactical?team_id=9001'%20OR%201=1--&map=meridian",
    "/api/tactical?team_id=9001&map=meridian;DROP%20TABLE%20casts",
    "/api/tactical?team_id=9001&map=../../etc",
    "/api/counter?kind=pattern&opponent_side=defender&map=meridian&ability=x%27);--&cx=1&cy=1",
    "/api/counter?kind=pattern&opponent_side=defender&map=meridian&ability=turret&cx=99999999&cy=1",
    "/api/counter?kind=shell&opponent_side=defender",
    "/api/operator?team_id=9001&splits=discovery&splits=tuning&splits=heldout&splits=discovery",
    "/api/tactical?team_id=" + "1" * 200 + "&map=meridian",
    "/api/brief?team_id=9001&self_scout=maybe",
])
def test_malformed_input_rejected(client, url) -> None:
    response = client.get(url)
    assert response.status_code == 422
    assert "Traceback" not in response.text and "/" not in response.json()["error"]


def test_tables_survive_injection_attempts(client) -> None:
    client.get("/api/tactical?team_id=9001&map=meridian;DROP%20TABLE%20casts")
    assert client.get("/api/tactical?team_id=9001&map=meridian").status_code == 200


@pytest.mark.parametrize("url, status", [
    ("/api/tactical?team_id=424242&map=meridian", 404),
    ("/api/tactical?team_id=9001&map=nowhere", 404),
    ("/api/counter?kind=pattern&opponent_side=defender", 400),
    ("/api/operator?team_id=9001&date_from=2030-09-01&date_to=2030-01-01", 400),
    ("/api/unknown", 404),
])
def test_bad_requests_get_safe_errors(client, url, status) -> None:
    response = client.get(url)
    assert response.status_code == status
    assert set(response.json()) == {"error"}


def test_only_get_is_allowed(client) -> None:
    for method in ("post", "put", "delete", "patch"):
        assert getattr(client, method)("/api/meta").status_code == 405


def test_foreign_host_header_rejected(client) -> None:
    for host in ("attacker.example", "testserver", "localhost.attacker.example"):
        assert client.get("/api/meta", headers={"host": host}).status_code == 400
    assert client.get("/api/meta", headers={"host": "127.0.0.1:8765"}).status_code == 200


def test_static_files_cannot_escape_root(client) -> None:
    assert client.get("/app.js").status_code == 200
    for path in ("/../../etc/passwd", "/%2e%2e/%2e%2e/etc/passwd", "/..%2f..%2fetc%2fpasswd"):
        assert "root:" not in client.get(path).text
    assert client.get("/some/client/route").text.startswith("<!doctype html>")


def test_no_api_docs_exposed(client) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        text = client.get(path).text.lower()
        assert "swagger" not in text and "openapi" not in text


def test_telemetry_cannot_be_enabled_from_environment(test_db, monkeypatch) -> None:
    monkeypatch.setenv("FASTAPI_OTEL_AUTO_CONFIGURE", "true")
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://collector.invalid:4318")
    settings, _ = test_db
    app = create_app(settings)
    with TestClient(app, base_url="http://localhost"):  # the lifespan closes the database connection on exit
        config = app._telemetry  # noqa: SLF001 - asserting the effective configuration
        assert config["auto_configure"] is False
        assert not any(config[k] for k in ("tracing", "metrics", "logs", "operation_spans"))


def test_only_local_host_names_are_allowed_outside_vercel() -> None:
    from tactovyr.api import allowed_hosts

    assert allowed_hosts({}) == ["localhost", "127.0.0.1"]
    assert allowed_hosts({"VERCEL_URL": "tactovyr.vercel.app"}) == ["localhost", "127.0.0.1"]


def test_vercel_deployments_also_allow_their_own_host_names() -> None:
    from tactovyr.api import allowed_hosts

    env = {"VERCEL": "1", "VERCEL_URL": "tactovyr-a1b2c3-team.vercel.app",
           "VERCEL_BRANCH_URL": "tactovyr-git-main-team.vercel.app", "VERCEL_PROJECT_PRODUCTION_URL": "Tactovyr.vercel.app"}
    assert allowed_hosts(env) == ["localhost", "127.0.0.1", "tactovyr-a1b2c3-team.vercel.app",
                                  "tactovyr-git-main-team.vercel.app", "tactovyr.vercel.app"]


@pytest.mark.parametrize("value", ["", "*", "*.vercel.app", "tactovyr.vercel.app:443", "bad host.app", "localhost",
                                   "https://tactovyr.vercel.app", "-bad.vercel.app"])
def test_unusable_vercel_host_values_are_ignored(value) -> None:
    from tactovyr.api import allowed_hosts

    assert allowed_hosts({"VERCEL": "1", "VERCEL_URL": value}) == ["localhost", "127.0.0.1"]
