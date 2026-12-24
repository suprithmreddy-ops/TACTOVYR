import { lazy, Suspense, useMemo, useState } from "react";
import type { Context } from "../App";
import { abilityName, mapName, pct, sideName } from "../lib/format";
import { density, EMPTY_FILTER, filterCasts } from "../lib/tactical";
import type { Finding, TacticalData } from "../lib/types";
import { useData } from "../lib/useData";
import { MapCanvas } from "./MapCanvas";
import { has3d, ViewSwitch } from "./ViewSwitch";

const ColumnsScene = lazy(() => import("../three/ColumnsScene").then((m) => ({ default: m.ColumnsScene })));
const VIEWS: [View, string][] = [["2d", "2D"], ["3d", "3D"]];
type View = "2d" | "3d";
/** Cast counts from pale to deep blue; the habit spot is ringed in yellow. */
const BLUE = { low: 0x9fc2e6, high: 0x0e2a4a };
const FEATURED_VIEW = { az: -0.5, el: 0.9, dist: 2.05 };

const HEAT_CELL_CM = 400;

/** The team's habit with the most held-out evidence, drawn on its map. */
export function FeaturedFinding({ ctx, finding, teamName }: { ctx: Context; finding: Finding; teamName: string }) {
  const data = useData<TacticalData>("tactical", { team_id: finding.team_id, map: finding.map });
  const [view, setView] = useState<View>("2d");
  const d = finding.discovery;
  const h = finding.heldout;
  return (
    <section className="panel featured" aria-labelledby="featured-title">
      <div className="featured-text">
        <p className="featured-kicker">Strongest habit that held</p>
        <h2 id="featured-title" className="featured-title">
          {abilityName(finding.ability)} from the same spot on {mapName(finding.map)} {sideName(finding.side).toLowerCase()}
        </h2>
        <p className="featured-sentence">
          {teamName} did it in {d.rounds_with} of {d.rounds_total} rounds when the habit was found, and kept doing it in{" "}
          {h.rounds_with} of {h.rounds_total} rounds of later matches.
        </p>
        <dl className="featured-figures">
          <div>
            <dt>When found</dt>
            <dd className="featured-value">{pct(d.frequency)}</dd>
          </div>
          <div className="is-held">
            <dt>Later matches</dt>
            <dd className="featured-value">{pct(h.frequency)}</dd>
          </div>
          <div>
            <dt>Other teams, later</dt>
            <dd className="featured-value featured-value-muted">{pct(h.league_frequency)}</dd>
          </div>
        </dl>
        <p className="muted">
          The same ability cast from the same 8 m spot in the buy phase or first 25 seconds. Found in early matches, then
          checked on later matches that played no part in finding it.
        </p>
        <div className="featured-actions">
          <button type="button" className="button button-primary" onClick={() => ctx.go("replay", { map: finding.map, side: finding.side, ability: finding.ability, cx: String(finding.cell[0]), cy: String(finding.cell[1]) })}>
            Watch it happen
          </button>
          <button type="button" className="button button-quiet" onClick={() => ctx.go("tactical", { map: finding.map, finding: `${finding.side}:${finding.ability}:${finding.cell[0]}:${finding.cell[1]}` })}>
            Open on the Tactical Map
          </button>
          <button type="button" className="link-button" onClick={() => ctx.go("validation")}>
            How this was checked
          </button>
        </div>
      </div>
      <div className="featured-map">
        {has3d() && (
          <div className="featured-viewbar">
            <ViewSwitch value={view} options={VIEWS} onChange={setView} legend="Map view" />
          </div>
        )}
        {data.state === "ready" ? (
          <FeaturedMap data={data.data} finding={finding} view={view} />
        ) : (
          <div className="featured-map-placeholder" />
        )}
      </div>
    </section>
  );
}

function FeaturedMap({ data, finding, view }: { data: TacticalData; finding: Finding; view: View }) {
  const heat = useMemo(() => {
    const casts = filterCasts(data, { ...EMPTY_FILTER, side: finding.side, ability: finding.ability }).filter(
      (c) => c[3] >= data.pattern_window[0] && c[3] < data.pattern_window[1],
    );
    return density(casts, HEAT_CELL_CM).map((c) => ({ cx: c.cx, cy: c.cy, value: c.rounds, title: `${c.rounds} rounds` }));
  }, [data, finding]);
  const label = `${abilityName(finding.ability)} casts by ${data.team_name} on ${mapName(finding.map)}, ${sideName(finding.side).toLowerCase()} side`;
  if (view === "3d") {
    const max = Math.max(1, ...heat.map((c) => c.value));
    // The tag sits above the tallest column inside the habit's spot.
    const inSpot = heat.filter(
      (c) =>
        Math.floor((c.cx * HEAT_CELL_CM) / data.pattern_cell_cm) === finding.cell[0] &&
        Math.floor((c.cy * HEAT_CELL_CM) / data.pattern_cell_cm) === finding.cell[1],
    );
    const top = Math.max(0, ...inSpot.map((c) => c.value));
    return (
      <Suspense fallback={<div className="board3d board3d-loading">Loading the 3D view</div>}>
        <ColumnsScene geometry={data.geometry} cellCm={HEAT_CELL_CM} max={max} spin quiet view={FEATURED_VIEW}
          sets={[{ cells: heat, colour: BLUE }]}
          markers={[{ cx: finding.cell[0], cy: finding.cell[1], cellCm: data.pattern_cell_cm, text: "Recurring cast location", value: top }]}
          label={`${label}, in 3D: taller columns where they cast it in more rounds`} />
      </Suspense>
    );
  }
  return (
    <MapCanvas
      geometry={data.geometry}
      heatCellCm={HEAT_CELL_CM}
      heat={heat}
      points={[]}
      highlights={[{ cx: finding.cell[0], cy: finding.cell[1], cellCm: data.pattern_cell_cm, label: "Recurring cast location", active: true }]}
      label={label}
      width={620}
    />
  );
}
