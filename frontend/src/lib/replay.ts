import { boundsFrom } from "./geometry";
import { floorOf, routeBetween, timeAlong, type Floor } from "./walk";
import type { Bounds, ReplayData } from "./types";

export interface Keyframe {
  t: number;
  x: number;
  y: number;
  /** An event position (cast or kill) rather than a movement sample; never filtered out. */
  exact?: boolean;
  /** A corner of the route walked between two recorded positions, not itself recorded. */
  routed?: boolean;
}

/** Movement samples further outside the map than this are tracking errors. */
const BOUNDS_MARGIN_CM = 500;
/** A sample that jumps this far away and straight back within SPIKE_WINDOW_MS is a tracking error. */
const SPIKE_CM = 1500;
const RETURN_CM = 600;
const SPIKE_WINDOW_MS = 3000;

function distance(a: Keyframe, b: Keyframe): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Drop movement samples outside the map and one-sample jumps that return to where they came from. */
export function cleanKeys(keys: Keyframe[], bounds: Bounds | null): Keyframe[] {
  const inside = bounds
    ? keys.filter(
        (k) =>
          k.exact ||
          (k.x >= bounds.min_x - BOUNDS_MARGIN_CM && k.x <= bounds.max_x + BOUNDS_MARGIN_CM &&
            k.y >= bounds.min_y - BOUNDS_MARGIN_CM && k.y <= bounds.max_y + BOUNDS_MARGIN_CM),
      )
    : keys;
  return inside.filter((k, i) => {
    const before = inside[i - 1];
    const after = inside[i + 1];
    if (k.exact || !before || !after || after.t - before.t > SPIKE_WINDOW_MS) return true;
    return !(distance(before, k) > SPIKE_CM && distance(k, after) > SPIKE_CM && distance(before, after) < RETURN_CM);
  });
}

export interface Timeline {
  id: string;
  /** Known positions in time order: movement snapshots plus the exact spots of the player's casts and kills. */
  keys: Keyframe[];
  /** Health samples in time order: snapshots plus the health left after each hit. */
  health: { t: number; hp: number }[];
  /** Times the player was dead, as [died, came back or null]. */
  dead: [number, number | null][];
  /** When the player died for the last time, or null if they lived to the end. */
  deathT: number | null;
}

/** A death to draw: who, when, where, and how. */
export interface Death {
  t: number;
  victim: string;
  killer: string | null;
  kind: "kill" | "team" | "self";
}

/** How long a cast stays marked where the player used it; where utility landed is not in the data. */
export const CAST_SHOW_MS = 3500;

/** Start of playback: just before the barriers drop, not the whole buy phase. */
export const REPLAY_START_MS = -5000;

export function buildTimelines(d: ReplayData): Map<string, Timeline> {
  const lines = new Map<string, Timeline>();
  const get = (id: string) => {
    let line = lines.get(id);
    if (!line) {
      line = { id, keys: [], health: [], dead: [], deathT: null };
      lines.set(id, line);
    }
    return line;
  };
  for (const p of d.players) get(p.player_id);

  for (const k of d.kills) {
    if (k.victim_x !== null && k.victim_y !== null) get(k.victim_id).keys.push({ t: k.t_ms, x: k.victim_x, y: k.victim_y, exact: true });
    if (k.killer_x !== null && k.killer_y !== null) get(k.killer_id).keys.push({ t: k.t_ms, x: k.killer_x, y: k.killer_y, exact: true });
  }
  for (const c of d.casts) get(c.player_id).keys.push({ t: c.t_ms, x: c.x, y: c.y, exact: true });

  // When each player was dead. Recorded deaths and revives are exact; older data only has the kills.
  for (const death of roundDeaths(d)) {
    const line = get(death.victim);
    if (line.dead.some(([from, to]) => death.t >= from && (to === null || death.t < to))) continue;
    const back = (d.track?.revives ?? [])
      .filter(([t, i]) => d.track?.players[i] === death.victim && t > death.t)
      .map(([t]) => t)
      .sort((a, b) => a - b)[0];
    line.dead.push([death.t, back ?? null]);
  }

  const track = d.track;
  if (track) {
    for (const frame of track.frames) {
      const t = frame[0];
      if (typeof t !== "number") continue;
      track.players.forEach((id, i) => {
        const x = frame[1 + i * 3];
        const y = frame[2 + i * 3];
        const hp = frame[3 + i * 3];
        if (typeof hp === "number" && hp >= 0) get(id).health.push({ t, hp });
        if (typeof x === "number" && typeof y === "number" && typeof hp === "number" && hp >= 0) get(id).keys.push({ t, x, y });
      });
    }
    // Each hit gives the victim's health at that moment and where both players stood.
    for (const [t, a, v, , hp, , , , ax, ay, vx, vy] of track.damage) {
      const attacker = track.players[a];
      const victim = track.players[v];
      if (victim && typeof hp === "number") get(victim).health.push({ t, hp: Math.max(0, hp) });
      if (victim && typeof vx === "number" && typeof vy === "number") get(victim).keys.push({ t, x: vx, y: vy, exact: true });
      if (attacker && a !== v && typeof ax === "number" && typeof ay === "number") get(attacker).keys.push({ t, x: ax, y: ay, exact: true });
    }
    // Older data without recorded deaths: a death without a kill (spike, fall) is the first snapshot with health -1.
    if (track.deaths === undefined) {
      track.players.forEach((id, i) => {
        const line = get(id);
        if (line.dead.length) return;
        const frame = track.frames.find((f) => f[3 + i * 3] === -1);
        if (frame && typeof frame[0] === "number") line.dead.push([frame[0], null]);
      });
    }
  }

  const bounds = boundsFrom(d.geometry.bounds, d.geometry.footprint, d.geometry.footprint_cell_cm);
  const floor = floorOf(d.geometry);
  for (const line of lines.values()) {
    line.dead.sort((a, b) => a[0] - b[0]);
    const last = line.dead[line.dead.length - 1];
    line.deathT = last && last[1] === null ? last[0] : null;
    // While dead a player has no position of their own; keep the spot where they fell.
    line.keys = cleanKeys(line.keys.sort((a, b) => a.t - b.t), bounds).filter(
      (k) => !line.dead.some(([from, to]) => k.t > from && (to === null || k.t < to)),
    );
    line.keys = walkAround(line.keys, line.dead, floor);
    line.health.sort((a, b) => a.t - b.t);
  }
  return lines;
}

/**
 * Between consecutive known positions, add the corners of the route over open floor
 * wherever a straight line would cross a wall. Positions either side of a death are
 * not joined: the player was not walking then.
 */
export function walkAround(keys: Keyframe[], dead: [number, number | null][], floor: Floor | null): Keyframe[] {
  if (!floor || keys.length < 2) return keys;
  const out: Keyframe[] = [keys[0] as Keyframe];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1] as Keyframe;
    const b = keys[i] as Keyframe;
    const apart = dead.some(([from]) => from >= a.t && from < b.t);
    if (!apart && b.t > a.t) {
      const corners = routeBetween(floor, a, b);
      const times = timeAlong(a, a.t, corners, b, b.t);
      corners.forEach((c, j) => out.push({ t: times[j] as number, x: c.x, y: c.y, routed: true }));
    }
    out.push(b);
  }
  return out;
}

/**
 * Every death in the round, in time order. Recorded deaths include self-kills and team
 * kills; for data without them, the kills are all there is.
 */
export function roundDeaths(d: ReplayData): Death[] {
  const track = d.track;
  if (track?.deaths) {
    return track.deaths
      .filter(([, v]) => track.players[v] !== undefined)
      .map(([t, v, k, kind]) => ({ t, victim: track.players[v] as string, killer: k === null ? null : (track.players[k] ?? null), kind }))
      .sort((a, b) => a.t - b.t);
  }
  return d.kills.map((k) => ({ t: k.t_ms, victim: k.victim_id, killer: k.killer_id, kind: "kill" as const })).sort((a, b) => a.t - b.t);
}

/** The time the player fell if they are dead at t, else null. */
export function diedAt(line: Timeline, t: number): number | null {
  const span = line.dead.find(([from, to]) => t >= from && (to === null || t < to));
  return span ? span[0] : null;
}

/** Index of the last element whose t is at or before `t`, or -1. */
function lastAtOrBefore<T extends { t: number }>(items: T[], t: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((items[mid] as T).t <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Position at time t, interpolated between known positions; a dead player stays where they fell. */
export function positionAt(line: Timeline, t: number): { x: number; y: number } | null {
  const keys = line.keys;
  if (!keys.length) return null;
  const at = diedAt(line, t) ?? t;
  const i = lastAtOrBefore(keys, at);
  if (i < 0) return { x: (keys[0] as Keyframe).x, y: (keys[0] as Keyframe).y };
  const a = keys[i] as Keyframe;
  const b = keys[i + 1];
  if (!b || b.t === a.t) return { x: a.x, y: a.y };
  const share = (at - a.t) / (b.t - a.t);
  return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
}

export function isAlive(line: Timeline, t: number): boolean {
  return diedAt(line, t) === null;
}

/**
 * Health at time t: 0 while dead, otherwise the latest snapshot or hit. A living player
 * shows at least 1, because reported health can touch 0 during a burst they survive.
 */
export function healthAt(line: Timeline, t: number): number {
  if (!isAlive(line, t)) return 0;
  const i = lastAtOrBefore(line.health, t);
  const hp = i >= 0 ? (line.health[i] as { hp: number }).hp : 100;
  return Math.max(1, Math.min(100, hp));
}

/** Recent path of a player as SVG-ready game coordinates, newest last. */
export function trailAt(line: Timeline, t: number, spanMs = 3000, stepMs = 250): Keyframe[] {
  const end = diedAt(line, t) ?? t;
  const points: Keyframe[] = [];
  for (let s = end - spanMs; s <= end; s += stepMs) {
    const p = positionAt(line, s);
    if (p) points.push({ t: s, ...p });
  }
  return points;
}

/** Round clock as m:ss from the end of the buy phase; negative times are the buy phase. */
export function roundClock(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const total = Math.floor(Math.abs(ms) / 1000);
  return `${sign}${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Short agent label for a player marker: the first two letters, as in team sheets. */
export function agentTag(agent: string | null): string {
  const clean = (agent ?? "").replace(/[^a-z]/gi, "");
  return clean ? clean.slice(0, 2).toUpperCase() : "??";
}
