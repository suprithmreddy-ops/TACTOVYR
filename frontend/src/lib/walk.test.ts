import { describe, expect, it } from "vitest";
import { clearLine, floorOf, routeBetween, timeAlong, type Floor } from "./walk";

/** A U-shaped corridor of 1 m squares around a solid block:
 *
 *   y=4  #####
 *   y=3  #...#
 *   y=2  #.#.#
 *   y=1  #.#.#
 *   y=0  #.#.#      (# = wall, . = floor; x from 0 to 4)
 */
const open = new Set(["1,0", "1,1", "1,2", "1,3", "2,3", "3,3", "3,2", "3,1", "3,0"]);
const floor: Floor = { cellCm: 100, has: (cx, cy) => open.has(`${cx},${cy}`) };
const at = (cx: number, cy: number) => ({ x: cx * 100 + 50, y: cy * 100 + 50 });

describe("walking over the floor", () => {
  it("goes straight when nothing is in the way", () => {
    expect(clearLine(floor, at(1, 0), at(1, 3))).toBe(true);
    expect(routeBetween(floor, at(1, 0), at(1, 3))).toEqual([]);
  });

  it("goes round a wall instead of through it", () => {
    expect(clearLine(floor, at(1, 0), at(3, 0))).toBe(false);
    const route = routeBetween(floor, at(1, 0), at(3, 0));
    expect(route.length).toBeGreaterThan(0);
    // Every leg of the route, ends included, stays on the floor.
    const legs = [at(1, 0), ...route, at(3, 0)];
    for (let i = 1; i < legs.length; i++) expect(clearLine(floor, legs[i - 1]!, legs[i]!)).toBe(true);
    // The route passes along the top corridor.
    expect(route.every((p) => p.y >= 250)).toBe(true);
  });

  it("never cuts a wall corner diagonally", () => {
    const route = routeBetween(floor, at(1, 1), at(3, 1));
    const legs = [at(1, 1), ...route, at(3, 1)];
    for (let i = 1; i < legs.length; i++) expect(clearLine(floor, legs[i - 1]!, legs[i]!)).toBe(true);
  });

  it("starts from the nearest floor when a recorded position is just inside a wall", () => {
    const route = routeBetween(floor, at(0, 0), at(4, 0));
    expect(route.length).toBeGreaterThan(0);
  });

  it("leaves the straight line when the two ends are not connected", () => {
    const islands: Floor = { cellCm: 100, has: (cx, cy) => (cx === 0 || cx === 5) && cy === 0 };
    expect(routeBetween(islands, at(0, 0), at(5, 0))).toEqual([]);
  });

  it("spreads the time over the route at a steady speed", () => {
    const times = timeAlong({ x: 0, y: 0 }, 1000, [{ x: 100, y: 0 }, { x: 100, y: 100 }], { x: 200, y: 100 }, 4000);
    expect(times).toEqual([2000, 3000]);
  });

  it("builds the floor from the map's cells inside its bounds", () => {
    const f = floorOf({ bounds: { min_x: 0, min_y: 0, max_x: 400, max_y: 400 }, footprint_cell_cm: 100, footprint: [[1, 1], [90, 90]] })!;
    expect(f.has(1, 1)).toBe(true);
    expect(f.has(90, 90)).toBe(false);
  });
});
