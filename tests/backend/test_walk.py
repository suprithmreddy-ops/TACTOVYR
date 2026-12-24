from __future__ import annotations

from tactovyr.analysis.positions import sample_track
from tactovyr.analysis.walk import Floor, clear_line, floor_of, route_between, time_along, walk_around

# A U-shaped corridor of 1 m squares around a solid block (x from 0 to 4, y from 0 to 4):
# floor down x=1 and x=3 and along y=3; everything else is wall.
OPEN = {(1, 0), (1, 1), (1, 2), (1, 3), (2, 3), (3, 3), (3, 2), (3, 1), (3, 0)}
FLOOR = Floor(OPEN, 100)


def at(cx: int, cy: int) -> tuple[float, float]:
    return cx * 100 + 50, cy * 100 + 50


def test_a_clear_line_needs_no_route() -> None:
    assert clear_line(FLOOR, at(1, 0), at(1, 3))
    assert route_between(FLOOR, at(1, 0), at(1, 3)) == []


def test_a_route_goes_round_the_wall_and_every_leg_stays_on_floor() -> None:
    route = route_between(FLOOR, at(1, 0), at(3, 0))
    assert route and all(y >= 250 for _, y in route)
    legs = [at(1, 0), *route, at(3, 0)]
    assert all(clear_line(FLOOR, legs[i], legs[i + 1]) for i in range(len(legs) - 1))


def test_no_route_between_unconnected_floor_keeps_the_straight_line() -> None:
    islands = Floor({(0, 0), (5, 0)}, 100)
    assert route_between(islands, at(0, 0), at(5, 0)) == []


def test_time_is_spread_at_a_steady_speed() -> None:
    assert time_along((0, 0), 1000, [(100, 0), (100, 100)], (200, 100), 4000) == [2000, 3000]


def test_routes_are_not_drawn_across_a_death() -> None:
    keys = [(0, *at(1, 0)), (1000, *at(3, 0))]
    assert len(walk_around(keys, [], FLOOR)) > 2
    assert len(walk_around(keys, [500], FLOOR)) == 2


def test_floor_keeps_cells_inside_the_map_only() -> None:
    floor = floor_of({"bounds": {"min_x": 0, "min_y": 0, "max_x": 400, "max_y": 400}, "footprint_cell_cm": 100,
                      "footprint": [[1, 1], [90, 90]]})
    assert floor is not None and floor.has(1, 1) and not floor.has(90, 90)


def _track(deaths: list[list] | None = None, revives: list[list] | None = None) -> dict:
    x0, y0 = at(1, 0)
    x1, y1 = at(3, 0)
    track = {"players": ["p"], "frames": [[0, x0, y0, 100], [4000, x1, y1, 100], [8000, x1, y1, 100]], "damage": [], "spike": []}
    if deaths is not None:
        track |= {"v": 2, "deaths": deaths, "revives": revives or []}
    return track


def test_positioning_samples_walk_round_walls() -> None:
    coords = sample_track(_track(), ["p"], None, [0, 2000, 4000], FLOOR)["p"]
    middle = (coords[2], coords[3])
    assert FLOOR.has(middle[0] // 100, middle[1] // 100)


def test_positioning_drops_a_player_while_dead_and_brings_them_back_after_a_revive() -> None:
    coords = sample_track(_track([[1000, 0, None, "kill"]], [[5000, 0]]), ["p"], None, [0, 2000, 6000], FLOOR)["p"]
    assert coords[0] is not None
    assert coords[2:4] == [None, None]
    assert coords[4] is not None
