import type { PositionsData, PositionSample, Side } from "./types";
import { routeBetween, timeAlong, type Floor } from "./walk";

export interface PositionFilter {
  side: Side;
  buy: "all" | "pistol" | "eco" | "half" | "full";
  /** "compare" shows won and lost rounds side by side. */
  result: "all" | "won" | "lost" | "compare";
  player: number | null;
}

export interface Mark {
  round: number;
  player: number;
  agent: string | null;
  x: number;
  y: number;
}

export interface Spot {
  cx: number;
  cy: number;
  /** Rounds in scope where at least one player stood within the spot at this moment. */
  rounds: number;
}

export function roundsInScope(data: PositionsData, f: PositionFilter): Set<number> {
  const keep = new Set<number>();
  data.rounds.forEach((r, i) => {
    if (r.side !== f.side) return;
    if (f.buy !== "all" && r.buy !== f.buy) return;
    if (f.result === "won" && !r.won) return;
    if (f.result === "lost" && r.won) return;
    // "compare" keeps both; the page splits them.
    keep.add(i);
  });
  return keep;
}

/** Routes between two samples, worked out once: corner points and the share of the step at each. */
export type RouteCache = Map<string, { points: { x: number; y: number }[]; at: number[] }>;

/**
 * Positions at time t, between the two nearest sampled steps: in a straight line, or
 * along open floor where the straight line would cross a wall.
 */
export function marksAt(data: PositionsData, samples: PositionSample[], t: number, floor: Floor | null = null, cache?: RouteCache): Mark[] {
  const at = (t - data.start_ms) / data.step_ms;
  const i0 = Math.max(0, Math.min(data.steps - 1, Math.floor(at)));
  const i1 = Math.min(data.steps - 1, i0 + 1);
  const share = Math.max(0, Math.min(1, at - i0));
  const out: Mark[] = [];
  samples.forEach(([round, player, agent, coords], si) => {
    const x0 = coords[i0 * 2];
    const y0 = coords[i0 * 2 + 1];
    if (x0 === null || x0 === undefined || y0 === null || y0 === undefined) return;
    const x1 = coords[i1 * 2];
    const y1 = coords[i1 * 2 + 1];
    if (x1 === null || x1 === undefined || y1 === null || y1 === undefined) {
      if (share <= 0.5) out.push({ round, player, agent, x: x0, y: y0 });
      return;
    }
    const a = { x: x0, y: y0 };
    const b = { x: x1, y: y1 };
    let route = cache?.get(`${si}:${i0}`);
    if (!route && floor && i1 > i0) {
      const points = routeBetween(floor, a, b);
      route = { points, at: timeAlong(a, 0, points, b, 1) };
      cache?.set(`${si}:${i0}`, route);
    }
    const stops = route && route.points.length ? [a, ...route.points, b] : [a, b];
    const shares = route && route.points.length ? [0, ...route.at, 1] : [0, 1];
    let k = 0;
    while (k < shares.length - 2 && (shares[k + 1] as number) < share) k++;
    const from = stops[k] as { x: number; y: number };
    const to = stops[k + 1] as { x: number; y: number };
    const span = (shares[k + 1] as number) - (shares[k] as number);
    const f = span > 0 ? (share - (shares[k] as number)) / span : 0;
    out.push({ round, player, agent, x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f });
  });
  return out;
}

/**
 * The most used spots at this moment: cells ranked by the number of rounds with a
 * player in them, each spot at least two cells away from a better one.
 */
export function topSpots(marks: Mark[], cellCm: number, limit = 3): Spot[] {
  const cells = new Map<string, { cx: number; cy: number; rounds: Set<number> }>();
  for (const m of marks) {
    const cx = Math.floor(m.x / cellCm);
    const cy = Math.floor(m.y / cellCm);
    const key = `${cx},${cy}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { cx, cy, rounds: new Set() }));
    cell.rounds.add(m.round);
  }
  const ranked = [...cells.values()].sort((a, b) => b.rounds.size - a.rounds.size || a.cx - b.cx || a.cy - b.cy);
  const spots: Spot[] = [];
  for (const c of ranked) {
    if (c.rounds.size < 2) break;
    if (spots.some((s) => Math.abs(s.cx - c.cx) <= 2 && Math.abs(s.cy - c.cy) <= 2)) continue;
    spots.push({ cx: c.cx, cy: c.cy, rounds: c.rounds.size });
    if (spots.length === limit) break;
  }
  return spots;
}

export interface Difference {
  cx: number;
  cy: number;
  won: number;
  wonTotal: number;
  lost: number;
  lostTotal: number;
  /** Share of won rounds with a player in the spot minus the share of lost rounds. */
  gap: number;
  /** Two-proportion z statistic for the gap. */
  z: number;
}

export const MIN_COMPARE_ROUNDS = 5;
export const MIN_GAP = 0.15;
/** Two-sided 5% level. */
export const MIN_Z = 1.96;

/** z statistic for the difference between two proportions, pooled standard error. */
export function twoProportionZ(a: number, n: number, b: number, m: number): number {
  const pooled = (a + b) / (n + m);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n + 1 / m));
  return se > 0 ? (a / n - b / m) / se : 0;
}

/**
 * Spots whose use differs most between won and lost rounds at this moment.
 * Each round counts once per spot. A spot needs a gap of at least MIN_GAP,
 * three rounds on the side it favours and a two-proportion z of at least MIN_Z.
 * Spots are kept two cells apart, strongest evidence first.
 */
export function differences(won: Mark[], lost: Mark[], wonTotal: number, lostTotal: number, cellCm: number, limit = 4): Difference[] {
  if (wonTotal < MIN_COMPARE_ROUNDS || lostTotal < MIN_COMPARE_ROUNDS) return [];
  const cells = new Map<string, { cx: number; cy: number; won: Set<number>; lost: Set<number> }>();
  const add = (marks: Mark[], key: "won" | "lost") => {
    for (const m of marks) {
      const cx = Math.floor(m.x / cellCm);
      const cy = Math.floor(m.y / cellCm);
      const id = `${cx},${cy}`;
      let cell = cells.get(id);
      if (!cell) cells.set(id, (cell = { cx, cy, won: new Set(), lost: new Set() }));
      cell[key].add(m.round);
    }
  };
  add(won, "won");
  add(lost, "lost");
  const ranked = [...cells.values()]
    .map((c) => ({
      cx: c.cx,
      cy: c.cy,
      won: c.won.size,
      wonTotal,
      lost: c.lost.size,
      lostTotal,
      gap: c.won.size / wonTotal - c.lost.size / lostTotal,
      z: twoProportionZ(c.won.size, wonTotal, c.lost.size, lostTotal),
    }))
    .filter((d) => Math.abs(d.gap) >= MIN_GAP && (d.gap > 0 ? d.won : d.lost) >= 3 && Math.abs(d.z) >= MIN_Z)
    .sort((a, b) => Math.abs(b.z) - Math.abs(a.z) || a.cx - b.cx || a.cy - b.cy);
  const out: Difference[] = [];
  for (const d of ranked) {
    if (out.some((o) => Math.abs(o.cx - d.cx) <= 2 && Math.abs(o.cy - d.cy) <= 2)) continue;
    out.push(d);
    if (out.length === limit) break;
  }
  return out;
}
