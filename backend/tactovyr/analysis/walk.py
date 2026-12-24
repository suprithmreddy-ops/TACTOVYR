"""Movement between two recorded positions along open floor.

The same rules as the frontend's ``lib/walk.ts``: the floor is the set of map cells
where players stood, inside the map's bounds; where a straight line between two
recorded positions would cross a cell that is not floor, the player is moved along
the shortest route over the floor instead, at a steady speed. Only the two ends of
such a route are recorded.
"""

from __future__ import annotations

import heapq
import math
from typing import Any

Point = tuple[float, float]

SEARCH_LIMIT = 20_000
SNAP_CELLS = 3
_STEPS = [(1, 0, 1.0), (-1, 0, 1.0), (0, 1, 1.0), (0, -1, 1.0),
          (1, 1, math.sqrt(2)), (1, -1, math.sqrt(2)), (-1, 1, math.sqrt(2)), (-1, -1, math.sqrt(2))]


class Floor:
    def __init__(self, cells: set[tuple[int, int]], cell_cm: int) -> None:
        self.cells = cells
        self.cell_cm = cell_cm

    def has(self, cx: int, cy: int) -> bool:
        return (cx, cy) in self.cells

    def cell(self, p: Point) -> tuple[int, int]:
        return math.floor(p[0] / self.cell_cm), math.floor(p[1] / self.cell_cm)


def floor_of(geometry: dict[str, Any]) -> Floor | None:
    cell = geometry["footprint_cell_cm"]
    b = geometry.get("bounds")
    if not b or not geometry.get("footprint"):
        return None
    cells = {(cx, cy) for cx, cy in geometry["footprint"]
             if b["min_x"] - cell <= cx * cell <= b["max_x"] and b["min_y"] - cell <= cy * cell <= b["max_y"]}
    return Floor(cells, cell)


def clear_line(floor: Floor, a: Point, b: Point) -> bool:
    """Whether the straight line from a to b stays on floor; the two end cells are not checked."""
    ends = {floor.cell(a), floor.cell(b)}
    steps = math.ceil(math.dist(a, b) / (floor.cell_cm / 4))
    for i in range(1, steps):
        f = i / steps
        c = floor.cell((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
        if c not in ends and not floor.has(*c):
            return False
    return True


def _nearest(floor: Floor, p: Point) -> tuple[int, int] | None:
    cx, cy = floor.cell(p)
    if floor.has(cx, cy):
        return cx, cy
    for r in range(1, SNAP_CELLS + 1):
        ring = [(cx + dx, cy + dy) for dx in range(-r, r + 1) for dy in range(-r, r + 1)
                if max(abs(dx), abs(dy)) == r and floor.has(cx + dx, cy + dy)]
        if ring:
            return min(ring, key=lambda c: math.hypot(c[0] - cx, c[1] - cy))
    return None


def route_between(floor: Floor, a: Point, b: Point) -> list[Point]:
    """Corners to pass between a and b: empty when the line is clear or no route connects them."""
    if clear_line(floor, a, b):
        return []
    start, goal = _nearest(floor, a), _nearest(floor, b)
    if start is None or goal is None:
        return []

    def h(cell: tuple[int, int]) -> float:
        far_x, far_y = abs(cell[0] - goal[0]), abs(cell[1] - goal[1])
        return max(far_x, far_y) + (math.sqrt(2) - 1) * min(far_x, far_y)

    cost = {start: 0.0}
    came: dict[tuple[int, int], tuple[int, int]] = {}
    open_: list[tuple[float, tuple[int, int]]] = [(h(start), start)]
    seen = 0
    while open_:
        _, c = heapq.heappop(open_)
        if c == goal:
            break
        seen += 1
        if seen > SEARCH_LIMIT:
            return []
        for dx, dy, step in _STEPS:
            n = (c[0] + dx, c[1] + dy)
            if not floor.has(*n):
                continue
            # No cutting across a wall corner: a diagonal step needs both squares beside it open.
            if dx and dy and (not floor.has(c[0] + dx, c[1]) or not floor.has(c[0], c[1] + dy)):
                continue
            new = cost[c] + step
            if new < cost.get(n, math.inf):
                cost[n] = new
                came[n] = c
                heapq.heappush(open_, (new + h(n), n))
    else:
        return []
    cells = [goal]
    while cells[-1] in came:
        cells.append(came[cells[-1]])
    cells.reverse()
    path = [a, *[((cx + 0.5) * floor.cell_cm, (cy + 0.5) * floor.cell_cm) for cx, cy in cells], b]
    corners: list[Point] = []
    i = 0
    while i < len(path) - 1:
        j = len(path) - 1
        while j > i + 1 and not clear_line(floor, path[i], path[j]):
            j -= 1
        if j < len(path) - 1:
            corners.append(path[j])
        i = j
    return corners


def time_along(a: Point, ta: float, points: list[Point], b: Point, tb: float) -> list[float]:
    """Times for a route's points at a steady speed between (ta, a) and (tb, b)."""
    every = [a, *points, b]
    legs = [math.dist(every[i], every[i + 1]) for i in range(len(every) - 1)]
    total = sum(legs)
    if total <= 0:
        return [ta for _ in points]
    out, walked = [], 0.0
    for leg in legs[:-1]:
        walked += leg
        out.append(ta + (tb - ta) * walked / total)
    return out


def walk_around(keys: list[tuple[int, float, float]], deaths: list[int],
                floor: Floor | None) -> list[tuple[float, float, float]]:
    """Recorded (t, x, y) positions with the corners of routes around walls added between them."""
    if floor is None or len(keys) < 2:
        return [(float(t), x, y) for t, x, y in keys]
    out: list[tuple[float, float, float]] = [(float(keys[0][0]), keys[0][1], keys[0][2])]
    for (ta, ax, ay), (tb, bx, by) in zip(keys, keys[1:], strict=False):
        if tb > ta and not any(ta <= d < tb for d in deaths):
            corners = route_between(floor, (ax, ay), (bx, by))
            for (x, y), t in zip(corners, time_along((ax, ay), ta, corners, (bx, by), tb), strict=True):
                out.append((t, x, y))
        out.append((float(tb), bx, by))
    return out
