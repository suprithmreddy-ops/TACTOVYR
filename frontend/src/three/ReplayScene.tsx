import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import type { Line2 } from "three/addons/lines/Line2.js";
import { CAST_SHOW_MS, diedAt, healthAt, isAlive, positionAt, REPLAY_START_MS, roundClock, roundDeaths, type Timeline } from "../lib/replay";
import type { ReplayData } from "../lib/types";
import { clearGroup, COLOURS, deathMark, label, SIDE_CSS, type MapModel, type View } from "./board";
import { arcPoints, ATTACK, DEFEND, nearestSide, toWorld, towerHeight, viewFrom, type SideCode } from "./model";
import { SceneFrame } from "./SceneFrame";
import { useBoard } from "./useBoard";

export type ReplayMode = "3d" | "tower";

const PATH_STEP_MS = 250;
const PUCK_Y = 0.9;
/** Pawns are about a metre across, close to a player's size, so they fit between walls as players do. */
const PUCK_RADIUS = 0.5;
/** A name tag whose player is behind a wall is drawn this faintly. */
const TAG_BEHIND_WALL = 0.3;
const TRAIL_Y = 0.6;
/** The bright part of a trail: the last few seconds of movement, as in the 2D replay. */
const RECENT_MS = 5000;
/** How long a kill shot and a damage line stay drawn. */
const SHOT_MS = 1600;
const DAMAGE_MS = 700;
/** How long a hit's damage number floats above the victim. */
const NUMBER_MS = 900;
/** How long a player glows after being hit. */
const HIT_MS = 350;
/** Floor further than this from every living player is left plain in the space view (30 m). */
const REACH_CM = 3000;
/** When a player is picked, everyone else is drawn at this strength. */
const DIM = 0.22;

/** Space control is a preference that carries over from round to round. */
let spaceOn = true;

interface Props {
  data: ReplayData;
  lines: Map<string, Timeline>;
  t: number;
  mode: ReplayMode;
  label: string;
  /** Drawn over the view: the clock and the round result. */
  overlay?: ReactNode;
}

interface Piece {
  id: string;
  side: SideCode;
  colour: number;
  /** Sampled path from the barriers dropping (tower) or the replay start (3D), one piece per life. */
  path: Sample[][];
  puck: THREE.Mesh;
  tag: THREE.Sprite;
  /** One faint line per life, built once and revealed up to the current moment. */
  faint: Line2[];
  /** The bright last few seconds, rebuilt only when the stretch it covers changes. */
  bright: Line2 | null;
  brightKey: string;
  /** How strongly the name tag is drawn before allowing for walls in the way. */
  tagStrength: number;
  /** Tower only: the climbing path and its floor shadow. */
  climb: Line2[];
  ring: THREE.Mesh | null;
  hp: number;
  line: Timeline;
  hits: number[];
}

interface Shot {
  t: number;
  killer: string;
  victim: string;
  line: Line2;
  impact: THREE.Mesh;
}

type Sample = { t: number; x: number; y: number };

/** The player's path between `from` and `to`, split into one piece per life, so time spent dead is left out. */
function samplePieces(line: Timeline, from: number, to: number): Sample[][] {
  const pieces: Sample[][] = [];
  let current: Sample[] = [];
  const close = () => {
    if (current.length) pieces.push(current);
    current = [];
  };
  for (let s = from; s <= to; s += PATH_STEP_MS) {
    const fell = diedAt(line, s);
    if (fell !== null) {
      // End the piece exactly where and when the player fell.
      if (current.length && fell > (current[current.length - 1] as Sample).t) {
        const p = positionAt(line, fell);
        if (p) current.push({ t: fell, ...p });
      }
      close();
      continue;
    }
    const p = positionAt(line, s);
    if (p) current.push({ t: s, ...p });
  }
  close();
  return pieces;
}

function healthRing(hp: number): THREE.RingGeometry {
  const share = Math.max(0.001, Math.min(1, hp / 100));
  return new THREE.RingGeometry(0.62, 0.82, 40, 1, Math.PI / 2, share * Math.PI * 2);
}

function centroid(points: { x: number; y: number }[]) {
  if (!points.length) return null;
  return { x: points.reduce((a, p) => a + p.x, 0) / points.length, y: points.reduce((a, p) => a + p.y, 0) / points.length };
}

function drop(group: THREE.Object3D, list: Line2[]) {
  for (const l of list) {
    group.remove(l);
    l.geometry.dispose();
    l.material.dispose();
  }
}

/** The round on the map model, in 3D or with the round clock as height. */
export function ReplayScene({ data, lines, t, mode, label: aria, overlay }: Props) {
  const { host, board, failed } = useBoard();
  const pieces = useRef<Piece[]>([]);
  const shots = useRef<Shot[]>([]);
  const links = useRef<{ killer: string; victim: string; line: Line2 }[]>([]);
  const timed = useRef<{ from: number; to: number; obj: THREE.Object3D }[]>([]);
  const now = useRef<THREE.Mesh | null>(null);
  const casts = useRef<{ t: number; ring: THREE.Mesh }[]>([]);
  const damage = useRef<Map<number, Line2>>(new Map());
  // Damage numbers are made the first time each hit is shown and kept for the round.
  const numbers = useRef<Map<number, THREE.Sprite>>(new Map());
  const model = useRef<MapModel | null>(null);
  const starts = useRef<{ attack: { x: number; y: number } | null; defend: { x: number; y: number } | null }>({ attack: null, defend: null });
  const home = useRef<View>({ az: -0.45, el: 0.98, dist: 1.55 });
  const clock = useRef(t);
  const [built, setBuilt] = useState(0);
  const [player, setPlayer] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [space, setSpaceState] = useState(spaceOn);
  const ids = useId();
  const end = Math.max(data.duration_ms + 1500, 5000);
  const tower = mode === "tower";

  useEffect(() => {
    clock.current = t;
  }, [t]);

  const setSpace = (on: boolean) => {
    spaceOn = on;
    setSpaceState(on);
  };

  // A new round has different players.
  useEffect(() => {
    setPlayer(null);
    setFollow(false);
  }, [data]);

  // Build everything that does not depend on the clock once per round and mode.
  useEffect(() => {
    if (!board) return;
    const m = board.setMap(data.geometry, tower ? 1.4 : 3);
    clearGroup(board.content);
    model.current = m;
    pieces.current = [];
    shots.current = [];
    links.current = [];
    timed.current = [];
    casts.current = [];
    damage.current = new Map();
    numbers.current = new Map();
    now.current = null;
    if (!m) return;
    const rise = (ms: number) => towerHeight(ms, m.span);
    const content = board.content;
    const hitsOf = new Map<string, number[]>();
    for (const [dt, , v] of data.track?.damage ?? []) {
      const id = data.track?.players[v];
      if (id) hitsOf.set(id, [...(hitsOf.get(id) ?? []), dt]);
    }

    const opening: { attack: { x: number; y: number }[]; defend: { x: number; y: number }[] } = { attack: [], defend: [] };
    for (const p of data.players) {
      const line = lines.get(p.player_id);
      if (!line || !line.keys.length) continue;
      const side: SideCode = p.side === "attacker" ? ATTACK : DEFEND;
      const colour = side === ATTACK ? COLOURS.attack : COLOURS.defend;
      const path = samplePieces(line, tower ? 0 : REPLAY_START_MS, end);
      const start = positionAt(line, 0);
      if (start) opening[side === ATTACK ? "attack" : "defend"].push(start);
      const material = new THREE.MeshStandardMaterial({
        color: colour,
        roughness: 0.35,
        metalness: 0.1,
        emissive: 0xffffff,
        emissiveIntensity: 0,
        transparent: true,
      });
      const puck = tower
        ? new THREE.Mesh(new THREE.SphereGeometry(PUCK_RADIUS, 24, 16), material)
        : new THREE.Mesh(new THREE.CylinderGeometry(PUCK_RADIUS, PUCK_RADIUS, 1.1, 32), material);
      puck.castShadow = true;
      puck.userData.player = p.player_id;
      const tag = label(p.player_name, "#ffffff", SIDE_CSS[p.side], tower ? 0.75 : 0.85);
      // Anchor the tag's lower edge just above the marker, so it never covers it at any zoom.
      tag.center.set(0.5, -0.35);
      content.add(puck, tag);
      const climb: Line2[] = [];
      for (const piece of tower ? path : []) {
        if (piece.length < 2) continue;
        const pts = piece.map((s) => new THREE.Vector3(...toWorld(s.x, s.y, rise(s.t))));
        climb.push(board.line(pts, colour, 3.5, 0.95));
        // The path's shadow on the floor ties the climbing line to the map.
        climb.push(board.line(pts.map((v) => new THREE.Vector3(v.x, 0.4, v.z)), colour, 2, 0.35));
      }
      if (climb.length) content.add(...climb);
      const faint: Line2[] = [];
      for (const life of tower ? [] : path) {
        if (life.length < 2) continue;
        const l = board.line(life.map((q) => new THREE.Vector3(...toWorld(q.x, q.y, TRAIL_Y))), colour, 1.6, 0.35);
        l.visible = false;
        faint.push(l);
      }
      if (faint.length) content.add(...faint);
      let ring: THREE.Mesh | null = null;
      if (!tower) {
        // Health: a dark arc on the floor around the player that shrinks as they lose health.
        ring = new THREE.Mesh(healthRing(100), new THREE.MeshBasicMaterial({ color: COLOURS.ink, transparent: true, opacity: 0.75, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2;
        content.add(ring);
      }
      pieces.current.push({ id: p.player_id, side, colour, path, puck, tag, faint, bright: null, brightKey: "", tagStrength: 1, climb, ring, hp: 100, line, hits: hitsOf.get(p.player_id) ?? [] });
    }
    starts.current = { attack: centroid(opening.attack), defend: centroid(opening.defend) };
    const sideOf = new Map(data.players.map((p) => [p.player_id, p.side]));

    const first = data.kills.reduce<number | null>((a, k) => (a === null || k.t_ms < a ? k.t_ms : a), null);
    const lineOf = (id: string) => lines.get(id);
    for (const death of roundDeaths(data)) {
      const line = lineOf(death.victim);
      const at = line && positionAt(line, death.t);
      if (!line || !at) continue;
      const h = tower ? rise(death.t) : 0.5;
      const mark = deathMark(tower ? 2.2 : 2.4);
      mark.position.set(...toWorld(at.x, at.y, h));
      content.add(mark);
      // In 3D the X goes when the player is revived; the tower keeps every death at its second.
      const back = line.dead.find(([from]) => from === death.t)?.[1] ?? null;
      timed.current.push({ from: tower ? -Infinity : death.t, to: tower || back === null ? Infinity : back, obj: mark });
      if (tower) {
        const p = mark.position;
        content.add(board.line([p.clone(), new THREE.Vector3(p.x, 0.4, p.z)], COLOURS.ink, 1, 0.35));
      }
      if (death.kind === "self" || !death.killer) continue;
      const kill = data.kills.find((k) => k.t_ms === death.t && k.victim_id === death.victim);
      const killerLine = lineOf(death.killer);
      const from2 = kill && kill.killer_x !== null && kill.killer_y !== null ? { x: kill.killer_x, y: kill.killer_y } : killerLine && positionAt(killerLine, death.t);
      if (!from2) continue;
      const opener = death.kind === "kill" && death.t === first;
      const colour = opener ? COLOURS.highlight : sideOf.get(death.killer) === "defender" ? COLOURS.defend : COLOURS.attack;
      if (tower) {
        // A rung across the tower at the second of the kill, from killer to victim.
        const a = new THREE.Vector3(...toWorld(from2.x, from2.y, h));
        const line2 = board.line([a, mark.position.clone()], colour, opener ? 3.5 : 2.5, 0.9);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ color: colour }));
        dot.position.copy(a);
        content.add(line2, dot);
        links.current.push({ killer: death.killer, victim: death.victim, line: line2 });
      } else {
        // A tracer arcing from killer to victim, with a ring spreading where the victim fell.
        const a = toWorld(from2.x, from2.y, PUCK_Y + 0.6);
        const b = toWorld(at.x, at.y, PUCK_Y + 0.6);
        const line2 = board.line(arcPoints(a, b).map((v) => new THREE.Vector3(...v)), colour, opener ? 4.5 : 3.5, 1);
        line2.visible = false;
        const impact = new THREE.Mesh(
          new THREE.RingGeometry(0.4, 0.9, 32),
          new THREE.MeshBasicMaterial({ color: colour, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
        );
        impact.rotation.x = -Math.PI / 2;
        impact.position.set(b[0], 0.5, b[2]);
        impact.visible = false;
        content.add(line2, impact);
        shots.current.push({ t: death.t, killer: death.killer, victim: death.victim, line: line2, impact });
      }
    }

    if (!tower) {
      // A ring where the player stood when they used an ability, as in the 2D replay; where the utility landed is not in the data.
      for (const c of data.casts) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.8, 0.22, 8, 40),
          new THREE.MeshBasicMaterial({ color: sideOf.get(c.player_id) === "defender" ? COLOURS.defend : COLOURS.attack, transparent: true, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(...toWorld(c.x, c.y, 0.45));
        ring.visible = false;
        content.add(ring);
        casts.current.push({ t: c.t_ms, ring });
      }
    }

    const plant = data.track?.spike.find(([, kind]) => kind === "plant");
    if (plant && plant[2] !== null && plant[3] !== null) {
      const spike = new THREE.Mesh(new THREE.OctahedronGeometry(1.1), new THREE.MeshStandardMaterial({ color: COLOURS.highlight, roughness: 0.4 }));
      spike.position.set(...toWorld(plant[2], plant[3], tower ? rise(plant[0]) : 1.6));
      spike.castShadow = true;
      content.add(spike);
      timed.current.push({ from: tower ? -Infinity : plant[0], to: Infinity, obj: spike });
    }

    if (tower) {
      // Yellow frames every 20 seconds, and a clear sheet that rises with the clock.
      const span = m.span;
      const tallest = rise(data.duration_ms);
      for (let sec = 20; sec * 1000 <= data.duration_ms + 5000; sec += 20) {
        const y = rise(sec * 1000);
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.PlaneGeometry(span * 1.02, span * 1.02)),
          new THREE.LineBasicMaterial({ color: COLOURS.highlight, transparent: true, opacity: 0.85 }),
        );
        edge.rotation.x = -Math.PI / 2;
        edge.position.set(m.center.x, y, m.center.z);
        const tag = label(roundClock(sec * 1000), "#18222d", "rgba(255,225,77,0.95)", 0.9);
        tag.position.set(m.center.x + span * 0.53, y, m.center.z + span * 0.5);
        content.add(edge, tag);
      }
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(span * 1.02, span * 1.02),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
      );
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(m.center.x, 0, m.center.z);
      content.add(plane);
      now.current = plane;
      home.current = { az: -0.62, el: 0.3, dist: 2.35, fov: 30, lift: tallest * 0.6 };
    } else {
      home.current = { az: -0.45, el: 0.98, dist: 1.55 };
    }
    board.look(home.current);
    setBuilt((n) => n + 1);
  }, [board, data, lines, tower, end]);

  // Name tags draw over everything so they stay readable; a tag whose player is behind a wall is faded.
  useEffect(() => {
    if (!board) return;
    board.beforeRender = () => {
      for (const piece of pieces.current) {
        if (!piece.tag.visible) continue;
        const hidden = board.wallBefore(piece.puck.position);
        (piece.tag.material as THREE.SpriteMaterial).opacity = piece.tagStrength * (hidden ? TAG_BEHIND_WALL : 1);
      }
    };
    return () => {
      board.beforeRender = null;
    };
  }, [board]);

  // Click a player to pick them; click them again, or empty space, to clear.
  useEffect(() => {
    if (!board) return;
    const canvas = board.renderer.domElement;
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => {
      down = [e.clientX, e.clientY];
    };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const hit = board.pick(e.clientX, e.clientY, pieces.current.map((p) => p.puck));
      const id = (hit?.userData.player as string | undefined) ?? null;
      setPlayer((current) => (id === current ? null : id));
      if (!id) setFollow(false);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, [board]);

  // Everything that depends on the clock, the picked player or the space view.
  useEffect(() => {
    if (!board) return;
    const lit = (id: string) => player === null || id === player;
    const span = model.current?.span ?? 100;
    for (const piece of pieces.current) {
      const pos = positionAt(piece.line, t);
      const alive = isAlive(piece.line, t);
      const shown = pos !== null && alive && (!tower || t >= 0);
      const strength = lit(piece.id) ? 1 : DIM;
      const picked = player === piece.id;
      const material = piece.puck.material as THREE.MeshStandardMaterial;
      piece.puck.visible = shown;
      piece.tag.visible = shown && strength === 1;
      material.opacity = strength === 1 ? 1 : 0.35;
      piece.climb.forEach((l, i) => {
        l.material.opacity = (i % 2 === 0 ? 0.95 : 0.35) * strength;
        l.material.linewidth = i % 2 === 0 ? (picked ? 6 : 3.5) : 2;
      });
      if (pos && shown) {
        const h = tower ? towerHeight(t, span) : PUCK_Y;
        piece.puck.position.set(...toWorld(pos.x, pos.y, h));
        piece.tag.position.set(...toWorld(pos.x, pos.y, h + (tower ? 0.8 : 0.6)));
      }
      const hitAge = piece.hits.reduce((a, ht) => (ht <= t && t - ht < a ? t - ht : a), Infinity);
      material.emissiveIntensity = hitAge < HIT_MS ? 0.85 * (1 - hitAge / HIT_MS) : 0;
      if (piece.ring) {
        piece.ring.visible = shown;
        if (pos && shown) piece.ring.position.set(...toWorld(pos.x, pos.y, 0.42));
        const hp = Math.round(healthAt(piece.line, t) / 5) * 5;
        if (hp !== piece.hp) {
          piece.ring.geometry.dispose();
          piece.ring.geometry = healthRing(hp);
          piece.hp = hp;
        }
        (piece.ring.material as THREE.MeshBasicMaterial).opacity = 0.75 * strength;
      }
      if (!tower) {
        const lives = piece.path.filter((life) => life.length >= 2);
        lives.forEach((life, li) => {
          const line = piece.faint[li];
          if (!line) return;
          const upTo = life.filter((q) => q.t <= t).length;
          line.visible = upTo > 1;
          line.geometry.instanceCount = Math.max(0, upTo - 1);
          line.material.opacity = 0.35 * strength;
          line.material.linewidth = picked ? 2.6 : 1.6;
        });
        // The bright trail: the current life's last few seconds, ending where the player is now.
        const current = [...lives].reverse().find((life) => (life[0] as Sample).t <= t);
        const from = current ? current.findIndex((q) => q.t >= t - RECENT_MS) : -1;
        const to = current ? current.filter((q) => q.t <= t).length : 0;
        const key = current && alive && from >= 0 && to - from >= 2 ? `${lives.indexOf(current)}:${from}:${to}:${picked}` : "";
        if (key !== piece.brightKey) {
          if (piece.bright) drop(board.content, [piece.bright]);
          piece.bright = null;
          piece.brightKey = key;
          if (key && current) {
            const points = current.slice(from, to).map((q) => new THREE.Vector3(...toWorld(q.x, q.y, TRAIL_Y)));
            piece.bright = board.line(points, piece.colour, picked ? 6 : 4.5, 0.95);
            board.content.add(piece.bright);
          }
        }
        if (piece.bright) piece.bright.material.opacity = 0.95 * strength;
      }
      piece.tagStrength = strength;
    }

    for (const shot of shots.current) {
      const age = (t - shot.t) / SHOT_MS;
      const on = age >= 0 && age < 1;
      const strength = lit(shot.killer) || lit(shot.victim) ? 1 : DIM;
      shot.line.visible = on;
      shot.impact.visible = on;
      if (!on) continue;
      shot.line.material.opacity = (1 - age * age) * strength;
      const grow = 1 + age * 3;
      shot.impact.scale.set(grow, grow, grow);
      (shot.impact.material as THREE.MeshBasicMaterial).opacity = (1 - age) * strength;
    }
    for (const link of links.current) link.line.material.opacity = lit(link.killer) || lit(link.victim) ? 0.9 : 0.9 * DIM;

    // Damage: a short line from attacker to victim at the moment of each hit, as in the 2D replay.
    // Each line is made the first time its hit is shown and kept for the round.
    const track = data.track;
    if (!tower && track) {
      track.damage.forEach((hit, i) => {
        const [dt, a, v, , , , , , ax, ay, vx, vy] = hit;
        const on = dt <= t && t - dt < DAMAGE_MS && a !== v;
        let l = damage.current.get(i);
        if (!on) {
          if (l) l.visible = false;
          return;
        }
        const from = pieces.current.find((p) => p.id === track.players[a]);
        const to = pieces.current.find((p) => p.id === track.players[v]);
        if (!from || !to) return;
        if (!l) {
          const pa = typeof ax === "number" && typeof ay === "number" ? { x: ax, y: ay } : positionAt(from.line, dt);
          const pv = typeof vx === "number" && typeof vy === "number" ? { x: vx, y: vy } : positionAt(to.line, dt);
          if (!pa || !pv) return;
          l = board.line(
            [new THREE.Vector3(...toWorld(pa.x, pa.y, PUCK_Y + 0.4)), new THREE.Vector3(...toWorld(pv.x, pv.y, PUCK_Y + 0.4))],
            from.colour,
            1.6,
            0.8,
          );
          damage.current.set(i, l);
          board.content.add(l);
        }
        l.visible = true;
        l.material.opacity = (1 - (t - dt) / DAMAGE_MS) * 0.8 * (lit(from.id) || lit(to.id) ? 1 : DIM);
      });
    }

    // Damage numbers: the amount of each hit rising from the victim, yellow for a headshot.
    // Hits on the same player at once are stacked so their numbers do not overlap.
    if (!tower && track) {
      const showing = new Map<number, number[]>();
      track.damage.forEach(([dt, , v, amount], i) => {
        if (dt <= t && t - dt < NUMBER_MS && typeof amount === "number") showing.set(v, [...(showing.get(v) ?? []), i]);
      });
      const rank = new Map<number, number>();
      for (const list of showing.values()) list.forEach((i, k) => rank.set(i, list.length - 1 - k));
      track.damage.forEach((hit, i) => {
        const [dt, , v, amount, , part, , , , , vx, vy] = hit;
        const existing = numbers.current.get(i);
        if (!rank.has(i)) {
          if (existing) existing.visible = false;
          return;
        }
        const age = (t - dt) / NUMBER_MS;
        const victim = pieces.current.find((p) => p.id === track.players[v]);
        const at = typeof vx === "number" && typeof vy === "number" ? { x: vx, y: vy } : victim && positionAt(victim.line, dt);
        if (!at) return;
        let tag = existing;
        if (!tag) {
          const head = part === "head";
          tag = label(`-${amount}${head ? " head" : ""}`, head ? "#18222d" : "#ffffff", head ? "rgba(255,225,77,0.97)" : "rgba(24,34,45,0.88)", 0.7);
          numbers.current.set(i, tag);
          board.content.add(tag);
        }
        // Newer hits sit lowest; each earlier one is a tag's height above.
        tag.center.set(0.5, -1.4 - (rank.get(i) as number) * 1.15);
        const strength = victim && !lit(victim.id) ? DIM : 1;
        tag.visible = true;
        tag.position.set(...toWorld(at.x, at.y, PUCK_Y + 0.6 + age * 2.5));
        (tag.material as THREE.SpriteMaterial).opacity = (age < 0.7 ? 1 : (1 - age) / 0.3) * strength;
      });
    }

    for (const item of timed.current) item.obj.visible = t >= item.from && t < item.to;
    for (const { t: at, ring } of casts.current) {
      const age = (t - at) / CAST_SHOW_MS;
      ring.visible = age >= 0 && age < 1;
      if (!ring.visible) continue;
      const grow = 1 + age * 0.9;
      ring.scale.set(grow, grow, grow);
      (ring.material as THREE.MeshBasicMaterial).opacity = 1 - age * 0.85;
    }
    if (now.current) {
      now.current.visible = t >= 0;
      now.current.position.y = towerHeight(t, span);
    }

    const m = model.current;
    if (m && !tower) {
      if (space) {
        const living = pieces.current.flatMap((p) => {
          const pos = isAlive(p.line, t) ? positionAt(p.line, t) : null;
          return pos ? [{ ...pos, side: p.side }] : [];
        });
        board.tintFloor(nearestSide(m.cells, m.cellCm, living, REACH_CM));
      } else {
        board.tintFloor(null);
      }
    }

    if (follow && player) {
      const piece = pieces.current.find((p) => p.id === player);
      const pos = piece && positionAt(piece.line, t);
      if (piece && pos && isAlive(piece.line, t)) {
        board.followTo(new THREE.Vector3(...toWorld(pos.x, pos.y, tower ? towerHeight(t, span) : 0)));
      }
    }
    board.invalidate();
  }, [board, t, tower, data, player, space, follow, built]);

  /** Bring the camera close to the picked player when following starts. */
  const startFollow = (on: boolean) => {
    setFollow(on);
    const piece = pieces.current.find((p) => p.id === player);
    const pos = piece && positionAt(piece.line, clock.current);
    const m = model.current;
    if (!on || !board || !pos || !m) return;
    const target = new THREE.Vector3(...toWorld(pos.x, pos.y, tower ? towerHeight(clock.current, m.span) : 0));
    const away = board.camera.position.clone().sub(board.controls.target).normalize().multiplyScalar(m.span * 0.42);
    board.controls.target.copy(target);
    board.camera.position.copy(target).add(away);
    board.invalidate();
  };

  const preset = (which: "top" | "attack" | "defend") => {
    setFollow(false);
    if (!board) return;
    const { attack, defend } = starts.current;
    if (which === "top" || !attack || !defend) {
      board.look({ az: 0, el: Math.PI / 2 - 0.001, dist: tower ? 1.9 : 1.3, lift: tower ? home.current.lift : 0 });
      return;
    }
    const [from, toward] = which === "attack" ? [attack, defend] : [defend, attack];
    board.look({ az: viewFrom(from, toward), el: tower ? 0.3 : 0.5, dist: tower ? 2.2 : 1.3, fov: home.current.fov, lift: home.current.lift });
  };

  const names = data.players.filter((p) => lines.get(p.player_id)?.keys.length);
  const tools = (
    <>
      <div className="board3d-group" role="group" aria-label="Camera">
        <span className="sr-only">Camera</span>
        <button type="button" className="button button-quiet" onClick={() => preset("top")} title="Look straight down">Top</button>
        <button type="button" className="button button-quiet" onClick={() => preset("attack")} title="Look from behind the attackers' start">Attack side</button>
        <button type="button" className="button button-quiet" onClick={() => preset("defend")} title="Look from behind the defenders' start">Defence side</button>
      </div>
      <div className="board3d-group">
        <label className="sr-only" htmlFor={`${ids}-player`}>Player</label>
        <select
          id={`${ids}-player`}
          value={player ?? ""}
          onChange={(e) => {
            setPlayer(e.target.value || null);
            if (!e.target.value) setFollow(false);
          }}
        >
          <option value="">All players</option>
          {names.map((p) => (
            <option key={p.player_id} value={p.player_id}>
              {p.player_name} ({p.side === "attacker" ? data.attacker_name : data.defender_name})
            </option>
          ))}
        </select>
        <label className="board3d-check">
          <input type="checkbox" checked={follow} disabled={!player} onChange={(e) => startFollow(e.target.checked)} />
          Follow
        </label>
      </div>
      {!tower && (
        <label className="board3d-check">
          <input type="checkbox" checked={space} onChange={(e) => setSpace(e.target.checked)} />
          Space control
        </label>
      )}
    </>
  );

  return (
    <SceneFrame
      host={host}
      failed={failed}
      label={aria}
      tools={tools}
      overlay={
        <>
          {overlay}
          {tower && (
            <dl className="tower-key" aria-label="How to read the time tower">
              <div><dt><span className="key-rise" aria-hidden="true" /></dt><dd>Up = later in the round</dd></div>
              <div><dt><span className="key-line" aria-hidden="true" /></dt><dd>One line = one player's path</dd></div>
              <div><dt><span className="key-x" aria-hidden="true">✕</span></dt><dd>Line ends = player died</dd></div>
              <div><dt><span className="key-rung" aria-hidden="true" /></dt><dd>Rung = a kill, killer to victim</dd></div>
              <div><dt><span className="key-sheet" aria-hidden="true" /></dt><dd>Clear sheet = now</dd></div>
            </dl>
          )}
        </>
      }
      onReset={() => {
        setFollow(false);
        board?.look(home.current);
      }}
    />
  );
}
