import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Context } from "../App";
import { ReplayCanvas } from "../components/ReplayCanvas";
import { Empty, Load } from "../components/States";
import { has3d, ViewSwitch } from "../components/ViewSwitch";
import { bringIntoView, FullScreenButton } from "../components/FullScreen";
import { abilityName, mapName, sideName, SPLIT_LABEL, titleCase } from "../lib/format";
import { buildTimelines, healthAt, isAlive, REPLAY_START_MS, roundClock, roundDeaths } from "../lib/replay";
import type { ReplayData, RoundList, RoundListRow, Side } from "../lib/types";
import { useData } from "../lib/useData";

const ReplayScene = lazy(() => import("../three/ReplayScene").then((m) => ({ default: m.ReplayScene })));

type ReplayView = "2d" | "3d" | "tower";
const VIEWS: [ReplayView, string][] = [["2d", "2D"], ["3d", "3D"], ["tower", "Time tower"]];
/** The chosen view carries over from round to round. */
let lastView: ReplayView = "2d";

const SPEEDS = [1, 2, 4] as const;
const BUY_LABEL: Record<string, string> = { pistol: "Pistol", eco: "Eco", half: "Half buy", full: "Full buy" };
const WIN_LABEL: Record<string, string> = {
  opponentEliminated: "elimination",
  bombExploded: "spike detonated",
  bombDefused: "spike defused",
  timeExpired: "time ran out",
};

function habitFrom(params: URLSearchParams) {
  const side = params.get("side");
  const ability = params.get("ability");
  const cx = params.get("cx");
  const cy = params.get("cy");
  if ((side !== "attacker" && side !== "defender") || !ability || cx === null || cy === null) return null;
  if (!/^-?\d{1,4}$/.test(cx) || !/^-?\d{1,4}$/.test(cy)) return null;
  return { side: side as Side, ability, cx, cy };
}

export function ReplayPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const habit = habitFrom(ctx.params);
  const list = useData<RoundList>(
    "rounds",
    { team_id: ctx.teamId, map: ctx.map, splits: ctx.split, side: habit?.side, ability: habit?.ability, cx: habit?.cx, cy: habit?.cy },
    Boolean(ctx.map),
  );
  return (
    <section className="page">
      <h1 className="page-title">Round Replay</h1>
      <p className="lede">
        Watch {team?.name}&apos;s rounds play out: every player&apos;s movement, utility, damage and kills on the map, from the
        positions recorded in the match data.
      </p>
      {!ctx.map ? (
        <div className="panel">
          <h2>Choose a map</h2>
          <div className="chip-row">
            {team?.maps.map((m) => (
              <button key={m} type="button" className="chip" onClick={() => ctx.go("replay", { map: m })}>
                {mapName(m)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Load data={list} what="rounds">
          {(l) => <ReplayWorkspace key={`${l.team_id}:${l.map}:${habit ? `${habit.side}:${habit.ability}:${habit.cx}:${habit.cy}` : ""}`} list={l} ctx={ctx} />}
        </Load>
      )}
    </section>
  );
}

function ReplayWorkspace({ list, ctx }: { list: RoundList; ctx: Context }) {
  const habit = list.habit;
  const [onlyHabit, setOnlyHabit] = useState(habit !== null);
  const [side, setSide] = useState<Side | "all">(habit?.side ?? "all");
  const visible = list.rounds.filter((r) => r.has_track && (!onlyHabit || r.habit) && (side === "all" || r.side === side));
  const requested = list.rounds.find((r) => r.game_id === ctx.params.get("game") && String(r.round_no) === ctx.params.get("round"));
  const current = requested ?? visible[0] ?? null;
  const habitParams = habit ? { side: habit.side, ability: habit.ability, cx: String(habit.cell[0]), cy: String(habit.cell[1]) } : {};
  const select = (r: RoundListRow) => ctx.go("replay", { ...habitParams, game: r.game_id, round: String(r.round_no) });
  const index = current ? visible.findIndex((r) => r.game_id === current.game_id && r.round_no === current.round_no) : -1;
  const habitCount = list.rounds.filter((r) => r.habit).length;

  const groups: { key: string; label: string; rows: RoundListRow[] }[] = [];
  for (const r of visible) {
    const key = r.game_id;
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: `${r.date}, vs ${r.opponent}${r.game_number ? `, map ${r.game_number}` : ""}`, rows: [] };
      groups.push(group);
    }
    group.rows.push(r);
  }

  return (
    <div className="replay-layout">
      <aside className="panel round-list" aria-label="Rounds">
        {habit && (
          <div className="habit-note">
            <p>
              Rounds where they cast <strong>{abilityName(habit.ability)}</strong> from the marked spot as {sideName(habit.side).toLowerCase()}:{" "}
              <strong>{habitCount}</strong> of {list.rounds.filter((r) => r.side === habit.side).length}.
            </p>
            <label className="toggle">
              <input type="checkbox" checked={onlyHabit} onChange={(e) => setOnlyHabit(e.target.checked)} /> Only these rounds
            </label>
          </div>
        )}
        <fieldset className="segmented">
          <legend>Side</legend>
          {(["all", "attacker", "defender"] as const).map((s) => (
            <label key={s} className={side === s ? "is-on" : ""}>
              <input type="radio" name="replay-side" checked={side === s} onChange={() => setSide(s)} />
              {s === "all" ? "Both" : sideName(s)}
            </label>
          ))}
        </fieldset>
        <p className="fine">{visible.length} rounds</p>
        <div className="round-scroll">
          {groups.length === 0 && <Empty>No rounds match these filters.</Empty>}
          {groups.map((g) => (
            <div key={g.key} className="round-group">
              <h3>{g.label}</h3>
              <ol>
                {g.rows.map((r) => {
                  const active = current?.game_id === r.game_id && current.round_no === r.round_no;
                  return (
                    <li key={r.round_no}>
                      <button type="button" className={`round-row${active ? " is-active" : ""}`} aria-current={active ? "true" : undefined} onClick={() => select(r)}>
                        <span className="round-no">R{r.round_no}</span>
                        <span className="round-score">{r.score_team}–{r.score_opponent}</span>
                        <span className="round-buy">{BUY_LABEL[r.buy] ?? r.buy}</span>
                        <span className={`round-result ${r.won ? "is-won" : "is-lost"}`}>{r.won ? "Won" : "Lost"}</span>
                        {r.habit && <span className="habit-dot" title="Habit seen in this round" aria-label="habit seen" />}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      </aside>
      {current ? (
        <RoundView
          key={`${current.game_id}:${current.round_no}`}
          row={current}
          ctx={ctx}
          habit={habit}
          onPrev={index > 0 ? () => select(visible[index - 1] as RoundListRow) : null}
          onNext={index >= 0 && index < visible.length - 1 ? () => select(visible[index + 1] as RoundListRow) : null}
        />
      ) : (
        <div className="panel">
          <Empty>Choose a round from the list.</Empty>
        </div>
      )}
    </div>
  );
}

interface RoundViewProps {
  row: RoundListRow;
  ctx: Context;
  habit: RoundList["habit"];
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}

function RoundView({ row, ctx, habit, onPrev, onNext }: RoundViewProps) {
  const data = useData<ReplayData>("round", { game_id: row.game_id, round_no: row.round_no });
  return (
    <Load data={data} what="round">
      {(d) => <Player data={d} row={row} ctx={ctx} habit={habit} onPrev={onPrev} onNext={onNext} />}
    </Load>
  );
}

function Player({ data, row, ctx, habit, onPrev, onNext }: RoundViewProps & { data: ReplayData }) {
  const lines = useMemo(() => buildTimelines(data), [data]);
  const end = Math.max(data.duration_ms + 1500, 5000);
  const teamOf = new Map(data.players.map((p) => [p.player_id, p.team_id]));
  const habitT = habit
    ? data.casts.find(
        (c) =>
          teamOf.get(c.player_id) === ctx.teamId &&
          c.ability === habit.ability &&
          Math.floor(c.x / habit.cell_cm) === habit.cell[0] &&
          Math.floor(c.y / habit.cell_cm) === habit.cell[1],
      )?.t_ms
    : undefined;
  // Buy-phase habits (a Turret placed before the barriers drop) are the moment to see, so start just before them.
  // Whole tenths of a second keep the slider's steps aligned with its start.
  const start = habitT !== undefined ? Math.min(REPLAY_START_MS, Math.floor((habitT - 2000) / 100) * 100) : REPLAY_START_MS;
  const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [t, setT] = useState(start);
  const [playing, setPlaying] = useState(!reduced);
  const [speed, setSpeed] = useState<number>(2);
  const [view, setViewState] = useState<ReplayView>(has3d() ? lastView : "2d");
  const panel = useRef<HTMLDivElement>(null);
  const setView = (v: ReplayView) => {
    lastView = v;
    setViewState(v);
    requestAnimationFrame(() => bringIntoView(panel.current));
  };
  const frame = useRef<number>(0);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = now - last;
      if (elapsed >= 33) {
        last = now;
        setT((prev) => Math.min(end, prev + elapsed * speed));
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, speed, end]);

  useEffect(() => {
    if (playing && t >= end) setPlaying(false);
  }, [playing, t, end]);

  const seek = (value: number) => setT(Math.max(start, Math.min(end, value)));
  const onKey = (e: KeyboardEvent) => {
    // Buttons, sliders and option groups handle their own keys.
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === " ") {
      e.preventDefault();
      setPlaying((p) => !p);
    } else if (e.key === "ArrowRight") {
      seek(t + 5000);
    } else if (e.key === "ArrowLeft") {
      seek(t - 5000);
    }
  };
  const toggle = () => {
    if (!playing && t >= end) setT(start);
    setPlaying(!playing);
  };

  const sideOf = new Map(data.players.map((p) => [p.player_id, p.side]));
  const nameOf = new Map(data.players.map((p) => [p.player_id, p.player_name]));
  // The feed: kills, plus deaths that were not kills by an opponent and players who came back.
  type FeedEntry =
    | { t: number; type: "kill"; kill: (typeof data.kills)[number] }
    | { t: number; type: "team" | "self"; victim: string; killer: string | null }
    | { t: number; type: "revive"; player: string };
  const entries: FeedEntry[] = [
    ...data.kills.map((kill) => ({ t: kill.t_ms, type: "kill" as const, kill })),
    ...roundDeaths(data)
      .filter((d) => d.kind !== "kill")
      .map((d) => ({ t: d.t, type: d.kind as "team" | "self", victim: d.victim, killer: d.killer })),
    ...(data.track?.revives ?? []).flatMap(([rt, i]) => {
      const player = data.track?.players[i];
      return player ? [{ t: rt, type: "revive" as const, player }] : [];
    }),
  ].sort((a, b) => a.t - b.t);
  const feed = entries.filter((e) => e.t <= t);
  const finished = t >= data.duration_ms;
  const winner = data.winner_team_id === data.attacker_team_id ? data.attacker_name : data.defender_name;
  const span = end - start;
  const pos = (ms: number) => `${(((Math.min(end, Math.max(start, ms)) - start) / span) * 100).toFixed(2)}%`;
  const plant = data.track?.spike.find(([, kind]) => kind === "plant");

  const overlay = (
    <>
      <div className="replay-clock" aria-live="off">{roundClock(t)}</div>
      {finished && (
        <div className="replay-result" role="status">
          {winner} won the round ({WIN_LABEL[data.win_type] ?? titleCase(data.win_type)})
        </div>
      )}
    </>
  );

  return (
    <div className="replay-stage" onKeyDown={onKey} tabIndex={-1}>
      <div className="panel replay-main" ref={panel}>
        <header className="replay-head">
          <div className="scoreline">
            <span className="team side-attacker">
              <span className="team-side">Attack</span>
              {data.attacker_name}
            </span>
            <span className="score">
              {data.score_attacker}
              <span aria-hidden="true">:</span>
              {data.score_defender}
            </span>
            <span className="team side-defender">
              <span className="team-side">Defence</span>
              {data.defender_name}
            </span>
          </div>
          <div className="replay-info">
            <p className="fine">
              Round {data.round_no}, {mapName(data.map)}, {data.date}, {data.event} ({SPLIT_LABEL[data.split] ?? data.split}). {BUY_LABEL[row.buy] ?? row.buy} for{" "}
              {ctx.meta.teams.find((x) => x.team_id === ctx.teamId)?.name}.
            </p>
            <div className="replay-viewbar">
              <ViewSwitch value={view} options={VIEWS} onChange={setView} legend="Replay view" />
              <FullScreenButton target={panel} />
            </div>
          </div>
        </header>
        <div className={`replay-map${view === "2d" ? "" : " is-3d"}`} tabIndex={0}
          aria-label="Round map. Space plays or pauses; arrow keys skip 5 seconds." onClick={view === "2d" ? () => toggle() : undefined}>
          {view === "2d" ? (
            <>
              <ReplayCanvas data={data} lines={lines} t={t} focusTeam={ctx.teamId} habit={habit ? { ability: habit.ability, cell: habit.cell, cell_cm: habit.cell_cm } : null} />
              {overlay}
            </>
          ) : (
            <Suspense fallback={<div className="board3d board3d-loading">Loading the 3D view</div>}>
              <ReplayScene data={data} lines={lines} t={t} mode={view} overlay={overlay}
                label={`${view === "tower" ? "Time tower" : "3D view"} of round ${data.round_no}, ${data.attacker_name} against ${data.defender_name} on ${mapName(data.map)}, at ${roundClock(t)}`} />
            </Suspense>
          )}
        </div>
        <div className="replay-controls">
          <button type="button" className="button button-icon" onClick={onPrev ?? undefined} disabled={!onPrev} aria-label="Previous round">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 5v14M19 5l-9 7l9 7Z" /></svg>
          </button>
          <button type="button" className="button button-primary button-play" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d={playing ? "M7 5h4v14H7ZM13 5h4v14h-4Z" : "M7 4l13 8l-13 8Z"} />
            </svg>
          </button>
          <button type="button" className="button button-icon" onClick={onNext ?? undefined} disabled={!onNext} aria-label="Next round">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M17 5v14M5 5l9 7l-9 7Z" /></svg>
          </button>
          <div className="scrubber">
            <div className="scrubber-marks" aria-hidden="true">
              {entries.map((e, i) => {
                if (e.type === "revive") return null;
                const who = e.type === "kill" ? e.kill.killer_id : (e.killer ?? e.victim);
                return <span key={i} className={`mark mark-kill side-${sideOf.get(who) ?? "unknown"}`} style={{ left: pos(e.t) }} />;
              })}
              {plant && <span className="mark mark-plant" style={{ left: pos(plant[0]) }} />}
              {habitT !== undefined && <span className="mark mark-habit" style={{ left: pos(habitT) }} />}
              <span className="mark mark-now" style={{ left: pos(t) }} />
            </div>
            <input type="range" min={start} max={end} step={100} value={Math.round(t)} aria-label="Round time"
              aria-valuetext={roundClock(t)} onChange={(e) => seek(Number(e.target.value))} />
          </div>
          <fieldset className="segmented speed">
            <legend className="sr-only">Speed</legend>
            {SPEEDS.map((s) => (
              <label key={s} className={speed === s ? "is-on" : ""}>
                <input type="radio" name="speed" checked={speed === s} onChange={() => setSpeed(s)} />
                {s}×
              </label>
            ))}
          </fieldset>
        </div>
        <p className="fine replay-legend">
          Space plays or pauses; arrow keys skip 5 seconds.{" "}
          {view === "2d" && (
            <>
              Dots are players (agent initials, health bar below, updated at each hit); lines behind them are the last three seconds of
              movement. X marks a death, including team kills and deaths to a player's own damage, and goes when a player is revived.
              Positions come from the match data and are joined smoothly between samples.
              {habit ? " The ringed spot is the habit's location." : ""}
            </>
          )}
          {view === "3d" && (
            <>
              The model is built from the match data: floor wherever players stood, walls on the empty squares next to it, so it
              follows where play happened rather than the exact level art. Bright lines are the last five seconds of movement and faint
              lines the path since the start. The dark arc around a player is their health, which drops the moment a hit lands; the
              player flashes white and the damage rises above them (yellow for a headshot). Each kill draws a tracer from killer to
              victim (yellow for the round's first kill). Rings mark where a player stood when they
              used an ability (where it landed is not in the data), X marks a death and the yellow diamond is the spike. With space
              control on, floor is tinted by the side of the nearest living player within 30 m. Click a player, or pick one from the
              list, to highlight them; Follow keeps the camera on them.
            </>
          )}
          {view === "tower" && (
            <>
              Height is the round clock: each line is one player climbing second by second from when the barriers drop, so steep
              stretches are running and flat ones are holding still. A line that ends at an X is a death; if the player is revived, their
              line starts again at the second they came back. The clear sheet is the
              current second; yellow frames mark every 20 seconds. Each kill is a rung across the tower from killer to victim at the second it
              happened, so fights and trades show as clusters of rungs.
            </>
          )}
        </p>
      </div>
      <aside className="replay-side">
        {(["attacker", "defender"] as const).map((s) => (
          <div key={s} className={`panel roster side-${s}`}>
            <h2>{s === "attacker" ? data.attacker_name : data.defender_name}</h2>
            <ul>
              {data.players
                .filter((p) => p.side === s)
                .map((p) => {
                  const line = lines.get(p.player_id);
                  const alive = line ? isAlive(line, t) : true;
                  const hp = line ? healthAt(line, t) : 100;
                  return (
                    <li key={p.player_id} className={alive ? "" : "is-dead"}>
                      <span className="roster-name">{p.player_name}</span>
                      <span className="roster-agent">{titleCase(p.agent ?? "")}</span>
                      <span className="roster-weapon">{titleCase(p.main_weapon ?? "")}</span>
                      <span className="roster-hp" role="meter" aria-label="Health" aria-valuemin={0} aria-valuemax={100}
                        aria-valuenow={alive ? hp : 0} aria-valuetext={alive ? `${hp} health` : "dead"}>
                        <span style={{ width: `${alive ? hp : 0}%` }} />
                      </span>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
        <div className="panel kill-feed">
          <h2>Kill feed</h2>
          {feed.length === 0 ? (
            <p className="fine">No deaths yet.</p>
          ) : (
            <ol>
              {feed.map((e, i) => {
                const name = (id: string | null) => (id ? nameOf.get(id) ?? "Unknown" : "Unknown");
                const side = (id: string | null) => `side-${(id && sideOf.get(id)) ?? "unknown"}`;
                if (e.type === "kill") {
                  const k = e.kill;
                  return (
                    <li key={i}>
                      <span className="feed-time">{roundClock(k.t_ms)}</span>
                      <span className={side(k.killer_id)}>{name(k.killer_id)}</span>
                      <span className="feed-weapon">{titleCase(k.weapon ?? "")}</span>
                      <span className={side(k.victim_id)}>{name(k.victim_id)}</span>
                      {k.first_kill && <span className="feed-first">First</span>}
                    </li>
                  );
                }
                if (e.type === "revive") {
                  return (
                    <li key={i}>
                      <span className="feed-time">{roundClock(e.t)}</span>
                      <span className={side(e.player)}>{name(e.player)}</span>
                      <span className="feed-weapon">is back in the round</span>
                    </li>
                  );
                }
                return (
                  <li key={i}>
                    <span className="feed-time">{roundClock(e.t)}</span>
                    {e.type === "team" ? (
                      <>
                        <span className={side(e.killer)}>{name(e.killer)}</span>
                        <span className="feed-weapon">team kill</span>
                        <span className={side(e.victim)}>{name(e.victim)}</span>
                      </>
                    ) : (
                      <>
                        <span className={side(e.victim)}>{name(e.victim)}</span>
                        <span className="feed-weapon">died to own damage</span>
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
