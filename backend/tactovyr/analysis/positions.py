"""Positioning: where a team's players stand at each moment of the round.

Every round of the team on the map has a movement track. Each player's position
is sampled every STEP_MS from START_MS to END_MS (round time, from the end of the
buy phase) by joining the track's snapshots, along open floor where a straight
line would cross a wall (see ``walk.py``), so rounds can be compared second by
second. A player has no position while dead, before their first snapshot, or
after their last one.
"""

from __future__ import annotations

import math
from typing import Any

import duckdb
import zstandard

from .. import jsonio
from .common import Filters, rows
from .rounds import MAX_TRACK_BYTES
from .tactical import map_geometry
from .walk import Floor, floor_of, walk_around

START_MS = -10_000
END_MS = 90_000
STEP_MS = 2_000
# Snapshots further outside the map than this, or one-sample jumps of more than
# JUMP_CM that come straight back, are tracking errors and are skipped.
BOUNDS_MARGIN_CM = 500
JUMP_CM = 1_500
RETURN_CM = 600


def _clean(keys: list[tuple[int, float, float]], bounds: dict[str, float] | None) -> list[tuple[int, float, float]]:
    if bounds:
        keys = [k for k in keys
                if bounds["min_x"] - BOUNDS_MARGIN_CM <= k[1] <= bounds["max_x"] + BOUNDS_MARGIN_CM
                and bounds["min_y"] - BOUNDS_MARGIN_CM <= k[2] <= bounds["max_y"] + BOUNDS_MARGIN_CM]
    kept = []
    for i, k in enumerate(keys):
        if 0 < i < len(keys) - 1:
            before, after = keys[i - 1], keys[i + 1]
            spike = (math.dist(before[1:], k[1:]) > JUMP_CM and math.dist(k[1:], after[1:]) > JUMP_CM
                     and math.dist(before[1:], after[1:]) < RETURN_CM)
            if spike:
                continue
        kept.append(k)
    return kept


def _dead_spans(track: dict[str, Any], slot: int) -> list[tuple[int, int | None]]:
    """When the player was dead: from recorded deaths and revives, or for older tracks from
    the first snapshot that shows them dead to the end of the round."""
    if "deaths" in track:
        spans: list[tuple[int, int | None]] = []
        revives = sorted(t for t, i in track.get("revives", []) if i == slot)
        for t, victim, *_ in sorted(track["deaths"]):
            if victim != slot or any(a <= t and (b is None or t < b) for a, b in spans):
                continue
            spans.append((t, next((r for r in revives if r > t), None)))
        return spans
    first = next((f[0] for f in track["frames"] if (f[3 + slot * 3] or 0) < 0), None)
    return [(first, None)] if first is not None else []


def _within(t: int, spans: list[tuple[int, int | None]]) -> bool:
    """Whether time t falls inside any of the spans."""
    return any(a <= t and (b is None or t < b) for a, b in spans)


def sample_track(track: dict[str, Any], player_ids: list[str], bounds: dict[str, float] | None,
                 steps: list[int], floor: Floor | None = None) -> dict[str, list[int | None]]:
    """Each player's [x, y, x, y, ...] at the given times, None where unknown or dead."""
    index = {pid: i for i, pid in enumerate(track["players"])}
    sampled: dict[str, list[int | None]] = {}
    for pid in player_ids:
        slot = index.get(pid)
        if slot is None:
            continue
        spans = _dead_spans(track, slot)
        keys: list[tuple[int, float, float]] = []
        for frame in track["frames"]:
            x, y, health = frame[1 + slot * 3], frame[2 + slot * 3], frame[3 + slot * 3]
            if x is not None and y is not None and (health is None or health >= 0) and not _within(frame[0], spans):
                keys.append((frame[0], x, y))
        walked = walk_around(_clean(keys, bounds), [a for a, _ in spans], floor)
        out: list[int | None] = []
        j = 0
        for t in steps:
            if not walked or t < walked[0][0] or t > walked[-1][0] or _within(t, spans):
                out += [None, None]
                continue
            while j < len(walked) - 2 and walked[j + 1][0] < t:
                j += 1
            (t0, x0, y0), (t1, x1, y1) = walked[j], walked[min(j + 1, len(walked) - 1)]
            share = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
            share = min(1.0, max(0.0, share))
            out += [math.floor(x0 + (x1 - x0) * share), math.floor(y0 + (y1 - y0) * share)]
        sampled[pid] = out
    return sampled


def team_positions(con: duckdb.DuckDBPyConnection, f: Filters) -> dict[str, Any]:
    """Sampled positions of the team's players in every round in scope on one map."""
    if not f.team_id or not f.map:
        raise ValueError("team_id and map are required")
    where, params = f.round_conditions("tr")
    found = rows(con, f"""
        SELECT tr.game_id, tr.round_no, tr.side, tr.buy, tr.won, tr.split,
               CAST(CAST(tr.scheduled_start AS DATE) AS VARCHAR) AS date,
               COALESCE(t.name, tr.opponent_team_id) AS opponent, rt.track
        FROM team_rounds tr
        JOIN round_tracks rt ON rt.game_id = tr.game_id AND rt.round_no = tr.round_no
        LEFT JOIN teams t ON t.team_id = tr.opponent_team_id
        WHERE {where}
        ORDER BY tr.scheduled_start, tr.game_id, tr.round_no
    """, params)
    roster = rows(con, f"""
        SELECT rp.game_id, rp.round_no, rp.player_id, any_value(rp.player_name) AS name, any_value(rp.agent) AS agent
        FROM round_players rp JOIN team_rounds tr
          ON tr.game_id = rp.game_id AND tr.round_no = rp.round_no AND tr.team_id = rp.team_id
        WHERE {where} AND rp.agent IS NOT NULL
        GROUP BY ALL
    """, params)
    in_round: dict[tuple[str, int], list[str]] = {}
    names: dict[str, str] = {}
    agents: dict[tuple[str, int, str], str] = {}
    for r in roster:
        in_round.setdefault((r["game_id"], r["round_no"]), []).append(r["player_id"])
        names[r["player_id"]] = r["name"]
        agents[(r["game_id"], r["round_no"], r["player_id"])] = r["agent"]

    geometry = map_geometry(con, f.map)
    floor = floor_of(geometry)
    steps = list(range(START_MS, END_MS + 1, STEP_MS))
    players = sorted(names, key=lambda pid: names[pid].lower())
    slot = {pid: i for i, pid in enumerate(players)}
    decompressor = zstandard.ZstdDecompressor()
    out_rounds, samples = [], []
    for r in found:
        track = jsonio.loads(decompressor.decompress(r.pop("track"), max_output_size=MAX_TRACK_BYTES))
        ids = in_round.get((r["game_id"], r["round_no"]), [])
        sampled = sample_track(track, ids, geometry["bounds"], steps, floor)
        if not sampled:
            continue
        index = len(out_rounds)
        out_rounds.append(r)
        for pid, coords in sampled.items():
            samples.append([index, slot[pid], agents.get((r["game_id"], r["round_no"], pid)), coords])
    return {
        "team_id": f.team_id, "map": f.map, "start_ms": START_MS, "step_ms": STEP_MS, "steps": len(steps),
        "geometry": geometry,
        "players": [{"player_id": pid, "name": names[pid]} for pid in players],
        "rounds": out_rounds,
        "sample_columns": ["round", "player", "agent", "positions"],
        "samples": samples,
    }
