import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Context } from "../App";
import { MapBase } from "../components/MapBase";
import { Empty, Load } from "../components/States";
import { has3d, ViewSwitch } from "../components/ViewSwitch";
import { bringIntoView, FullScreenButton } from "../components/FullScreen";
import { boundsFrom, project, type Projection } from "../lib/geometry";
import { mapName, sideName } from "../lib/format";
import {
  differences,
  marksAt,
  MIN_COMPARE_ROUNDS,
  MIN_GAP,
  roundsInScope,
  topSpots,
  type Difference,
  type Mark,
  type PositionFilter,
  type Spot,
  type RouteCache,
} from "../lib/positions";
import { agentTag, roundClock } from "../lib/replay";
import type { Bounds, PositionsData, Side } from "../lib/types";
import type { ColumnSet, Marker } from "../three/ColumnsScene";
import { floorOf } from "../lib/walk";
import { roundShares } from "../three/model";
import { useData } from "../lib/useData";

const ColumnsScene = lazy(() => import("../three/ColumnsScene").then((m) => ({ default: m.ColumnsScene })));

type MapView = "2d" | "3d";
const VIEWS: [MapView, string][] = [["2d", "2D"], ["3d", "3D"]];
let lastView: MapView = "2d";
/** Column colours: pale to deep board blue for one map, the won and lost colours when comparing. */
const BLUE = { low: 0x9fc2e6, high: 0x0e2a4a };
const WON = { low: 0x9fd1b2, high: 0x2f7d4f };
const LOST = { low: 0xe2b49b, high: 0x9c4221 };

const HEAT_CELL_CM = 400;
const SPOT_CELL_CM = 600;
const PLAYER_COLOURS = 7;
const WIDTH = 860;
const BUYS: [PositionFilter["buy"], string][] = [
  ["all", "All"],
  ["pistol", "Pistol"],
  ["eco", "Eco"],
  ["half", "Half buy"],
  ["full", "Full buy"],
];
const RESULTS: [PositionFilter["result"], string][] = [
  ["all", "All"],
  ["won", "Won"],
  ["lost", "Lost"],
  ["compare", "Won vs lost"],
];
const MOMENTS: [number, string][] = [
  [-5000, "Buy phase"],
  [5000, "Barriers down"],
  [20000, "0:20"],
  [40000, "0:40"],
  [60000, "1:00"],
];

export function PositioningPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const data = useData<PositionsData>("positions", { team_id: ctx.teamId, map: ctx.map, splits: ctx.split }, Boolean(ctx.map));
  return (
    <section className="page">
      <h1 className="page-title">Positioning</h1>
      <p className="lede">
        Where {team?.name}&apos;s players stand at each moment of the round, across every round on the map. Pick a moment to see
        their usual setup, play the round clock forward to watch how they take space, or put won and lost rounds side by side.
      </p>
      {!ctx.map ? (
        <div className="panel">
          <h2>Choose a map</h2>
          <div className="chip-row">
            {team?.maps.map((m) => (
              <button key={m} type="button" className="chip" onClick={() => ctx.go("positions", { map: m })}>
                {mapName(m)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Load data={data} what="positions">
          {(d) => <PositionsWorkspace key={`${d.team_id}:${d.map}`} data={d} ctx={ctx} />}
        </Load>
      )}
    </section>
  );
}

function heatOf(marks: Mark[]) {
  const cells = new Map<string, { cx: number; cy: number; n: number }>();
  for (const m of marks) {
    const cx = Math.floor(m.x / HEAT_CELL_CM);
    const cy = Math.floor(m.y / HEAT_CELL_CM);
    const key = `${cx},${cy}`;
    const cell = cells.get(key);
    if (cell) cell.n += 1;
    else cells.set(key, { cx, cy, n: 1 });
  }
  return [...cells.values()];
}

function pctOf(n: number, total: number) {
  return `${Math.round((n / Math.max(1, total)) * 100)}%`;
}

function letter(i: number) {
  return String.fromCharCode(65 + i);
}

interface MapProps {
  data: PositionsData;
  ctx: Context;
  projection: Projection;
  bounds: Bounds;
  marks: Mark[];
  /** Positions per heat cell that count as full intensity; shared by both maps when comparing. */
  heatMax: number;
  spots: Spot[];
  diffs: Difference[];
  rounds: number;
  t: number;
  title?: string;
}

function PositionsMap({ data, ctx, projection, bounds, marks, heatMax, spots, diffs, rounds, t, title }: MapProps) {
  const id = useId().replace(/:/g, "");
  const heat = heatOf(marks);
  const dot = Math.max(3.2, 4.2 - marks.length / 900);
  const ring = (SPOT_CELL_CM * projection.scale) / 2 + 10;
  const centre = (cx: number, cy: number) => projection.toSvg((cx + 0.5) * SPOT_CELL_CM, (cy + 0.5) * SPOT_CELL_CM);
  return (
    <figure className="positions-figure">
      {title && <figcaption className="positions-caption">{title}</figcaption>}
      <div className="positions-map"
        style={{ aspectRatio: `${projection.width} / ${projection.height}`, "--ar": projection.width / projection.height } as CSSProperties}>
        <svg className="map-canvas" viewBox={`0 0 ${projection.width} ${projection.height}`} role="group"
          aria-label={`${title ? `${title}. ` : ""}${rounds} rounds on ${mapName(data.map)} at ${roundClock(t)}, ${marks.length} player positions`}>
          <MapBase id={id} geometry={data.geometry} bounds={bounds} projection={projection} />
          <g className="positions-heat" aria-hidden="true">
            {heat.map((c) => {
              const r = projection.cellRect(c.cx, c.cy, HEAT_CELL_CM);
              return (
                <rect key={`${c.cx},${c.cy}`} x={r.x} y={r.y} width={r.size} height={r.size} rx={r.size * 0.3}
                  opacity={0.15 + Math.min(1, c.n / heatMax) * 0.6} />
              );
            })}
          </g>
          <g className="positions-dots">
            {marks.map((m) => {
              const [x, y] = projection.toSvg(m.x, m.y);
              const r = data.rounds[m.round];
              if (!r) return null;
              return (
                <circle key={`${m.round}:${m.player}`} cx={x} cy={y} r={dot} className={`pos-dot pos-p${m.player % PLAYER_COLOURS}`}
                  onClick={() => ctx.go("replay", { game: r.game_id, round: String(r.round_no) })}>
                  <title>
                    {data.players[m.player]?.name} ({agentTag(m.agent)}), round {r.round_no} vs {r.opponent}, {r.date}, {r.won ? "won" : "lost"}.
                    Click to open the replay.
                  </title>
                </circle>
              );
            })}
          </g>
          <g className="positions-spots" aria-hidden="true">
            {spots.map((s, i) => {
              const [x, y] = centre(s.cx, s.cy);
              return (
                <g key={`${s.cx},${s.cy}`}>
                  <circle cx={x} cy={y} r={ring} />
                  <text x={x + ring * 0.72} y={y - ring * 0.72}>{i + 1}</text>
                </g>
              );
            })}
            {diffs.map((d, i) => {
              const [x, y] = centre(d.cx, d.cy);
              return (
                <g key={`${d.cx},${d.cy}`} className={d.gap > 0 ? "is-won" : "is-lost"}>
                  <circle cx={x} cy={y} r={ring} />
                  <text x={x + ring * 0.72} y={y - ring * 0.72}>{letter(i)}</text>
                </g>
              );
            })}
          </g>
        </svg>
        <div className="replay-clock">{roundClock(t)}</div>
      </div>
    </figure>
  );
}

function PositionsWorkspace({ data, ctx }: { data: PositionsData; ctx: Context }) {
  const initialSide: Side = ctx.params.get("side") === "defender" ? "defender" : "attacker";
  const [filter, setFilter] = useState<PositionFilter>({ side: initialSide, buy: "all", result: "all", player: null });
  const start = data.start_ms;
  const end = data.start_ms + (data.steps - 1) * data.step_ms;
  const [t, setT] = useState(20000);
  const [playing, setPlaying] = useState(false);
  const [view, setViewState] = useState<MapView>(has3d() ? lastView : "2d");
  const panel = useRef<HTMLDivElement>(null);
  const setView = (v: MapView) => {
    lastView = v;
    setViewState(v);
    requestAnimationFrame(() => bringIntoView(panel.current));
  };
  const frame = useRef(0);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = now - last;
      if (elapsed >= 50) {
        last = now;
        setT((prev) => Math.min(end, prev + elapsed * 4));
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, end]);
  useEffect(() => {
    if (playing && t >= end) setPlaying(false);
  }, [playing, t, end]);

  const geometry = data.geometry;
  const bounds = useMemo(() => boundsFrom(geometry.bounds, geometry.footprint, geometry.footprint_cell_cm), [geometry]);
  const projection = useMemo(() => (bounds ? project(bounds, WIDTH, 18) : null), [bounds]);
  const scope = useMemo(() => roundsInScope(data, filter), [data, filter]);
  const samples = useMemo(
    () => data.samples.filter(([round, player]) => scope.has(round) && (filter.player === null || player === filter.player)),
    [data, scope, filter.player],
  );
  // Routes between samples are worked out once per set of samples and reused as the clock moves.
  const floor = useMemo(() => floorOf(data.geometry), [data.geometry]);
  const routes = useMemo<RouteCache>(() => new Map(), [samples]);
  const marks = useMemo(() => marksAt(data, samples, t, floor, routes), [data, samples, t, floor, routes]);
  const compare = filter.result === "compare";
  const split = useMemo(() => {
    let wonTotal = 0;
    for (const i of scope) if (data.rounds[i]?.won) wonTotal += 1;
    return {
      won: marks.filter((m) => data.rounds[m.round]?.won),
      lost: marks.filter((m) => !data.rounds[m.round]?.won),
      wonTotal,
      lostTotal: scope.size - wonTotal,
    };
  }, [marks, data, scope]);
  const spots = useMemo(() => (compare ? [] : topSpots(marks, SPOT_CELL_CM)), [marks, compare]);
  const diffs = useMemo(
    () => (compare ? differences(split.won, split.lost, split.wonTotal, split.lostTotal, SPOT_CELL_CM) : []),
    [compare, split],
  );

  // Every sampled moment with at least one clear difference, so a coach can jump straight to them.
  const clearMoments = useMemo(() => {
    if (!compare || split.wonTotal < MIN_COMPARE_ROUNDS || split.lostTotal < MIN_COMPARE_ROUNDS) return [];
    const found: { t: number; n: number }[] = [];
    for (let i = 0; i < data.steps; i += 1) {
      const at = data.start_ms + i * data.step_ms;
      const all = marksAt(data, samples, at, floor, routes);
      const n = differences(
        all.filter((m) => data.rounds[m.round]?.won),
        all.filter((m) => !data.rounds[m.round]?.won),
        split.wonTotal,
        split.lostTotal,
        SPOT_CELL_CM,
      ).length;
      if (n > 0) found.push({ t: at, n });
    }
    return found;
  }, [compare, data, samples, split.wonTotal, split.lostTotal]);

  const scene3d = useMemo(() => {
    if (view !== "3d") return null;
    const sets: ColumnSet[] = compare
      ? [
          { cells: roundShares(split.won, HEAT_CELL_CM, split.wonTotal), colour: WON, offset: -0.22, width: 0.42 },
          { cells: roundShares(split.lost, HEAT_CELL_CM, split.lostTotal), colour: LOST, offset: 0.22, width: 0.42 },
        ]
      : [{ cells: roundShares(marks, HEAT_CELL_CM, scope.size), colour: BLUE }];
    const markers: Marker[] = compare
      ? diffs.map((d, i) => ({
          cx: d.cx,
          cy: d.cy,
          cellCm: SPOT_CELL_CM,
          text: `${letter(i)}: ${pctOf(d.won, d.wonTotal)} won, ${pctOf(d.lost, d.lostTotal)} lost`,
          value: Math.max(d.won / Math.max(1, d.wonTotal), d.lost / Math.max(1, d.lostTotal)),
        }))
      : spots.map((sp, i) => ({ cx: sp.cx, cy: sp.cy, cellCm: SPOT_CELL_CM, text: `${i + 1}: ${sp.rounds} rounds`, value: sp.rounds / Math.max(1, scope.size) }));
    return { sets, markers };
  }, [view, compare, split, marks, scope.size, diffs, spots]);

  if (!projection || !bounds) {
    return (
      <div className="panel">
        <Empty>No position data for this map.</Empty>
      </div>
    );
  }

  const alive = new Map<number, number>();
  for (const m of marks) alive.set(m.player, (alive.get(m.player) ?? 0) + 1);
  const set = (patch: Partial<PositionFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const seek = (value: number) => setT(Math.max(start, Math.min(end, value)));
  const toggle = () => {
    if (!playing && t >= end) setT(start);
    setPlaying(!playing);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
    if (e.key === " ") {
      e.preventDefault();
      setPlaying((p) => !p);
    } else if (e.key === "ArrowRight") seek(t + 2000);
    else if (e.key === "ArrowLeft") seek(t - 2000);
  };
  // One map is scaled to its own busiest cell; two maps share the busier one's scale, so their shading compares.
  const heatMax = compare
    ? Math.max(1, ...heatOf(split.won).map((c) => c.n), ...heatOf(split.lost).map((c) => c.n))
    : Math.max(1, ...heatOf(marks).map((c) => c.n));
  const sideWord = sideName(filter.side).toLowerCase();
  const tooFew = split.wonTotal < MIN_COMPARE_ROUNDS || split.lostTotal < MIN_COMPARE_ROUNDS;
  const shared = { data, ctx, projection, bounds, heatMax, t };

  return (
    <div className={`positions-layout${compare ? " is-compare" : ""}`}>
      <aside className="panel positions-filters" aria-label="Filters">
        <fieldset className="segmented">
          <legend>Side</legend>
          {(["attacker", "defender"] as const).map((s) => (
            <label key={s} className={filter.side === s ? "is-on" : ""}>
              <input type="radio" name="pos-side" checked={filter.side === s} onChange={() => set({ side: s })} />
              {sideName(s)}
            </label>
          ))}
        </fieldset>
        <fieldset className="segmented">
          <legend>Buy</legend>
          {BUYS.map(([value, label]) => (
            <label key={value} className={filter.buy === value ? "is-on" : ""}>
              <input type="radio" name="pos-buy" checked={filter.buy === value} onChange={() => set({ buy: value })} />
              {label}
            </label>
          ))}
        </fieldset>
        <fieldset className="segmented">
          <legend>Rounds</legend>
          {RESULTS.map(([value, label]) => (
            <label key={value} className={filter.result === value ? "is-on" : ""}>
              <input type="radio" name="pos-result" checked={filter.result === value} onChange={() => set({ result: value })} />
              {label}
            </label>
          ))}
        </fieldset>
        <h2 className="positions-heading">Players</h2>
        <ul className="positions-players">
          <li>
            <button type="button" className={`player-pick${filter.player === null ? " is-on" : ""}`} aria-pressed={filter.player === null}
              onClick={() => set({ player: null })}>
              <span className="player-swatch is-all" aria-hidden="true" />
              Everyone
            </button>
          </li>
          {data.players.map((p, i) => (
            <li key={p.player_id}>
              <button type="button" className={`player-pick${filter.player === i ? " is-on" : ""}`} aria-pressed={filter.player === i}
                onClick={() => set({ player: filter.player === i ? null : i })}>
                <span className={`player-swatch pos-p${i % PLAYER_COLOURS}`} aria-hidden="true" />
                {p.name}
                <span className="player-count" title="Rounds where this player has a position at this moment">{alive.get(i) ?? 0}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="fine">
          {scope.size} rounds as {sideWord}. The number beside each player is how many of them still have a position at {roundClock(t)}.
        </p>
      </aside>

      <div className="panel positions-main" onKeyDown={onKey} tabIndex={-1} ref={panel}>
        <div className="positions-viewbar">
          <ViewSwitch value={view} options={VIEWS} onChange={setView} legend="Map view" />
          <FullScreenButton target={panel} />
        </div>
        {view === "3d" && scene3d ? (
          <div className="positions-3d" tabIndex={0} aria-label="Positions in 3D. Space plays or pauses; arrow keys move 2 seconds.">
            <Suspense fallback={<div className="board3d board3d-loading">Loading the 3D view</div>}>
              <ColumnsScene geometry={data.geometry} cellCm={HEAT_CELL_CM} sets={scene3d.sets} max={1} markers={scene3d.markers}
                label={`${compare ? `Won and lost rounds side by side` : `${scope.size} rounds`} on ${mapName(data.map)} at ${roundClock(t)}, as columns: taller where more rounds had a player`} />
            </Suspense>
            <div className="replay-clock">{roundClock(t)}</div>
          </div>
        ) : (
          <div className={compare ? "positions-pair" : "positions-single"} tabIndex={0}
            aria-label="Positions map. Space plays or pauses; arrow keys move 2 seconds.">
            {compare ? (
              <>
                <PositionsMap {...shared} marks={split.won} spots={[]} diffs={diffs} rounds={split.wonTotal} title={`Won: ${split.wonTotal} rounds`} />
                <PositionsMap {...shared} marks={split.lost} spots={[]} diffs={diffs} rounds={split.lostTotal} title={`Lost: ${split.lostTotal} rounds`} />
              </>
            ) : (
              <PositionsMap {...shared} marks={marks} spots={spots} diffs={[]} rounds={scope.size} />
            )}
          </div>
        )}
        <div className="replay-controls">
          <button type="button" className="button button-primary button-play" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d={playing ? "M7 5h4v14H7ZM13 5h4v14h-4Z" : "M7 4l13 8l-13 8Z"} />
            </svg>
          </button>
          <div className="scrubber">
            <input type="range" min={start} max={end} step={500} value={Math.round(t / 500) * 500} aria-label="Round time"
              aria-valuetext={roundClock(t)}
              onChange={(e) => {
                setPlaying(false);
                seek(Number(e.target.value));
              }} />
          </div>
        </div>
        <div className="chip-row positions-moments">
          {MOMENTS.map(([ms, label]) => (
            <button key={ms} type="button" className={`chip chip-small${Math.abs(t - ms) < 250 ? " is-on" : ""}`}
              onClick={() => {
                setPlaying(false);
                seek(ms);
              }}>
              {label}
            </button>
          ))}
        </div>
        {view === "3d" ? (
          <p className="fine replay-legend">
            Each column is a 4 m square; its height is the share of rounds with a player standing there at the time shown
            {compare ? ", green for won rounds and brown for lost rounds, side by side" : ""}. Squares reached in only one round are left
            out. Full height means every round, on a square-root scale so quieter spots still show, and the scale stays the same as the
            clock plays.{" "}
            {compare ? "Lettered rings are the clear differences listed beside the map." : "Numbered rings are the three most used spots."}
          </p>
        ) : (
          <p className="fine replay-legend">
            Each dot is one player in one round at the time shown, coloured by player; click a dot to open that round. The shading
            shows where positions pile up{compare ? ", on the same scale in both maps" : ""}. Space plays or pauses; arrow keys move 2
            seconds. Round time counts from when the barriers drop; a player has no dot after they die.
          </p>
        )}
      </div>

      {compare ? (
        <aside className="panel positions-spots-panel" aria-label="Where won and lost rounds differ">
          <h2>Won vs lost at {roundClock(t)}</h2>
          {tooFew ? (
            <Empty>
              Comparing needs at least {MIN_COMPARE_ROUNDS} won and {MIN_COMPARE_ROUNDS} lost rounds; these filters give {split.wonTotal} won
              and {split.lostTotal} lost.
            </Empty>
          ) : diffs.length === 0 ? (
            <Empty>
              No spot differs clearly between won and lost rounds at this moment (a gap of {Math.round(MIN_GAP * 100)} points or more that
              the number of rounds supports). Try another moment or play the clock.
            </Empty>
          ) : (
            <ol className="spot-list">
              {diffs.map((d, i) => (
                <li key={`${d.cx},${d.cy}`}>
                  <span className={`spot-rank ${d.gap > 0 ? "is-won" : "is-lost"}`}>{letter(i)}</span>
                  <span>
                    {d.gap > 0 ? "More in won rounds" : "More in lost rounds"}: a player stood here in <strong>{d.won}</strong> of {d.wonTotal} won
                    rounds ({pctOf(d.won, d.wonTotal)}) and <strong>{d.lost}</strong> of {d.lostTotal} lost rounds ({pctOf(d.lost, d.lostTotal)}).
                  </span>
                </li>
              ))}
            </ol>
          )}
          {!tooFew && (
            <div className="clear-moments">
              <h3>Moments with a clear difference</h3>
              {clearMoments.length === 0 ? (
                <p className="fine">None in this round window for these filters.</p>
              ) : (
                <div className="chip-row">
                  {clearMoments.map((m) => (
                    <button key={m.t} type="button" className={`chip chip-small${Math.abs(t - m.t) < 250 ? " is-on" : ""}`}
                      title={`${m.n} spot${m.n === 1 ? "" : "s"}`}
                      onClick={() => {
                        setPlaying(false);
                        seek(m.t);
                      }}>
                      {roundClock(m.t)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <p className="fine">
            Green spots were used more in rounds they won, red spots more in rounds they lost. A spot is a 6 m square and counts a
            round once. A spot is listed only when the gap is at least {Math.round(MIN_GAP * 100)} points and a two-proportion test
            puts it beyond chance at the 5% level. Many spots are checked at once and a position can go with winning without causing
            it, so treat these as leads to watch in Round Replay, not tested findings.
          </p>
        </aside>
      ) : (
        <aside className="panel positions-spots-panel" aria-label="Most used spots">
          <h2>Most used spots at {roundClock(t)}</h2>
          {spots.length === 0 ? (
            <Empty>No spot is shared by two rounds at this moment.</Empty>
          ) : (
            <ol className="spot-list">
              {spots.map((s, i) => (
                <li key={`${s.cx},${s.cy}`}>
                  <span className="spot-rank">{i + 1}</span>
                  <span>
                    A player stood here in <strong>{s.rounds}</strong> of {scope.size} rounds ({pctOf(s.rounds, scope.size)}).
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="fine">Spots are 6 m squares; a spot counts a round once, however many players stood in it.</p>
        </aside>
      )}
    </div>
  );
}
