import { useMemo, useState } from "react";
import type { Context } from "../App";
import { MapCanvas, type HeatCell, type Highlight, type MapPoint } from "../components/MapCanvas";
import { Empty, Load } from "../components/States";
import { abilityName, interval, mapName, pct, sideName, titleCase } from "../lib/format";
import { cellStats, density, EMPTY_FILTER, filterCasts, filterEngagements, roundsInScope, type BuyFilter, type CastFilter } from "../lib/tactical";
import type { Pattern, TacticalData } from "../lib/types";
import { useData } from "../lib/useData";
import { tacticalTakeaway } from "../lib/takeaways";
import { Takeaway } from "../components/Takeaway";

const HEAT_CELL_CM = 400;
const MAX_POINTS = 2500;

export function TacticalPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const data = useData<TacticalData>("tactical", { team_id: ctx.teamId, map: ctx.map, splits: ctx.split }, Boolean(ctx.map));
  return (
    <section className="page">
      <h1 className="page-title">Tactical Map</h1>
      <p className="lede">
        Where {team?.name} cast utility and where their duels happened. Positions are cast positions and kill positions; landing
        points are not in the data.
      </p>
      {!ctx.map ? (
        <div className="panel">
          <h2>Choose a map</h2>
          <div className="chip-row">
            {team?.maps.map((m) => (
              <button key={m} type="button" className="chip" onClick={() => ctx.go("tactical", { map: m })}>
                {mapName(m)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Load data={data} what="map data">
          {(d) => (
            <>
              <Takeaway lines={tacticalTakeaway(d)} />
              <TacticalWorkspace data={d} ctx={ctx} />
            </>
          )}
        </Load>
      )}
    </section>
  );
}

const BUY_OPTIONS: [BuyFilter, string][] = [
  ["all", "All"],
  ["pistol", "Pistol"],
  ["eco", "Eco"],
  ["half", "Half buy"],
  ["full", "Full buy"],
];

function patternKey(p: Pattern) {
  return `${p.side}:${p.ability}:${p.cell[0]}:${p.cell[1]}`;
}

function TacticalWorkspace({ data, ctx }: { data: TacticalData; ctx: Context }) {
  const [filter, setFilter] = useState<CastFilter>(EMPTY_FILTER);
  const [layers, setLayers] = useState({ heat: true, casts: false, duels: false });
  const findingParam = ctx.params.get("finding");
  const initialPattern = useMemo(
    () => (findingParam ? data.patterns.find((p) => patternKey(p) === findingParam) ?? null : null),
    [findingParam, data.patterns],
  );
  const [selected, setSelected] = useState<string | null>(initialPattern ? patternKey(initialPattern) : null);

  const casts = useMemo(() => filterCasts(data, filter), [data, filter]);
  const duels = useMemo(() => filterEngagements(data, filter), [data, filter]);
  const heat: HeatCell[] = useMemo(() => {
    const cells = density(casts, HEAT_CELL_CM);
    const peak = Math.max(1, ...cells.map((c) => c.rounds));
    // Cells used in under a tenth of the busiest cell's rounds are left undrawn to keep hotspots readable.
    return cells
      .filter((c) => c.rounds >= Math.max(2, peak * 0.1))
      .map((c) => ({
        cx: c.cx,
        cy: c.cy,
        value: c.rounds,
        title: `${c.casts} casts in ${c.rounds} rounds`,
      }));
  }, [casts]);
  const agents = [...new Set(data.abilities.map((a) => a.agent).filter(Boolean))].sort();
  const abilities = data.abilities
    .filter((a) => (!filter.agent || a.agent === filter.agent) && (!filter.category || a.category === filter.category))
    .map((a) => a.ability)
    .filter((a, i, all) => all.indexOf(a) === i)
    .sort();
  const categories = [...new Set(data.abilities.map((a) => a.category))].sort();
  const patterns = data.patterns.filter((p) => filter.side === "all" || p.side === filter.side);
  const active = patterns.find((p) => patternKey(p) === selected) ?? null;
  const activeStats = active
    ? cellStats(
        data,
        filterCasts(data, { ...EMPTY_FILTER, side: active.side, ability: active.ability }).filter(
          (c) => c[3] >= data.pattern_window[0] && c[3] < data.pattern_window[1],
        ),
        active.cell,
        data.pattern_cell_cm,
        { ...EMPTY_FILTER, side: active.side },
      )
    : null;

  const points: MapPoint[] = [];
  if (layers.casts) {
    for (const c of casts.slice(0, MAX_POINTS)) {
      const a = data.abilities[c[2]];
      const r = data.rounds[c[0]];
      points.push({
        x: c[4], y: c[5], kind: "cast",
        title: `${a ? abilityName(a.ability) : "Ability"}, round ${r?.round_no ?? ""} on ${r?.date ?? ""}. Click to watch the round.`,
        onSelect: r ? () => ctx.go("replay", { map: data.map, game: r.game_id, round: String(r.round_no) }) : undefined,
      });
    }
  }
  if (layers.duels) {
    for (const e of duels.slice(0, MAX_POINTS)) {
      const player = data.players[e[1]]?.name ?? "player";
      const r = data.rounds[e[0]];
      points.push({
        x: e[6], y: e[7], kind: e[2] ? "won" : "lost",
        title: `${player} ${e[2] ? "won" : "lost"} a duel (${data.weapons[e[4]] ?? "unknown"}), round ${r?.round_no ?? ""}. Click to watch the round.`,
        onSelect: r ? () => ctx.go("replay", { map: data.map, game: r.game_id, round: String(r.round_no) }) : undefined,
      });
    }
  }
  const highlights: Highlight[] = patterns.map((p, index) => ({
    rank: index + 1,
    cx: p.cell[0],
    cy: p.cell[1],
    cellCm: data.pattern_cell_cm,
    label: `${abilityName(p.ability)}, ${sideName(p.side)}: ${p.rounds_with} of ${p.rounds_total} rounds`,
    active: patternKey(p) === selected,
    onSelect: () => setSelected(patternKey(p) === selected ? null : patternKey(p)),
  }));
  const update = (patch: Partial<CastFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const matches = [...new Map(data.rounds.map((r) => [r.series_id, r.date])).entries()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
  const firstDate = data.rounds[0]?.date ?? "";
  const lastDate = data.rounds[data.rounds.length - 1]?.date ?? "";
  const coverage = data.coverage;
  // Round counts per type within the other round filters, so the numbers match the map.
  const buyCounts = new Map<string, number>();
  let roundsInView = 0;
  for (const index of roundsInScope(data, { ...filter, buy: "all" })) {
    const buy = data.rounds[index]?.buy ?? "";
    buyCounts.set(buy, (buyCounts.get(buy) ?? 0) + 1);
    roundsInView += 1;
  }

  return (
    <div className="workspace">
      <form className="filters panel" aria-label="Map filters" onSubmit={(e) => e.preventDefault()}>
        <fieldset className="segmented">
          <legend>Side</legend>
          {(["all", "attacker", "defender"] as const).map((s) => (
            <label key={s} className={filter.side === s ? "is-on" : ""}>
              <input type="radio" name="side" checked={filter.side === s} onChange={() => update({ side: s })} />
              {s === "all" ? "Both" : sideName(s)}
            </label>
          ))}
        </fieldset>
        <fieldset className="segmented segmented-wrap">
          <legend>Round type</legend>
          {BUY_OPTIONS.map(([value, label]) => (
            <label key={value} className={filter.buy === value ? "is-on" : ""}>
              <input type="radio" name="buy" checked={filter.buy === value} onChange={() => update({ buy: value })} />
              {label}
              <span className="segment-count">{value === "all" ? roundsInView : buyCounts.get(value) ?? 0}</span>
            </label>
          ))}
        </fieldset>
        <label>
          <span>Round phase</span>
          <select value={filter.phase} onChange={(e) => update({ phase: e.target.value as CastFilter["phase"] })}>
            <option value="all">Whole round</option>
            <option value="setup">Buy phase</option>
            <option value="opening">First 25 seconds</option>
            <option value="late">After 25 seconds</option>
          </select>
        </label>
        <label>
          <span>Player</span>
          <select value={filter.player ?? ""} onChange={(e) => update({ player: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">All players</option>
            {data.players.map((p, i) => (
              <option key={p.id} value={i}>{p.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Agent</span>
          <select value={filter.agent ?? ""} onChange={(e) => update({ agent: e.target.value || null, ability: null })}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a} value={a}>{titleCase(a)}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Utility type</span>
          <select value={filter.category ?? ""} onChange={(e) => update({ category: e.target.value || null, ability: null })}>
            <option value="">All types</option>
            {categories.map((c) => (
              <option key={c} value={c}>{titleCase(c)}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Ability</span>
          <select value={filter.ability ?? ""} onChange={(e) => update({ ability: e.target.value || null })}>
            <option value="">All abilities</option>
            {abilities.map((a) => (
              <option key={a} value={a}>{abilityName(a)}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Match</span>
          <select value={filter.series ?? ""} onChange={(e) => update({ series: e.target.value || null })}>
            <option value="">All {matches.length} matches</option>
            {matches.map(([series, date]) => (
              <option key={series} value={series}>{date}, series {series}</option>
            ))}
          </select>
        </label>
        <div className="date-range">
          <label>
            <span>From</span>
            <input type="date" min={firstDate} max={lastDate} value={filter.dateFrom ?? ""} onChange={(e) => update({ dateFrom: e.target.value || null })} />
          </label>
          <label>
            <span>To</span>
            <input type="date" min={firstDate} max={lastDate} value={filter.dateTo ?? ""} onChange={(e) => update({ dateTo: e.target.value || null })} />
          </label>
        </div>
        <fieldset className="layers">
          <legend>Show</legend>
          <label><input type="checkbox" checked={layers.heat} onChange={(e) => setLayers({ ...layers, heat: e.target.checked })} /> Cast density</label>
          <label><input type="checkbox" checked={layers.casts} onChange={(e) => setLayers({ ...layers, casts: e.target.checked })} /> Individual casts</label>
          <label><input type="checkbox" checked={layers.duels} onChange={(e) => setLayers({ ...layers, duels: e.target.checked })} /> Duel positions</label>
        </fieldset>
        <button type="button" className="link-button" onClick={() => setFilter(EMPTY_FILTER)}>Clear filters</button>
      </form>

      <div className="map-column">
        <div className="panel map-panel">
          <MapCanvas
            geometry={data.geometry}
            heatCellCm={HEAT_CELL_CM}
            heat={layers.heat ? heat : []}
            points={points}
            highlights={highlights}
            label={`${mapName(data.map)} schematic with ${casts.length} filtered casts`}
          />
          <ul className="legend" aria-label="Legend">
            <li><span className="key key-floor" />Observed area (all teams)</li>
            {layers.heat && <li><span className="key key-heat" />Rounds with a cast in a 4 m cell (darker is more)</li>}
            <li><span className="key key-pattern" />Recurring cast location ({data.pattern_cell_cm / 100} m)</li>
            {layers.casts && <li><span className="key key-cast" />Cast position</li>}
            {layers.duels && <li><span className="key key-won" />Duel won</li>}
            {layers.duels && <li><span className="key key-lost" />Duel lost</li>}
          </ul>
          <p className="fine">
            Schematic built from observed positions; it is not an official map image.{(layers.casts || layers.duels) && " Click a point to watch its round."} {casts.length} casts in {new Set(casts.map((c) => c[0])).size} of {roundsInScope(data, filter).length} rounds in scope match the filters.
            {coverage.low_rate > 0 && ` ${pct(coverage.low_rate / Math.max(1, coverage.casts))} of casts come from once-per-second tracking and can be off by several metres.`}
            {(data.casts_truncated || data.engagements_truncated) && " The result was capped; narrow the period to see everything."}
          </p>
        </div>
      </div>

      <aside className="panel patterns" aria-label="Recurring patterns">
        <h2>Recurring cast locations</h2>
        <p className="fine">
          Same ability from the same {data.pattern_cell_cm / 100} m cell, in the buy phase or first 25 seconds, in at least {pct(data.pattern_min_frequency)} of rounds and clearly more often than other teams.
          Computed for the period chosen in the top bar; the map filters do not change this list.
        </p>
        {active && activeStats && (
          <div className="pattern-detail" aria-live="polite">
            <h3>{abilityName(active.ability)}, {sideName(active.side)}</h3>
            <p>
              Seen in <strong>{active.rounds_with}</strong> of {active.rounds_total} rounds ({pct(active.frequency)}, interval {interval(active.frequency_ci)}), across {active.series_with} series. Other teams: {pct(active.league_frequency)}.
            </p>
            <p>
              Round win rate {pct(active.win_rate_with)} when it happened, {pct(active.win_rate_without)} over the other {active.rounds_without} rounds.
            </p>
            <p className="fine">Recomputed in the browser from the same casts: {activeStats.roundsWith} of {activeStats.roundsInScope} rounds.</p>
            <button type="button" className="button" onClick={() => ctx.go("replay", { map: data.map, side: active.side, ability: active.ability, cx: String(active.cell[0]), cy: String(active.cell[1]) })}>
              Watch these rounds
            </button>
          </div>
        )}
        {patterns.length === 0 ? (
          <Empty>No location passed the thresholds for these matches. Try another period or both sides.</Empty>
        ) : (
          <ol className="pattern-list">
            {patterns.map((p, index) => (
              <li key={patternKey(p)}>
                <button type="button" aria-pressed={patternKey(p) === selected} onClick={() => setSelected(patternKey(p) === selected ? null : patternKey(p))}>
                  <span className="pattern-rank" aria-hidden="true">{index + 1}</span>
                  <span className="pattern-name">{abilityName(p.ability)}</span>
                  <span className="pattern-meta">{sideName(p.side)}, {p.rounds_with}/{p.rounds_total} rounds</span>
                  <span className="pattern-rate">{pct(p.frequency)}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className="fine">
          {coverage.series} series, {coverage.rounds} rounds, {coverage.first_match} to {coverage.last_match}.
        </p>
      </aside>
    </div>
  );
}
