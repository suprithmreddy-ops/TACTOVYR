import { describe, expect, it } from "vitest";
import { agentTag, buildTimelines, cleanKeys, healthAt, isAlive, positionAt, roundClock, roundDeaths, trailAt } from "./replay";
import type { ReplayData } from "./types";

function round(): ReplayData {
  return {
    game_id: "g", round_no: 3, series_id: "s", attacker_team_id: "A", defender_team_id: "B", winner_team_id: "A",
    win_type: "opponentEliminated", duration_ms: 20000, map: "m", game_number: 1, date: "2030-01-01", event: "e",
    split: "discovery", attacker_name: "Alpha", defender_name: "Beta", score_attacker: 1, score_defender: 1,
    geometry: { bounds: null, footprint_cell_cm: 200, footprint: [] },
    players: [
      { player_id: "a", player_name: "Ace", team_id: "A", side: "attacker", agent: "kay/o", main_weapon: "vandal", armor: "heavy", loadout: 4000 },
      { player_id: "b", player_name: "Bo", team_id: "B", side: "defender", agent: null, main_weapon: "phantom", armor: "heavy", loadout: 4000 },
    ],
    track: {
      players: ["a", "b"],
      frames: [
        [0, 0, 0, 100, 1000, 0, 100],
        [2000, 200, 0, 100, 1000, 0, 60],
        [4000, 400, null, 100, 1000, 0, -1],
      ],
      damage: [[2500, 0, 1]],
      spike: [],
    },
    casts: [{ player_id: "a", ability: "flash-drive", category: "flash", t_ms: 1000, x: 150, y: 50 }],
    kills: [{ killer_id: "a", victim_id: "b", weapon: "vandal", first_kill: true, t_ms: 3000, killer_x: 300, killer_y: 0, victim_x: 990, victim_y: 10 }],
  };
}

describe("replay timelines", () => {
  const lines = buildTimelines(round());
  const a = lines.get("a")!;
  const b = lines.get("b")!;

  it("merges snapshots with exact cast and kill positions", () => {
    expect(a.keys.map((k) => k.t)).toEqual([0, 1000, 2000, 3000]);
    expect(positionAt(a, 1000)).toEqual({ x: 150, y: 50 });
    expect(a.keys.filter((k) => k.exact).map((k) => k.t)).toEqual([1000, 3000]);
    expect(positionAt(a, 500)).toEqual({ x: 75, y: 25 });
    expect(positionAt(a, -3000)).toEqual({ x: 0, y: 0 });
    expect(positionAt(a, 9000)).toEqual({ x: 300, y: 0 });
  });

  it("drops positions with no coordinates", () => {
    expect(a.keys.some((k) => k.t === 4000)).toBe(false);
  });

  it("stops a player where they died", () => {
    expect(b.deathT).toBe(3000);
    expect(isAlive(b, 2999)).toBe(true);
    expect(isAlive(b, 3000)).toBe(false);
    expect(positionAt(b, 3500)).toEqual({ x: 990, y: 10 });
    expect(b.keys.every((k) => k.t <= 3000)).toBe(true);
  });

  it("reads health from snapshots and zero once dead", () => {
    expect(healthAt(b, 1000)).toBe(100);
    expect(healthAt(b, 2100)).toBe(60);
    expect(healthAt(b, 3100)).toBe(0);
  });

  it("finds deaths that have no kill record", () => {
    const d = round();
    d.kills = [];
    expect(buildTimelines(d).get("b")!.deathT).toBe(4000);
  });

  it("draws a trail up to the current time", () => {
    const trail = trailAt(a, 2000, 1000, 500);
    expect(trail.map((p) => p.t)).toEqual([1000, 1500, 2000]);
    expect(trail[trail.length - 1]).toEqual({ t: 2000, x: 200, y: 0 });
  });
});

describe("labels", () => {
  it("formats the round clock", () => {
    expect(roundClock(0)).toBe("0:00");
    expect(roundClock(83_400)).toBe("1:23");
    expect(roundClock(-4200)).toBe("-0:04");
  });

  it("tags agents", () => {
    expect(agentTag("kay/o")).toBe("KA");
    expect(agentTag(null)).toBe("??");
  });
});

describe("cleanKeys", () => {
  const bounds = { min_x: 0, min_y: 0, max_x: 10000, max_y: 10000 };

  it("drops movement samples far outside the map", () => {
    const keys = [{ t: 0, x: 100, y: 100 }, { t: 500, x: 50000, y: 100 }, { t: 1000, x: 200, y: 100 }];
    expect(cleanKeys(keys, bounds).map((k) => k.t)).toEqual([0, 1000]);
  });

  it("drops a one-sample jump that comes straight back", () => {
    const keys = [{ t: 0, x: 1000, y: 1000 }, { t: 500, x: 6000, y: 1000 }, { t: 1000, x: 1100, y: 1000 }];
    expect(cleanKeys(keys, bounds).map((k) => k.t)).toEqual([0, 1000]);
  });

  it("keeps real long moves and every event position", () => {
    const move = [{ t: 0, x: 1000, y: 1000 }, { t: 500, x: 3000, y: 1000 }, { t: 1000, x: 5000, y: 1000 }];
    expect(cleanKeys(move, bounds)).toHaveLength(3);
    const exact = [{ t: 0, x: 1000, y: 1000 }, { t: 500, x: 6000, y: 1000, exact: true }, { t: 1000, x: 1100, y: 1000 }];
    expect(cleanKeys(exact, bounds)).toHaveLength(3);
    expect(cleanKeys([{ t: 0, x: 90000, y: 0, exact: true }], bounds)).toHaveLength(1);
  });
});


/** The same round with deaths, revives and hit details recorded. */
function recorded(): ReplayData {
  const d = round();
  d.track = {
    v: 2,
    players: ["a", "b"],
    frames: [
      [0, 0, 0, 100, 1000, 0, 100],
      [2000, 200, 0, 100, 1000, 0, 100],
      [4000, 400, 0, -1, 1000, 0, -1],
      [7000, 400, 0, -1, 1500, 0, 100],
      [9000, 400, 0, -1, 1600, 0, 100],
    ],
    // b is hit to 74 at 2.1 s, then to 0 in a burst it survives; a hurts itself at 3.5 s.
    damage: [
      [2100, 0, 1, 26, 74, "head", "enemy", "vandal", 210, 0, 1000, 0],
      [2200, 0, 1, 74, 0, "body", "enemy", "vandal", 220, 0, 1000, 0],
      [3500, 0, 0, 8, 92, "leg", "self", "paint-shells", 350, 0, 350, 0],
      [6500, 1, 1, 5, 95, "body", "self", null, null, null, 1400, 0],
    ],
    deaths: [[3000, 1, 0, "kill"], [3800, 0, null, "self"]],
    revives: [[6500, 1]],
    spike: [],
  };
  return d;
}

describe("recorded deaths, revives and hits", () => {
  const d = recorded();
  const lines = buildTimelines(d);
  const a = lines.get("a")!;
  const b = lines.get("b")!;

  it("takes health from each hit at the moment it lands", () => {
    expect(healthAt(b, 2050)).toBe(100);
    expect(healthAt(b, 2100)).toBe(74);
  });

  it("never shows a living player at 0 health", () => {
    expect(healthAt(b, 2500)).toBe(1);
  });

  it("counts a self-kill as a death", () => {
    expect(roundDeaths(d).map((x) => [x.victim, x.kind])).toEqual([["b", "kill"], ["a", "self"]]);
    expect(isAlive(a, 3799)).toBe(true);
    expect(isAlive(a, 3800)).toBe(false);
    expect(a.deathT).toBe(3800);
    expect(healthAt(a, 3700)).toBe(92);
  });

  it("brings a revived player back and keeps them where they fell meanwhile", () => {
    expect(isAlive(b, 3000)).toBe(false);
    expect(isAlive(b, 6499)).toBe(false);
    expect(isAlive(b, 6500)).toBe(true);
    expect(b.dead).toEqual([[3000, 6500]]);
    expect(b.deathT).toBeNull();
    expect(positionAt(b, 5000)).toEqual(positionAt(b, 3000));
    expect(healthAt(b, 6600)).toBe(95);
    expect(positionAt(b, 9000)).toEqual({ x: 1600, y: 0 });
  });

  it("uses where each hit happened as exact positions", () => {
    expect(a.keys.filter((k) => k.exact).map((k) => k.t)).toEqual([1000, 2100, 2200, 3000, 3500]);
    expect(positionAt(a, 2100)).toEqual({ x: 210, y: 0 });
  });
});
