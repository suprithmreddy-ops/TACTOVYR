import { describe, expect, it } from "vitest";
import { cellStats, density, EMPTY_FILTER, filterCasts, filterEngagements, roundsInScope } from "./tactical";
import type { TacticalData } from "./types";

function fixture(): TacticalData {
  return {
    team_id: "1", team_name: "Test", map: "m",
    geometry: { bounds: null, footprint_cell_cm: 400, footprint: [] },
    rounds: [
      { series_id: "s1", game_id: "g1", round_no: 1, side: "attacker", won: true, buy: "pistol", split: "discovery", date: "2030-01-01" },
      { series_id: "s1", game_id: "g1", round_no: 2, side: "attacker", won: false, buy: "full", split: "discovery", date: "2030-01-01" },
      { series_id: "s1", game_id: "g1", round_no: 13, side: "defender", won: true, buy: "full", split: "discovery", date: "2030-01-01" },
    ],
    players: [{ id: "p1", name: "A", agents: ["omen"] }, { id: "p2", name: "B", agents: ["sova"] }],
    abilities: [
      { ability: "dark-cover", agent: "omen", category: "smoke" },
      { ability: "recon-bolt", agent: "sova", category: "recon" },
    ],
    weapons: ["vandal"],
    casts: [
      [0, 0, 0, 5000, 100, 100, 0, 0],
      [0, 0, 0, 6000, 150, 120, 0, 0],
      [1, 1, 1, -20000, 900, 100, 0, 0],
      [2, 0, 0, 40000, 100, 100, 0, 0],
    ],
    casts_truncated: false,
    engagements: [[0, 0, 1, 1, 0, 9000, 0, 0], [2, 1, 0, 0, 0, 30000, 0, 0]],
    engagements_truncated: false,
    patterns: [], pattern_cell_cm: 800, pattern_min_frequency: 0.35,
    phases: { setup: [-60000, 0], opening: [0, 25000], late: [25000, null] },
    pattern_window: [-60000, 25000],
    coverage: { series: 1, rounds: 3, first_match: null, last_match: null, casts: 4, supplement: 4, low_rate: 0, no_position: 0 },
  };
}

describe("filterCasts", () => {
  const data = fixture();
  it("filters by side, phase, player, agent, category and ability", () => {
    expect(filterCasts(data, EMPTY_FILTER)).toHaveLength(4);
    expect(filterCasts(data, { ...EMPTY_FILTER, side: "defender" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, phase: "setup" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, phase: "opening" })).toHaveLength(2);
    expect(filterCasts(data, { ...EMPTY_FILTER, phase: "late" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, player: 1 })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, agent: "omen" })).toHaveLength(3);
    expect(filterCasts(data, { ...EMPTY_FILTER, category: "recon" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, ability: "dark-cover", side: "attacker" })).toHaveLength(2);
  });
  it("filters duels by side and phase", () => {
    expect(filterEngagements(data, { ...EMPTY_FILTER, side: "attacker" })).toHaveLength(1);
    expect(filterEngagements(data, { ...EMPTY_FILTER, phase: "late" })).toHaveLength(1);
  });
});

describe("density and cellStats", () => {
  const data = fixture();
  it("counts casts and distinct rounds per cell", () => {
    const cells = density(filterCasts(data, EMPTY_FILTER), 400);
    const origin = cells.find((c) => c.cx === 0 && c.cy === 0);
    expect(origin).toEqual({ cx: 0, cy: 0, casts: 3, rounds: 2 });
  });
  it("uses the side's rounds as the denominator", () => {
    const casts = filterCasts(data, { ...EMPTY_FILTER, side: "attacker", ability: "dark-cover" });
    const stats = cellStats(data, casts, [0, 0], 800, { ...EMPTY_FILTER, side: "attacker" });
    expect(stats).toEqual({ roundsWith: 1, roundsInScope: 2, frequency: 0.5, winRateWith: 1, winRateWithout: 0, roundsWithout: 1 });
  });
  it("reports no rate when there are no rounds", () => {
    const empty = { ...fixture(), rounds: [] };
    expect(cellStats(empty, [], [0, 0], 800, EMPTY_FILTER).frequency).toBeNull();
  });
  it("applies match and date filters to rounds, casts and denominators", () => {
    const data = fixture();
    data.rounds[2] = { ...data.rounds[2]!, series_id: "s2", date: "2030-03-01" };
    expect(filterCasts(data, { ...EMPTY_FILTER, series: "s2" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, dateFrom: "2030-02-01" })).toHaveLength(1);
    expect(filterCasts(data, { ...EMPTY_FILTER, dateTo: "2030-01-31" })).toHaveLength(3);
    expect(cellStats(data, filterCasts(data, EMPTY_FILTER), [0, 0], 800, { ...EMPTY_FILTER, series: "s1" }).roundsInScope).toBe(2);
  });

  it("filters by round type and counts only rounds of that type in scope", () => {
    const data = fixture();
    expect(filterCasts(data, { ...EMPTY_FILTER, buy: "pistol" })).toHaveLength(2);
    expect(filterCasts(data, { ...EMPTY_FILTER, buy: "full" })).toHaveLength(2);
    expect(filterCasts(data, { ...EMPTY_FILTER, buy: "eco" })).toHaveLength(0);
    expect(filterEngagements(data, { ...EMPTY_FILTER, buy: "pistol" })).toHaveLength(1);
    expect(roundsInScope(data, { ...EMPTY_FILTER, buy: "full" })).toEqual([1, 2]);
    expect(roundsInScope(data, { ...EMPTY_FILTER, side: "attacker", buy: "pistol" })).toEqual([0]);
  });
});
