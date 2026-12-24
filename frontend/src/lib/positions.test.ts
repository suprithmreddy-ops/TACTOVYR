import { describe, expect, it } from "vitest";
import { differences, marksAt, twoProportionZ, roundsInScope, topSpots, type Mark, type RouteCache } from "./positions";
import type { PositionSample, PositionsData } from "./types";

const data: PositionsData = {
  team_id: "1",
  map: "ascent",
  start_ms: 0,
  step_ms: 1000,
  steps: 3,
  geometry: { bounds: null, footprint_cell_cm: 200, footprint: [] },
  players: [{ player_id: "a", name: "A" }, { player_id: "b", name: "B" }],
  rounds: [
    { game_id: "g", round_no: 1, side: "attacker", buy: "pistol", won: true, split: "discovery", date: "2026-01-01", opponent: "X" },
    { game_id: "g", round_no: 2, side: "attacker", buy: "full", won: false, split: "discovery", date: "2026-01-01", opponent: "X" },
    { game_id: "g", round_no: 13, side: "defender", buy: "pistol", won: true, split: "discovery", date: "2026-01-01", opponent: "X" },
  ],
  sample_columns: ["round", "player", "agent", "positions"],
  samples: [
    [0, 0, "jett", [0, 0, 100, 0, 200, 0]],
    [0, 1, "sova", [500, 500, null, null, null, null]],
    [1, 0, "jett", [10, 10, 110, 10, 210, 10]],
  ],
};

describe("positions", () => {
  it("filters rounds by side, buy and result", () => {
    expect([...roundsInScope(data, { side: "attacker", buy: "all", result: "all", player: null })]).toEqual([0, 1]);
    expect([...roundsInScope(data, { side: "attacker", buy: "pistol", result: "all", player: null })]).toEqual([0]);
    expect([...roundsInScope(data, { side: "attacker", buy: "all", result: "lost", player: null })]).toEqual([1]);
    expect([...roundsInScope(data, { side: "defender", buy: "all", result: "all", player: null })]).toEqual([2]);
  });

  it("interpolates between steps and drops players who are gone", () => {
    const marks = marksAt(data, data.samples, 500);
    expect(marks.find((m) => m.round === 0 && m.player === 0)).toMatchObject({ x: 50, y: 0 });
    expect(marks.some((m) => m.player === 1)).toBe(true);
    expect(marksAt(data, data.samples, 800).some((m) => m.player === 1)).toBe(false);
    expect(marksAt(data, data.samples, 2000).map((m) => m.x)).toEqual([200, 210]);
  });

  it("ranks spots by rounds and keeps them apart", () => {
    const marks = [
      { round: 0, player: 0, agent: null, x: 50, y: 50 },
      { round: 1, player: 0, agent: null, x: 60, y: 60 },
      { round: 1, player: 1, agent: null, x: 70, y: 70 },
      { round: 2, player: 0, agent: null, x: 150, y: 50 },
      { round: 0, player: 1, agent: null, x: 1050, y: 50 },
      { round: 2, player: 1, agent: null, x: 1060, y: 60 },
    ];
    expect(topSpots(marks, 100)).toEqual([
      { cx: 0, cy: 0, rounds: 2 },
      { cx: 10, cy: 0, rounds: 2 },
    ]);
  });

  it("compare keeps won and lost rounds of the side", () => {
    expect([...roundsInScope(data, { side: "attacker", buy: "all", result: "compare", player: null })]).toEqual([0, 1]);
  });

  it("finds spots used more in won or in lost rounds", () => {
    const at = (round: number, x: number): Mark => ({ round, player: 0, agent: null, x, y: 50 });
    // Won rounds 0-9: 8 of them have a player at x 50. Lost rounds 10-19: 2 of them do; 6 have a player at x 2050.
    const won = [0, 1, 2, 3, 4, 5, 6, 7].map((r) => at(r, 50));
    const lost = [at(10, 50), at(11, 50), ...[12, 13, 14, 15, 16, 17].map((r) => at(r, 2050))];
    const found = differences(won, lost, 10, 10, 100);
    expect(found).toHaveLength(2);
    // Equal gaps; 0 of 10 against 6 of 10 is the stronger evidence (z -2.93 against 2.68), so it comes first.
    expect(found[0]).toMatchObject({ cx: 20, won: 0, lost: 6 });
    expect(found[0]?.gap).toBeCloseTo(-0.6);
    expect(found[0]?.z).toBeCloseTo(-2.93, 2);
    expect(found[1]).toMatchObject({ cx: 0, won: 8, lost: 2 });
    expect(found[1]?.gap).toBeCloseTo(0.6);
  });

  it("drops gaps that small samples explain", () => {
    expect(twoProportionZ(8, 10, 2, 10)).toBeCloseTo(2.68, 2);
    const at = (round: number, x: number): Mark => ({ round, player: 0, agent: null, x, y: 50 });
    const won = [0, 1, 2].map((r) => at(r, 50));
    const lost = [at(100, 50)];
    // 3 of 12 won rounds (25%) against 1 of 12 lost rounds (8%): gap 17 points, z 1.08.
    expect(differences(won, lost, 12, 12, 100)).toEqual([]);
  });

  it("needs enough rounds on both sides", () => {
    const m: Mark = { round: 0, player: 0, agent: null, x: 0, y: 0 };
    expect(differences([m], [], 4, 10, 100)).toEqual([]);
  });
});

describe("positions between samples", () => {
  // Floor: a corridor down x=0, across y=2 and back up x=2 (1 m squares); x=1, y<2 is wall.
  const open = new Set(["0,0", "0,1", "0,2", "1,2", "2,2", "2,1", "2,0"]);
  const floor = { cellCm: 100, has: (cx: number, cy: number) => open.has(`${cx},${cy}`) };
  const data = {
    start_ms: 0, step_ms: 1000, steps: 2, rounds: [], players: [], team_id: "t", map: "m",
    geometry: { bounds: null, footprint_cell_cm: 100, footprint: [] }, sample_columns: [], samples: [],
  } as unknown as PositionsData;
  const samples = [[0, 0, null, [50, 50, 250, 50]]] as unknown as PositionSample[];

  it("walks round a wall instead of through it, and remembers the route", () => {
    const cache: RouteCache = new Map();
    const [mid] = marksAt(data, samples, 500, floor, cache);
    expect(floor.has(Math.floor(mid!.x / 100), Math.floor(mid!.y / 100))).toBe(true);
    expect(cache.size).toBe(1);
    expect(marksAt(data, samples, 1000, floor, cache)[0]).toMatchObject({ x: 250, y: 50 });
  });

  it("joins samples in a straight line without a floor", () => {
    expect(marksAt(data, samples, 500)[0]).toMatchObject({ x: 150, y: 50 });
  });
});
