import type { Geometry } from "../lib/types";

/**
 * Plain geometry for the 3D views, kept free of WebGL so it can be tested.
 *
 * World units are metres: game x becomes world x, game y becomes world -z, and
 * world y is height. Seen from above with the default camera, north stays up,
 * as on the 2D maps.
 */

export const CM_PER_UNIT = 100;

export function toWorld(x: number, y: number, height = 0): [number, number, number] {
  return [x / CM_PER_UNIT, height, -y / CM_PER_UNIT];
}

export interface MapCells {
  /** Edge length of one cell in world units. */
  size: number;
  /** Cells players have stood on, as [cx, cy] in footprint cells. */
  floor: [number, number][];
  /** Empty cells that touch the floor: the walls of the model. */
  walls: [number, number][];
  /** World-space centre and the larger of the map's two spans. */
  center: [number, number, number];
  span: number;
}

/** Footprint cells far outside the map's bounds are tracking errors and are left out. */
export function mapCells(geometry: Geometry): MapCells | null {
  const cell = geometry.footprint_cell_cm;
  const b = geometry.bounds;
  if (!b || geometry.footprint.length === 0) return null;
  const inside = ([cx, cy]: [number, number]) =>
    cx * cell >= b.min_x - cell && cx * cell <= b.max_x && cy * cell >= b.min_y - cell && cy * cell <= b.max_y;
  const floor = geometry.footprint.filter(inside);
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  const taken = new Set(floor.map(([cx, cy]) => key(cx, cy)));
  const walls = new Map<string, [number, number]>();
  for (const [cx, cy] of floor) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const k = key(cx + dx, cy + dy);
        if (!taken.has(k) && !walls.has(k)) walls.set(k, [cx + dx, cy + dy]);
      }
    }
  }
  return {
    size: cell / CM_PER_UNIT,
    floor,
    walls: [...walls.values()],
    center: toWorld((b.min_x + b.max_x) / 2, (b.min_y + b.max_y) / 2),
    span: Math.max(b.max_x - b.min_x, b.max_y - b.min_y) / CM_PER_UNIT,
  };
}

/** Centre of footprint cell (cx, cy) in world units, at the given height. */
export function cellCenter(cx: number, cy: number, cellCm: number, height = 0): [number, number, number] {
  return toWorld((cx + 0.5) * cellCm, (cy + 0.5) * cellCm, height);
}

/**
 * Height of a moment in the time tower. The scale follows the map's size so a 100-second
 * round stands about TOWER_SHARE of the map's width tall on small and large maps alike.
 */
export const TOWER_SHARE = 0.55;
export const TOWER_BASE = 1.6;

export function towerHeight(ms: number, span: number): number {
  return TOWER_BASE + (Math.max(0, ms) / 100000) * span * TOWER_SHARE;
}

/**
 * Share of rounds with at least one player in each square. Squares reached in fewer than
 * minRounds rounds are left out, as the 2D spot ranking does.
 */
export function roundShares(points: { x: number; y: number; round: number }[], cellCm: number, total: number, minRounds = 2) {
  const cells = new Map<string, { cx: number; cy: number; rounds: Set<number> }>();
  for (const p of points) {
    const cx = Math.floor(p.x / cellCm);
    const cy = Math.floor(p.y / cellCm);
    const k = `${cx},${cy}`;
    let cell = cells.get(k);
    if (!cell) cells.set(k, (cell = { cx, cy, rounds: new Set() }));
    cell.rounds.add(p.round);
  }
  return [...cells.values()]
    .filter((c) => c.rounds.size >= minRounds)
    .map((c) => ({ cx: c.cx, cy: c.cy, rounds: c.rounds.size, value: c.rounds.size / Math.max(1, total) }))
    .sort((a, b) => b.rounds - a.rounds || a.cx - b.cx || a.cy - b.cy);
}

/** Camera position for a view from azimuth `az` and elevation `el` (radians), `distance` spans away. */
export function orbitPosition(center: [number, number, number], span: number, az: number, el: number, distance: number): [number, number, number] {
  const r = span * distance;
  return [center[0] + Math.sin(az) * Math.cos(el) * r, center[1] + Math.sin(el) * r, center[2] + Math.cos(az) * Math.cos(el) * r];
}

/** WebGL is needed for every 3D view; without it the pages stay in 2D. */
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export type SideCode = 0 | 1 | 2;
export const NOBODY: SideCode = 0;
export const ATTACK: SideCode = 1;
export const DEFEND: SideCode = 2;

/**
 * For each floor cell, the side of the nearest living player within reach (game centimetres),
 * or NOBODY when no one is that close. It shows who is nearer to each part of the map, not who
 * controls it in the game's sense.
 */
export function nearestSide(
  cells: [number, number][],
  cellCm: number,
  players: { x: number; y: number; side: SideCode }[],
  reachCm: number,
): Uint8Array {
  const out = new Uint8Array(cells.length);
  if (!players.length) return out;
  const reach2 = reachCm * reachCm;
  cells.forEach(([cx, cy], i) => {
    const x = (cx + 0.5) * cellCm;
    const y = (cy + 0.5) * cellCm;
    let best = reach2;
    let side: SideCode = NOBODY;
    for (const p of players) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < best) {
        best = d;
        side = p.side;
      }
    }
    out[i] = side;
  });
  return out;
}

/** Points along a raised arc between two world points, for a shot from killer to victim. */
export function arcPoints(a: [number, number, number], b: [number, number, number], steps = 24): [number, number, number][] {
  const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const lift = Math.max(1.5, dist * 0.18);
  const out: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + Math.sin(Math.PI * f) * lift, a[2] + (b[2] - a[2]) * f]);
  }
  return out;
}

/**
 * How sheltered each floor cell is: the share of its eight neighbours that are walls. Floor next
 * to walls is drawn a little darker, as light would be in a real room.
 */
export function shelter(floor: [number, number][], walls: [number, number][]): Float32Array {
  const wall = new Set(walls.map(([cx, cy]) => `${cx},${cy}`));
  const out = new Float32Array(floor.length);
  floor.forEach(([cx, cy], i) => {
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && wall.has(`${cx + dx},${cy + dy}`)) n++;
    out[i] = n / 8;
  });
  return out;
}

/**
 * Camera azimuth looking from behind one side's start toward the other's, in the same
 * convention as orbitPosition: the camera sits on the `from` side of the map.
 */
export function viewFrom(from: { x: number; y: number }, toward: { x: number; y: number }): number {
  const [fx, , fz] = toWorld(from.x, from.y);
  const [tx, , tz] = toWorld(toward.x, toward.y);
  return Math.atan2(fx - tx, fz - tz);
}

/** Move `current` toward `target`, covering most of the gap in about `tauMs` milliseconds. */
export function ease(current: number, target: number, dtMs: number, tauMs = 90): number {
  if (tauMs <= 0) return target;
  const next = current + (target - current) * (1 - Math.exp(-dtMs / tauMs));
  return Math.abs(next - target) < 1e-3 ? target : next;
}
