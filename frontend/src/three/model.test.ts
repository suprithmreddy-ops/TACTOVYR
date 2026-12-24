import { describe, expect, it } from "vitest";
import { arcPoints, ATTACK, cellCenter, DEFEND, ease, mapCells, nearestSide, NOBODY, orbitPosition, roundShares, shelter, toWorld, towerHeight, TOWER_BASE, viewFrom } from "./model";
import type { Geometry } from "../lib/types";

const geometry: Geometry = {
  bounds: { min_x: 0, min_y: 0, max_x: 600, max_y: 400 },
  footprint_cell_cm: 200,
  // A 2 x 1 floor, plus one tracking error far outside the bounds.
  footprint: [[0, 0], [1, 0], [-200, 5]],
};

describe("3D model", () => {
  it("keeps north up: game y becomes negative world z", () => {
    expect(toWorld(300, 200, 1)).toEqual([3, 1, -2]);
    expect(cellCenter(1, 0, 200)).toEqual([3, 0, -1]);
  });

  it("builds floor and walls from the footprint and drops cells outside the map", () => {
    const m = mapCells(geometry);
    expect(m).not.toBeNull();
    expect(m!.size).toBe(2);
    expect(m!.floor).toEqual([[0, 0], [1, 0]]);
    // Every neighbour of the floor that is not floor is a wall: a 4 x 3 ring minus the 2 floor cells.
    expect(m!.walls).toHaveLength(10);
    expect(m!.walls.some(([cx, cy]) => cx === 0 && cy === 0)).toBe(false);
    expect(m!.span).toBe(6);
    expect(m!.center).toEqual([3, 0, -2]);
  });

  it("has nothing to build without bounds or cells", () => {
    expect(mapCells({ ...geometry, bounds: null })).toBeNull();
    expect(mapCells({ ...geometry, footprint: [] })).toBeNull();
  });

  it("puts round time on the height axis, scaled to the map, with the buy phase at the base", () => {
    expect(towerHeight(-5000, 100)).toBe(TOWER_BASE);
    expect(towerHeight(0, 100)).toBe(TOWER_BASE);
    expect(towerHeight(100000, 100)).toBeCloseTo(TOWER_BASE + 55);
    expect(towerHeight(50000, 200)).toBeCloseTo(TOWER_BASE + 55);
  });

  it("counts rounds, not positions, per square and drops squares seen in too few rounds", () => {
    const pts = [
      { x: 10, y: 10, round: 1 },
      { x: 50, y: 50, round: 1 },
      { x: 20, y: 30, round: 2 },
      { x: 900, y: 10, round: 3 },
    ];
    expect(roundShares(pts, 400, 4)).toEqual([{ cx: 0, cy: 0, rounds: 2, value: 0.5 }]);
    expect(roundShares(pts, 400, 4, 1)).toHaveLength(2);
  });

  it("places the camera on a sphere around the map", () => {
    const [x, y, z] = orbitPosition([0, 0, 0], 10, 0, 0, 2);
    expect([x, y, z].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, 20]);
    const above = orbitPosition([0, 0, 0], 10, 0, Math.PI / 2, 1);
    expect(above[1]).toBeCloseTo(10);
  });

  it("gives each floor cell the side of the nearest living player within reach", () => {
    const cells: [number, number][] = [[0, 0], [5, 0], [20, 0]];
    const players = [{ x: 100, y: 100, side: ATTACK }, { x: 1100, y: 100, side: DEFEND }];
    expect([...nearestSide(cells, 200, players, 1000)]).toEqual([ATTACK, DEFEND, NOBODY]);
    expect([...nearestSide(cells, 200, [], 1000)]).toEqual([NOBODY, NOBODY, NOBODY]);
  });

  it("raises a shot arc in the middle and ends exactly on both players", () => {
    const pts = arcPoints([0, 1, 0], [20, 1, 0], 10);
    const [first, middle, last] = [pts[0], pts[5], pts[10]];
    expect(first).toEqual([0, 1, 0]);
    expect(last?.[0]).toBeCloseTo(20);
    expect(last?.[1]).toBeCloseTo(1);
    expect(middle?.[1]).toBeCloseTo(1 + 3.6);
  });

  it("darkens floor by how many of its neighbours are walls", () => {
    const s = shelter([[0, 0], [5, 5]], [[1, 0], [0, 1], [-1, -1]]);
    expect(s[0]).toBeCloseTo(3 / 8);
    expect(s[1]).toBe(0);
  });

  it("puts the camera behind the side it looks from", () => {
    // Looking from the south (low y) toward the north: game y becomes -z, so the camera sits at +z.
    expect(viewFrom({ x: 0, y: 0 }, { x: 0, y: 1000 })).toBeCloseTo(0);
    expect(viewFrom({ x: 1000, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(Math.PI / 2);
  });

  it("eases toward a target and lands on it", () => {
    expect(ease(0, 10, 90)).toBeCloseTo(10 * (1 - Math.exp(-1)));
    expect(ease(0, 10, 10000)).toBe(10);
    expect(ease(3, 10, 16, 0)).toBe(10);
  });
});
