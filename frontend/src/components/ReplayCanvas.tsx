import type { CSSProperties } from "react";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { boundsFrom, project } from "../lib/geometry";
import { abilityName } from "../lib/format";
import { agentTag, CAST_SHOW_MS, healthAt, isAlive, positionAt, roundDeaths, trailAt, type Timeline } from "../lib/replay";
import type { Bounds, Geometry, ReplayData } from "../lib/types";
import type { Projection } from "../lib/geometry";
import { CategoryGlyph } from "./Icons";
import { MapBase } from "./MapBase";

const DAMAGE_SHOW_MS = 700;
const KILL_FLASH_MS = 900;

interface Props {
  data: ReplayData;
  lines: Map<string, Timeline>;
  t: number;
  focusTeam: string;
  habit: { ability: string; cell: [number, number]; cell_cm: number } | null;
  width?: number;
}

/**
 * One round on the schematic map at time t: players with short trails and
 * health, recent casts, damage lines, kill markers and the spike.
 */
interface FloorProps {
  id: string;
  geometry: Geometry;
  bounds: Bounds;
  projection: Projection;
  habit: Props["habit"];
}

/** The static floor and habit ring: drawn once per round, not on every animation frame. */
const Floor = memo(function Floor({ id, geometry, bounds, projection, habit }: FloorProps) {
  const r = habit ? projection.cellRect(habit.cell[0], habit.cell[1], habit.cell_cm) : null;
  return (
    <svg className="map-canvas replay-floor" viewBox={`0 0 ${projection.width} ${projection.height}`} aria-hidden="true">
      <MapBase id={id} geometry={geometry} bounds={bounds} projection={projection} />
      {r && (
        <g className="replay-habit-cell">
          <rect x={r.x} y={r.y} width={r.size} height={r.size} rx={r.size / 2} />
        </g>
      )}
    </svg>
  );
});

/**
 * One round on the schematic map at time t: players with short trails and
 * health, recent casts, damage lines, kill markers and the spike. Markers grow
 * when the map is drawn small, so they stay readable on phones.
 */
export function ReplayCanvas({ data, lines, t, focusTeam, habit, width = 860 }: Props) {
  const id = useId().replace(/:/g, "");
  const geometry = data.geometry;
  const bounds = useMemo(() => boundsFrom(geometry.bounds, geometry.footprint, geometry.footprint_cell_cm), [geometry]);
  const projection = useMemo(() => (bounds ? project(bounds, width, 18) : null), [bounds, width]);
  const wrap = useRef<HTMLDivElement | null>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const shown = entry?.contentRect.width ?? 0;
      if (shown > 0) setK(Math.min(2.4, Math.max(1, (width / shown) * 0.85)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);
  const habitKey = habit ? `${habit.ability}:${habit.cell[0]}:${habit.cell[1]}:${habit.cell_cm}` : "";
  const floorHabit = useMemo(() => habit, [habitKey]);
  if (!projection || !bounds) return <div className="state state-empty">No position data for this map.</div>;

  const side = new Map(data.players.map((p) => [p.player_id, p.side]));
  const team = new Map(data.players.map((p) => [p.player_id, p.team_id]));
  const track = data.track;
  const svgPoint = (x: number, y: number) => projection.toSvg(x, y);
  const posAt = (playerId: string, at: number) => {
    const line = lines.get(playerId);
    return line ? positionAt(line, at) : null;
  };
  const habitCast = (c: ReplayData["casts"][number]) =>
    habit !== null &&
    c.ability === habit.ability &&
    team.get(c.player_id) === focusTeam &&
    Math.floor(c.x / habit.cell_cm) === habit.cell[0] &&
    Math.floor(c.y / habit.cell_cm) === habit.cell[1];

  const casts = data.casts.filter((c) => c.t_ms <= t && t - c.t_ms < CAST_SHOW_MS);
  const habitCasts = data.casts.filter((c) => c.t_ms <= t && habitCast(c));
  // Every death so far whose player has not come back since.
  const deaths = roundDeaths(data).filter((d) => {
    const line = lines.get(d.victim);
    return d.t <= t && (!line || line.dead.some(([from, to]) => from === d.t && (to === null || to > t)));
  });
  const damage = (track?.damage ?? []).filter(([dt]) => dt <= t && t - dt < DAMAGE_SHOW_MS);
  const spike = (track?.spike ?? []).filter(([st]) => st <= t);
  const plant = spike.find(([, kind]) => kind === "plant");
  const exploded = spike.find(([, kind]) => kind === "explode");
  const defused = spike.find(([, kind]) => kind === "defuse");

  return (
    <div className="replay-layers" ref={wrap}
      style={{ aspectRatio: `${projection.width} / ${projection.height}`, "--ar": projection.width / projection.height } as CSSProperties}>
      <Floor id={id} geometry={geometry} bounds={bounds} projection={projection} habit={floorHabit} />
    <svg className="replay-canvas" viewBox={`0 0 ${projection.width} ${projection.height}`} role="img"
      aria-label={`Round ${data.round_no} replay on ${data.map}`}>
      <defs>
        <radialGradient id={`${id}-spike`}>
          <stop offset="0%" stopColor="#c07a00" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#c07a00" stopOpacity="0" />
        </radialGradient>
      </defs>

      {plant && plant[2] !== null && plant[3] !== null && (
        <g className={`replay-spike${defused ? " is-defused" : ""}`} aria-hidden="true">
          {(() => {
            const [x, y] = svgPoint(plant[2] as number, plant[3] as number);
            const boom = exploded ? Math.max(0, 1 - (t - (exploded[0] as number)) / 1500) : 0;
            return (
              <>
                {!defused && <circle cx={x} cy={y} r={28 * k} fill={`url(#${id}-spike)`} className="spike-aura" />}
                {boom > 0 && <circle cx={x} cy={y} r={(20 + (1 - boom) * 90) * k} className="spike-blast" opacity={boom} />}
                <path d={`M${x} ${y - 7 * k}L${x + 6 * k} ${y}L${x} ${y + 7 * k}L${x - 6 * k} ${y}Z`} className="spike-icon" />
              </>
            );
          })()}
        </g>
      )}

      <g className="replay-kills" aria-hidden="true">
        {deaths.map((death, i) => {
          const at = posAt(death.victim, death.t);
          if (!at) return null;
          const [x, y] = svgPoint(at.x, at.y);
          const fresh = t - death.t < KILL_FLASH_MS;
          return (
            <g key={i} className={`kill-mark side-${side.get(death.victim) ?? "unknown"}${fresh ? " is-fresh" : ""}`}>
              {fresh && <circle cx={x} cy={y} r={(6 + ((t - death.t) / KILL_FLASH_MS) * 14) * k} className="kill-ring" opacity={1 - (t - death.t) / KILL_FLASH_MS} />}
              <path d={`M${x - 4 * k} ${y - 4 * k}L${x + 4 * k} ${y + 4 * k}M${x + 4 * k} ${y - 4 * k}L${x - 4 * k} ${y + 4 * k}`} />
            </g>
          );
        })}
      </g>

      <g className="replay-damage" aria-hidden="true">
        {damage.map(([dt, a, v], i) => {
          const attacker = track?.players[a];
          const victim = track?.players[v];
          const from = attacker ? posAt(attacker, dt) : null;
          const to = victim ? posAt(victim, dt) : null;
          if (!from || !to) return null;
          const [x1, y1] = svgPoint(from.x, from.y);
          const [x2, y2] = svgPoint(to.x, to.y);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className={`damage-line side-${side.get(attacker ?? "") ?? "unknown"}`} opacity={1 - (t - dt) / DAMAGE_SHOW_MS} />;
        })}
      </g>

      <g className="replay-casts">
        {habitCasts.map((c, i) => {
          const [x, y] = svgPoint(c.x, c.y);
          return (
            <g key={`h${i}`} className="habit-cast">
              <circle cx={x} cy={y} r={11 * k} />
              <text x={x} y={y - 16 * k} textAnchor="middle" style={{ fontSize: `${9 * k}px` }}>{abilityName(c.ability)}</text>
            </g>
          );
        })}
        {casts.map((c, i) => {
          const [x, y] = svgPoint(c.x, c.y);
          const age = (t - c.t_ms) / CAST_SHOW_MS;
          return (
            <g key={i} className={`cast-mark side-${side.get(c.player_id) ?? "unknown"}`} opacity={1 - age * 0.85}>
              <circle cx={x} cy={y} r={(7 + age * 6) * k} className="cast-ring" />
              <CategoryGlyph category={c.category} x={x} y={y} size={9 * k} />
              <title>{abilityName(c.ability)}</title>
            </g>
          );
        })}
      </g>

      <g className="replay-trails" aria-hidden="true">
        {data.players.map((p) => {
          const line = lines.get(p.player_id);
          if (!line || !isAlive(line, t)) return null;
          const points = trailAt(line, t).map((k) => svgPoint(k.x, k.y).join(",")).join(" ");
          return points ? <polyline key={p.player_id} points={points} className={`trail side-${p.side}`} /> : null;
        })}
      </g>

      <g className="replay-players">
        {data.players.map((p) => {
          const line = lines.get(p.player_id);
          const at = line ? positionAt(line, t) : null;
          if (!line || !at) return null;
          const [x, y] = svgPoint(at.x, at.y);
          const alive = isAlive(line, t);
          const hp = healthAt(line, t);
          return (
            <g key={p.player_id} className={`player side-${p.side}${alive ? "" : " is-dead"}${p.team_id === focusTeam ? " is-focus" : ""}`}
              transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(2)})`}>
              <circle r={9} className="player-dot" />
              <text y={3.4} textAnchor="middle" className="player-tag">{agentTag(p.agent)}</text>
              {alive && (
                <>
                  <rect x={-9} y={11.5} width={18} height={2.4} rx={1.2} className="hp-track" />
                  <rect x={-9} y={11.5} width={(18 * hp) / 100} height={2.4} rx={1.2} className="hp-fill" />
                </>
              )}
              <text y={-13} textAnchor="middle" className="player-name">{p.player_name}</text>
              <title>{`${p.player_name} (${p.agent ?? "unknown agent"})${alive ? `, ${hp} health` : ", dead"}`}</title>
            </g>
          );
        })}
      </g>
    </svg>
    </div>
  );
}
