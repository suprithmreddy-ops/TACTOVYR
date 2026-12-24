import { describe, expect, it } from "vitest";
import { boundsFrom, cellOf, project } from "./geometry";

const bounds = { min_x: 3000, min_y: -6850, max_x: 13900, max_y: 4700 };

describe("project", () => {
  it("maps the bounding corners to the padded SVG corners with y flipped", () => {
    const p = project(bounds, 1000, 10);
    expect(p.toSvg(3000, 4700)).toEqual([10, 10]);
    const [x, y] = p.toSvg(13900, -6850);
    expect(x).toBeCloseTo(990);
    expect(y).toBeCloseTo(p.height - 10);
  });

  it("keeps the aspect ratio", () => {
    const p = project(bounds, 1000, 0);
    expect(p.height / p.width).toBeCloseTo((4700 + 6850) / (13900 - 3000));
  });

  it("places a cell's top-left at its upper y edge", () => {
    const p = project({ min_x: 0, min_y: 0, max_x: 1000, max_y: 1000 }, 100, 0);
    expect(p.cellRect(2, 3, 100)).toEqual({ x: 20, y: 60, size: 10 });
  });
});

describe("cellOf", () => {
  it("floors negative coordinates into the lower cell", () => {
    expect(cellOf(-1, -801, 800)).toEqual([-1, -2]);
    expect(cellOf(799, 800, 800)).toEqual([0, 1]);
  });
});

describe("boundsFrom", () => {
  it("prefers map metadata", () => {
    expect(boundsFrom(bounds, [[0, 0]], 400)).toBe(bounds);
  });
  it("falls back to the footprint", () => {
    expect(boundsFrom(null, [[1, 2], [3, -1]], 400)).toEqual({ min_x: 400, min_y: -400, max_x: 1600, max_y: 1200 });
    expect(boundsFrom(null, [], 400)).toBeNull();
  });
});
