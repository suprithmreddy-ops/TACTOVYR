"""HTTP API and static file server for the local application.

The server binds to localhost, accepts only localhost Host headers (which
blocks DNS-rebinding requests from other sites), exposes GET endpoints only,
validates every parameter against an allowlist or a strict pattern, and opens
the analytical database read-only. Analyses run one at a time with a timeout.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import threading
from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import asynccontextmanager
from datetime import date
from functools import partial
from pathlib import Path
from typing import Annotated, Any, Literal

import duckdb
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import criteria
from .analysis.brief import coach_brief
from .analysis.common import Filters, rows
from .analysis.counter import CounterCache, Situation, opponent_frequency
from .analysis.economy import economy
from .analysis.openings import opening_duels
from .analysis.operator import operator_profile
from .analysis.positions import team_positions
from .analysis.rounds import round_list, round_replay
from .analysis.tactical import tactical_map
from .analysis.validation import tendency_validation
from .catalog import ABILITY_CATEGORY, ANALYSED_CATEGORIES
from .config import PROJECT_ROOT, Settings, load_settings
from .db import connect_reader

log = logging.getLogger("tactovyr.api")

ID = r"^\d{1,12}$"
ABILITY = r"^[a-z0-9'\-]{1,40}$"
MAP = r"^[a-z]{2,20}$"
ANALYSIS_TIMEOUT_S = 30.0
LOCAL_HOSTS = ("localhost", "127.0.0.1")
# Vercel sets these for every deployment to the deployment's own host names.
VERCEL_HOST_KEYS = ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL")
HOST_NAME = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+")


def allowed_hosts(env: Mapping[str, str] | None = None) -> list[str]:
    """Host names the server answers to: the local names, plus the deployment's own names when hosted on Vercel."""
    env = os.environ if env is None else env
    hosts = list(LOCAL_HOSTS)
    if env.get("VERCEL") == "1":
        for key in VERCEL_HOST_KEYS:
            name = env.get(key, "").strip().lower()
            if HOST_NAME.fullmatch(name) and name not in hosts:
                hosts.append(name)
    return hosts


CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; "
    "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
)
SECURITY_HEADERS = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}

Side = Literal["attacker", "defender"]
Split = Literal["discovery", "tuning", "heldout"]
TeamQ = Annotated[str, Query(pattern=ID)]
OptTeamQ = Annotated[str | None, Query(pattern=ID)]
MapQ = Annotated[str, Query(alias="map", pattern=MAP)]
OptMapQ = Annotated[str | None, Query(alias="map", pattern=MAP)]
SplitsQ = Annotated[list[Split] | None, Query(max_length=3)]
AbilityQ = Annotated[str | None, Query(pattern=ABILITY)]
CellQ = Annotated[int | None, Query(ge=-1000, le=1000)]
GameQ = Annotated[str, Query(pattern=r"^[A-Za-z0-9-]{1,64}$")]
RoundQ = Annotated[int, Query(ge=1, le=199)]
OptSideQ = Annotated[Literal["attacker", "defender"] | None, Query()]


class Store:
    """Read-only database access with cached validation and counter results."""

    def __init__(self, con: duckdb.DuckDBPyConnection) -> None:
        self.con = con
        self.lock = threading.Lock()
        self.counters = CounterCache(con)
        self._validation: dict[str, Any] | None = None
        self.maps = {r[0] for r in con.execute("SELECT DISTINCT map FROM team_rounds").fetchall()}
        self.teams = {r[0] for r in con.execute("SELECT DISTINCT team_id FROM team_rounds").fetchall()}

    def validation(self) -> dict[str, Any]:
        if self._validation is None:
            self._validation = tendency_validation(self.con)
        return self._validation

    def run(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        with self.lock:
            return fn(*args, **kwargs)


def create_app(settings: Settings | None = None, db_path: Path | None = None,
               static_dir: Path | None = None) -> FastAPI:
    settings = settings or load_settings()
    con = connect_reader(db_path or settings.db_path, settings)
    store = Store(con)
    # Databases built before replays were added have no movement tracks until the next ingestion.
    has_tracks = con.execute(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'round_tracks'").fetchone()[0] > 0
    reingest = "Round replays need the match data loaded again. Run scripts\\ingest.ps1, then restart the app."

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        con.close()

    # Built-in OpenTelemetry is switched off explicitly so no environment variable can
    # make the server export request data, exception messages or traces.
    app = FastAPI(title="TACTOVYR", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan,
                  telemetry={"tracing": False, "metrics": False, "logs": False, "operation_spans": False,
                             "auto_configure": False})
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts())
    static_root = (static_dir or PROJECT_ROOT / "frontend" / "dist").resolve()

    @app.middleware("http")
    async def headers(request: Request, call_next: Callable[[Request], Any]) -> Response:
        if request.method not in ("GET", "HEAD"):
            return JSONResponse({"error": "method not allowed"}, status_code=405, headers=SECURITY_HEADERS)
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields = sorted({".".join(str(p) for p in e.get("loc", [])[1:]) for e in exc.errors()})
        return JSONResponse({"error": "invalid request", "fields": fields}, status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) and exc.status_code < 500 else "request failed"
        return JSONResponse({"error": detail}, status_code=exc.status_code)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception) -> JSONResponse:
        log.error("unhandled error: %s", type(exc).__name__)
        return JSONResponse({"error": "internal error"}, status_code=500)

    async def analyse(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        try:
            return await asyncio.wait_for(run_in_threadpool(partial(store.run, fn, *args, **kwargs)),
                                          timeout=ANALYSIS_TIMEOUT_S)
        except asyncio.TimeoutError:
            con.interrupt()
            raise HTTPException(status_code=503, detail="analysis timed out") from None
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="invalid analysis parameters") from exc

    def check_team(team_id: str | None) -> None:
        if team_id is not None and team_id not in store.teams:
            raise HTTPException(status_code=404, detail="unknown team")

    def check_map(game_map: str | None) -> None:
        if game_map is not None and game_map not in store.maps:
            raise HTTPException(status_code=404, detail="unknown map")

    def filters(team_id: str | None, game_map: str | None, side: str | None, splits: list[str] | None,
                date_from: date | None, date_to: date | None) -> Filters:
        check_team(team_id)
        check_map(game_map)
        if date_from and date_to and date_from > date_to:
            raise HTTPException(status_code=400, detail="date_from is after date_to")
        chosen = tuple(s for s in criteria.SPLIT_ORDER if s in (splits or criteria.SPLIT_ORDER))
        return Filters(team_id=team_id, map=game_map, side=side, splits=chosen, date_from=date_from, date_to=date_to)

    @app.get("/api/meta")
    async def meta() -> dict[str, Any]:
        def build() -> dict[str, Any]:
            teams = rows(con, """
                SELECT tr.team_id, COALESCE(t.name, tr.team_id) AS name, COUNT(*) AS rounds,
                       COUNT(DISTINCT tr.series_id) AS series, list(DISTINCT tr.map ORDER BY tr.map) AS maps
                FROM team_rounds tr LEFT JOIN teams t USING (team_id) GROUP BY ALL ORDER BY name
            """)
            # The map each team played most rounds on; ties go to the first map alphabetically.
            top = dict(con.execute("""
                SELECT team_id, first(map ORDER BY n DESC, map) FROM (
                    SELECT team_id, map, COUNT(*) AS n FROM team_rounds GROUP BY ALL
                ) GROUP BY team_id
            """).fetchall())
            for team in teams:
                team["top_map"] = top.get(team["team_id"])
            splits = rows(con, """
                SELECT split, COUNT(*) AS series, CAST(min(scheduled_start) AS DATE) AS first,
                       CAST(max(scheduled_start) AS DATE) AS last, list(DISTINCT event ORDER BY event) AS events
                FROM series GROUP BY split
            """)
            for s in splits:
                s["first"], s["last"] = str(s["first"]), str(s["last"])
            splits.sort(key=lambda entry: criteria.SPLIT_ORDER.index(entry["split"]) if entry["split"] in criteria.SPLIT_ORDER else 9)
            counts = rows(con, """
                SELECT (SELECT COUNT(*) FROM series) AS series, (SELECT COUNT(*) FROM games WHERE valid AND finished) AS games,
                       (SELECT COUNT(*) FROM rounds) AS rounds, (SELECT COUNT(*) FROM casts) AS casts,
                       (SELECT COUNT(*) FROM kills) AS kills
            """)[0]
            return {
                "teams": teams,
                "maps": sorted(store.maps),
                "splits": splits,
                "counts": counts,
                "categories": list(ANALYSED_CATEGORIES),
                "ability_categories": ABILITY_CATEGORY,
                "plan": criteria.PLAN,
                "plan_version": criteria.PLAN_VERSION,
            }
        return await analyse(build)

    @app.get("/api/tactical")
    async def tactical(team_id: TeamQ, game_map: MapQ, splits: SplitsQ = None,
                       date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
        f = filters(team_id, game_map, None, splits, date_from, date_to)
        min_freq = (await analyse(store.validation))["chosen_min_frequency"]
        return await analyse(tactical_map, con, f, min_freq)

    @app.get("/api/operator")
    async def operator(team_id: TeamQ, game_map: OptMapQ = None, splits: SplitsQ = None,
                       date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
        return await analyse(operator_profile, con, filters(team_id, game_map, None, splits, date_from, date_to))

    @app.get("/api/counter/catalog")
    async def counter_catalog(team_id: TeamQ) -> dict[str, Any]:
        check_team(team_id)

        def build() -> dict[str, Any]:
            situations = []
            for game_map in [None, *sorted(store.maps)]:
                for side in ("attacker", "defender"):
                    situation = Situation("operator", game_map, side)
                    freq = opponent_frequency(con, team_id, situation, criteria.SPLIT_ORDER)
                    if freq["rounds"]:
                        situations.append({"kind": "operator", "map": game_map, "opponent_side": side,
                                           "label": situation.label(), "opponent": freq})
            for finding in store.validation()["findings"]:
                if finding["team_id"] != team_id:
                    continue
                cx, cy = finding["cell"]
                situation = Situation("pattern", finding["map"], finding["side"], finding["ability"], cx, cy)
                situations.append({"kind": "pattern", "map": finding["map"], "opponent_side": finding["side"],
                                   "ability": finding["ability"], "cell": finding["cell"], "label": situation.label(),
                                   "finding_id": finding["id"], "validation": finding["heldout"]["status"],
                                   "opponent": {"team_id": team_id, **{k: finding["discovery"][k] for k in
                                                ("rounds_with", "rounds_total", "frequency")}}})
            return {"team_id": team_id, "situations": situations}
        return await analyse(build)

    @app.get("/api/counter")
    async def counter(kind: Literal["operator", "pattern"], opponent_side: Side, game_map: OptMapQ = None,
                      ability: AbilityQ = None, cx: CellQ = None, cy: CellQ = None,
                      team_id: OptTeamQ = None) -> dict[str, Any]:
        check_map(game_map)
        check_team(team_id)
        if kind == "pattern" and (game_map is None or ability is None or cx is None or cy is None):
            raise HTTPException(status_code=400, detail="pattern situations need map, ability, cx and cy")
        situation = Situation(kind, game_map, opponent_side, ability if kind == "pattern" else None,
                              cx if kind == "pattern" else None, cy if kind == "pattern" else None)
        result = dict(await analyse(store.counters.get, situation))
        if team_id:
            result["opponent"] = await analyse(opponent_frequency, con, team_id, situation, criteria.SPLIT_ORDER)
        return result

    @app.get("/api/rounds")
    async def rounds(team_id: TeamQ, game_map: MapQ, splits: SplitsQ = None, date_from: date | None = None,
                     date_to: date | None = None, side: OptSideQ = None, ability: AbilityQ = None, cx: CellQ = None,
                     cy: CellQ = None) -> dict[str, Any]:
        if not has_tracks:
            raise HTTPException(status_code=409, detail=reingest)
        f = filters(team_id, game_map, None, splits, date_from, date_to)
        habit_parts = (side, ability, cx, cy)
        if any(v is not None for v in habit_parts) and any(v is None for v in habit_parts):
            raise HTTPException(status_code=400, detail="a habit needs side, ability, cx and cy")
        habit = (side, ability, cx, cy) if side is not None and ability is not None and cx is not None and cy is not None else None
        return await analyse(round_list, con, f, habit)

    @app.get("/api/openings")
    async def openings(team_id: TeamQ, game_map: OptMapQ = None, side: OptSideQ = None, splits: SplitsQ = None,
                       date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
        return await analyse(opening_duels, con, filters(team_id, game_map, side, splits, date_from, date_to))

    @app.get("/api/economy")
    async def buys(team_id: TeamQ, game_map: OptMapQ = None, side: OptSideQ = None, splits: SplitsQ = None,
                   date_from: date | None = None, date_to: date | None = None) -> dict[str, Any]:
        return await analyse(economy, con, filters(team_id, game_map, side, splits, date_from, date_to))

    @app.get("/api/positions")
    async def positions(team_id: TeamQ, game_map: MapQ, splits: SplitsQ = None, date_from: date | None = None,
                        date_to: date | None = None) -> dict[str, Any]:
        if not has_tracks:
            raise HTTPException(status_code=409, detail=reingest)
        return await analyse(team_positions, con, filters(team_id, game_map, None, splits, date_from, date_to))

    @app.get("/api/round")
    async def round_detail(game_id: GameQ, round_no: RoundQ) -> dict[str, Any]:
        if not has_tracks:
            raise HTTPException(status_code=409, detail=reingest)
        found = await analyse(round_replay, con, game_id, round_no)
        if found is None:
            raise HTTPException(status_code=404, detail="unknown round")
        return found

    @app.get("/api/validation")
    async def validation() -> dict[str, Any]:
        return await analyse(store.validation)

    @app.get("/api/brief")
    async def brief(team_id: TeamQ, game_map: OptMapQ = None, self_scout: bool = False) -> dict[str, Any]:
        check_team(team_id)
        check_map(game_map)

        def build() -> dict[str, Any]:
            return coach_brief(con, team_id, game_map, store.validation(), store.counters, self_scout)
        return await analyse(build)

    @app.get("/api/{_rest:path}")
    async def api_not_found(_rest: str) -> JSONResponse:
        return JSONResponse({"error": "not found"}, status_code=404)

    @app.get("/{path:path}")
    async def frontend(path: str) -> Response:
        if not static_root.is_dir():
            return JSONResponse({"error": "frontend build not found"}, status_code=404)
        candidate = (static_root / path).resolve()
        if path and candidate.is_relative_to(static_root) and candidate.is_file():
            return FileResponse(candidate)
        index = static_root / "index.html"
        return FileResponse(index) if index.is_file() else JSONResponse({"error": "not found"}, status_code=404)

    return app


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.WARNING)
    uvicorn.run(create_app(), host="127.0.0.1", port=8765, log_level="warning", access_log=False,
                server_header=False, timeout_keep_alive=5)


if __name__ == "__main__":
    main()
