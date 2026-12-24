import { cellOf } from "./geometry";
import type { CastTuple, EngagementTuple, Side, TacticalData } from "./types";

export type BuyFilter = "all" | "pistol" | "eco" | "half" | "full";

export interface CastFilter {
  side: Side | "all";
  buy: BuyFilter;
  phase: "all" | "setup" | "opening" | "late";
  player: number | null;
  agent: string | null;
  category: string | null;
  ability: string | null;
  series: string | null;
  dateFrom: string | null;
  dateTo: string | null;
}

export const EMPTY_FILTER: CastFilter = {
  side: "all", buy: "all", phase: "all", player: null, agent: null, category: null, ability: null, series: null, dateFrom: null, dateTo: null,
};

type RoundScope = Pick<CastFilter, "side" | "series" | "dateFrom" | "dateTo"> & Partial<Pick<CastFilter, "buy">>;

/** Whether a round passes the side, round type, match and date filters (dates are ISO yyyy-mm-dd strings). */
export function roundMatches(round: TacticalData["rounds"][number] | undefined, f: RoundScope): boolean {
  if (!round) return false;
  if (f.side !== "all" && round.side !== f.side) return false;
  if (f.buy && f.buy !== "all" && round.buy !== f.buy) return false;
  if (f.series && round.series_id !== f.series) return false;
  if (f.dateFrom && round.date < f.dateFrom) return false;
  if (f.dateTo && round.date > f.dateTo) return false;
  return true;
}

function inPhase(tMs: number, phase: CastFilter["phase"], phases: TacticalData["phases"]): boolean {
  if (phase === "all") return true;
  const bounds = phases[phase];
  if (!bounds) return true;
  const [start, end] = bounds;
  return tMs >= start && (end === null || tMs < end);
}

export function roundsInScope(data: TacticalData, f: RoundScope): number[] {
  return data.rounds.flatMap((round, index) => (roundMatches(round, f) ? [index] : []));
}

export function filterCasts(data: TacticalData, f: CastFilter): CastTuple[] {
  return data.casts.filter((c) => {
    const ability = data.abilities[c[2]];
    if (!ability || !roundMatches(data.rounds[c[0]], f)) return false;
    if (f.player !== null && c[1] !== f.player) return false;
    if (f.agent && ability.agent !== f.agent) return false;
    if (f.category && ability.category !== f.category) return false;
    if (f.ability && ability.ability !== f.ability) return false;
    return inPhase(c[3], f.phase, data.phases);
  });
}

export function filterEngagements(data: TacticalData, f: CastFilter): EngagementTuple[] {
  return data.engagements.filter((e) => {
    if (!roundMatches(data.rounds[e[0]], f)) return false;
    if (f.player !== null && e[1] !== f.player) return false;
    return inPhase(e[5], f.phase, data.phases);
  });
}

export interface DensityCell {
  cx: number;
  cy: number;
  casts: number;
  rounds: number;
}

/** Casts and distinct rounds per grid cell. */
export function density(casts: CastTuple[], cellCm: number): DensityCell[] {
  const cells = new Map<string, { cx: number; cy: number; casts: number; rounds: Set<number> }>();
  for (const c of casts) {
    const [cx, cy] = cellOf(c[4], c[5], cellCm);
    const key = `${cx},${cy}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { cx, cy, casts: 0, rounds: new Set() };
      cells.set(key, cell);
    }
    cell.casts += 1;
    cell.rounds.add(c[0]);
  }
  return [...cells.values()].map(({ cx, cy, casts: n, rounds }) => ({ cx, cy, casts: n, rounds: rounds.size }));
}

export interface CellStats {
  roundsWith: number;
  roundsInScope: number;
  frequency: number | null;
  winRateWith: number | null;
  winRateWithout: number | null;
  roundsWithout: number;
}

/** Round frequency of the filtered casts in one cell, with the win rate when present and absent. */
export function cellStats(data: TacticalData, casts: CastTuple[], cell: [number, number], cellCm: number,
  scopeFilter: RoundScope): CellStats {
  const scope = roundsInScope(data, scopeFilter);
  const present = new Set<number>();
  for (const c of casts) {
    const [cx, cy] = cellOf(c[4], c[5], cellCm);
    if (cx === cell[0] && cy === cell[1]) present.add(c[0]);
  }
  let winsWith = 0;
  let winsWithout = 0;
  for (const index of scope) {
    const won = data.rounds[index]?.won ?? false;
    if (present.has(index)) winsWith += won ? 1 : 0;
    else winsWithout += won ? 1 : 0;
  }
  const roundsWith = scope.filter((i) => present.has(i)).length;
  const roundsWithout = scope.length - roundsWith;
  return {
    roundsWith,
    roundsInScope: scope.length,
    frequency: scope.length ? roundsWith / scope.length : null,
    winRateWith: roundsWith ? winsWith / roundsWith : null,
    winRateWithout: roundsWithout ? winsWithout / roundsWithout : null,
    roundsWithout,
  };
}
