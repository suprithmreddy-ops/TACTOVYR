import type { Geometry } from "./types";

/**
 * Movement between two recorded positions along open floor.
 *
 * Positions are recorded every second or so, sometimes much less often. A straight
 * line between two of them can cut through walls, so when it would, the player is
 * moved along the shortest route over the floor instead: the same floor squares the
 * map and the 3D model are drawn from. The route is an estimate of where they went;
 * only its two ends are recorded.
 */

export interface Floor {
  cellCm: number;
  has: (cx: number, cy: number) => boolean;
}

type Point = { x: number; y: number };

/** Floor squares more than this far from both ends are not searched, which bounds the work per route. */
const SEARCH_LIMIT = 20000;
/** How far to look for open floor around a recorded position that falls just inside a wall. */
const SNAP_CELLS = 3;

/** The map's floor: cells where players stood, inside the map's bounds, as the 3D model uses. */
export function floorOf(geometry: Geometry): Floor | null {
  const cell = geometry.footprint_cell_cm;
  const b = geometry.bounds;
  if (!b || !geometry.footprint.length) return null;
  const cells = new Set<string>();
  for (const [cx, cy] of geometry.footprint) {
    if (cx * cell >= b.min_x - cell && cx * cell <= b.max_x && cy * cell >= b.min_y - cell && cy * cell <= b.max_y) cells.add(`${cx},${cy}`);
  }
  return { cellCm: cell, has: (cx, cy) => cells.has(`${cx},${cy}`) };
}

function cellAt(floor: Floor, p: Point): [number, number] {
  return [Math.floor(p.x / floor.cellCm), Math.floor(p.y / floor.cellCm)];
}

/** Whether the straight line from a to b stays on floor; the cells of the two ends themselves are not checked. */
export function clearLine(floor: Floor, a: Point, b: Point): boolean {
  const [ax, ay] = cellAt(floor, a);
  const [bx, by] = cellAt(floor, b);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.ceil(length / (floor.cellCm / 4));
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const [cx, cy] = cellAt(floor, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    if ((cx === ax && cy === ay) || (cx === bx && cy === by)) continue;
    if (!floor.has(cx, cy)) return false;
  }
  return true;
}

function nearestFloor(floor: Floor, p: Point): [number, number] | null {
  const [cx, cy] = cellAt(floor, p);
  if (floor.has(cx, cy)) return [cx, cy];
  for (let r = 1; r <= SNAP_CELLS; r++) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !floor.has(cx + dx, cy + dy)) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = [cx + dx, cy + dy];
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/** A small binary heap ordered by cost, for the route search. */
class Heap {
  private items: [number, string][] = [];
  push(cost: number, key: string) {
    const a = this.items;
    a.push([cost, key]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((a[p] as [number, string])[0] <= cost) break;
      [a[p], a[i]] = [a[i] as [number, string], a[p] as [number, string]];
      i = p;
    }
  }
  pop(): string | undefined {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && (a[l] as [number, string])[0] < (a[m] as [number, string])[0]) m = l;
        if (r < a.length && (a[r] as [number, string])[0] < (a[m] as [number, string])[0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i] as [number, string], a[m] as [number, string]];
        i = m;
      }
    }
    return top?.[1];
  }
  get size() {
    return this.items.length;
  }
}

const STEPS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

/**
 * The points to pass through between a and b, without a and b themselves: empty when
 * the straight line is clear, or when no route over the floor connects them.
 */
export function routeBetween(floor: Floor, a: Point, b: Point): Point[] {
  if (clearLine(floor, a, b)) return [];
  const start = nearestFloor(floor, a);
  const goal = nearestFloor(floor, b);
  if (!start || !goal) return [];
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  const goalKey = key(...goal);
  const h = (cx: number, cy: number) => {
    const dx = Math.abs(cx - goal[0]);
    const dy = Math.abs(cy - goal[1]);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const cost = new Map<string, number>([[key(...start), 0]]);
  const from = new Map<string, string>();
  const open = new Heap();
  open.push(h(...start), key(...start));
  let seen = 0;
  let found = false;
  while (open.size) {
    const k = open.pop() as string;
    if (k === goalKey) {
      found = true;
      break;
    }
    if (++seen > SEARCH_LIMIT) return [];
    const [cx, cy] = k.split(",").map(Number) as [number, number];
    const base = cost.get(k) as number;
    for (const [dx, dy, step] of STEPS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!floor.has(nx, ny)) continue;
      // No cutting across a wall corner: a diagonal step needs both squares beside it open.
      if (dx && dy && (!floor.has(cx + dx, cy) || !floor.has(cx, cy + dy))) continue;
      const nk = key(nx, ny);
      const c = base + step;
      if (c < (cost.get(nk) ?? Infinity)) {
        cost.set(nk, c);
        from.set(nk, k);
        open.push(c + h(nx, ny), nk);
      }
    }
  }
  if (!found) return [];
  const cells: Point[] = [];
  for (let k: string | undefined = goalKey; k !== undefined; k = from.get(k)) {
    const [cx, cy] = k.split(",").map(Number) as [number, number];
    cells.push({ x: (cx + 0.5) * floor.cellCm, y: (cy + 0.5) * floor.cellCm });
  }
  cells.reverse();
  // Keep only the corners: from each point, go straight to the furthest point still in clear view.
  const path = [a, ...cells, b];
  const corners: Point[] = [];
  let i = 0;
  while (i < path.length - 1) {
    let j = path.length - 1;
    while (j > i + 1 && !clearLine(floor, path[i] as Point, path[j] as Point)) j--;
    if (j < path.length - 1) corners.push(path[j] as Point);
    i = j;
  }
  return corners;
}

/** Times for the points of a route between (ta, a) and (tb, b), at a steady speed along it. */
export function timeAlong(a: Point, ta: number, points: Point[], b: Point, tb: number): number[] {
  const all = [a, ...points, b];
  const legs = all.slice(1).map((p, i) => Math.hypot(p.x - (all[i] as Point).x, p.y - (all[i] as Point).y));
  const total = legs.reduce((s, l) => s + l, 0);
  if (total <= 0) return points.map(() => ta);
  let walked = 0;
  return points.map((_, i) => {
    walked += legs[i] as number;
    return ta + ((tb - ta) * walked) / total;
  });
}
