import { useState } from "react";
import type { Context } from "../App";
import { MapCanvas, type MapPoint } from "../components/MapCanvas";
import { RateBar } from "../components/RateBar";
import { Empty, Load } from "../components/States";
import { interval, mapName, pct, sideName, titleCase } from "../lib/format";
import type { OperatorData } from "../lib/types";
import { useData } from "../lib/useData";
import { operatorTakeaway } from "../lib/takeaways";
import { Takeaway } from "../components/Takeaway";

export function OperatorPage({ ctx }: { ctx: Context }) {
  const data = useData<OperatorData>("operator", { team_id: ctx.teamId, map: ctx.map, splits: ctx.split });
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  return (
    <section className="page">
      <h1 className="page-title">Operator Profiler</h1>
      <p className="lede">
        Who on {team?.name} starts rounds with an Operator, on which maps and buys, and where their Operator kills happen
        {ctx.map ? ` on ${mapName(ctx.map)}` : ""}.
      </p>
      <Load data={data} what="Operator data">
        {(d) => <OperatorWorkspace data={d} ctx={ctx} />}
      </Load>
    </section>
  );
}

function OperatorWorkspace({ data, ctx }: { data: OperatorData; ctx: Context }) {
  const [player, setPlayer] = useState<string>("");
  const holders = data.players.filter((p) => p.operator_rounds > 0);
  const points: MapPoint[] = data.engagements
    .filter((e) => !player || e.killer_id === player)
    .map((e) => ({
      x: e.x,
      y: e.y,
      kind: "operator",
      title: `${e.killer_name ?? "Player"}, ${sideName(e.side).toLowerCase()} round ${e.round_no}${e.first_kill ? ", opening kill" : ""}`,
    }));
  const hotspots = data.recurring_engagements.filter((h) => !ctx.map || h.map === ctx.map);

  return (
    <>
      <Takeaway lines={operatorTakeaway(data)} />
      <div className="panel">
        <h2>Players</h2>
        <p className="fine">
          Possession is read once per round, when the buy phase ends. An Operator kill proves the weapon was used at that moment;
          it does not show who kept it all round. {data.rounds} team rounds in scope.
        </p>
        <div className="table-wrap">
          <table tabIndex={0} className="table">
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col" className="num">Rounds</th>
                <th scope="col" className="num">With Operator</th>
                <th scope="col">Interval</th>
                <th scope="col" className="num">Attack</th>
                <th scope="col" className="num">Defence</th>
                <th scope="col" className="num">Full buys</th>
                <th scope="col" className="num">Earlier to later</th>
                <th scope="col" className="num">Operator kills</th>
                <th scope="col" className="num">Opening kills with it</th>
                <th scope="col" className="num">Rounds won when holding it</th>
              </tr>
            </thead>
            <tbody>
              {data.players.map((p) => (
                <tr key={p.player_id}>
                  <th scope="row">
                    {p.name}
                    {p.main_agent && <span className="muted"> {titleCase(p.main_agent)}</span>}
                  </th>
                  <td className="num">{p.rounds}</td>
                  <td className="num rate-cell">
                    <span>{p.operator_rounds} ({pct(p.operator_rate)})</span>
                    <RateBar value={p.operator_rate} tone="signal" label={`${p.name} started ${pct(p.operator_rate)} of rounds with an Operator`} />
                  </td>
                  <td className="muted nowrap">{interval(p.operator_rate_ci)}</td>
                  <td className="num">{pct(p.attack_operator_rate)}</td>
                  <td className="num">{pct(p.defense_operator_rate)}</td>
                  <td className="num">{pct(p.full_buy_operator_rate)}</td>
                  <td className="num">
                    {p.discovery_rounds && p.heldout_rounds ? `${pct(p.discovery_operator_rate)} to ${pct(p.heldout_operator_rate)}` : "n/a"}
                  </td>
                  <td className="num">{p.operator_kills}</td>
                  <td className="num">{p.operator_first_kills}</td>
                  <td className="num">{p.operator_rounds ? pct(p.operator_round_win_rate) : "n/a"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <h2>By map and side</h2>
        <div className="table-wrap">
          <table tabIndex={0} className="table compact">
            <thead>
              <tr>
                <th scope="col">Map</th>
                <th scope="col">Side</th>
                <th scope="col" className="num">Rounds with an Operator</th>
                <th scope="col" className="num">Full buys with one</th>
                <th scope="col" className="num">Full-buy win rate with / without</th>
              </tr>
            </thead>
            <tbody>
              {data.by_map.map((m) => (
                <tr key={`${m.map}-${m.side}`}>
                  <th scope="row">{mapName(m.map)}</th>
                  <td>{sideName(m.side)}</td>
                  <td className="num">{m.operator_rounds}/{m.rounds} ({pct(m.operator_rate)})</td>
                  <td className="num">{m.full_operator_rounds}/{m.full_rounds} ({pct(m.full_buy_operator_rate)})</td>
                  <td className="num">
                    {pct(m.full_win_rate_with_operator)} (n={m.full_operator_rounds}) / {pct(m.full_win_rate_without_operator)} (n={m.full_rounds_without_operator})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>By team economy</h3>
        <p>
          {data.by_buy.map((b) => `${titleCase(b.buy)}: ${b.operator_rounds} of ${b.rounds} rounds (${pct(b.operator_rate)})`).join("; ")}.
        </p>
      </div>

      <div className="panel operator-map">
        <h2>Operator kill positions</h2>
        {!ctx.map || !data.geometry ? (
          <Empty>
            Choose a map in the top bar to see where Operator kills happened.
            {hotspots.length > 0 && ` Recurring spots exist on ${[...new Set(hotspots.map((h) => mapName(h.map)))].join(", ")}.`}
          </Empty>
        ) : (
          <>
            <label className="inline-field">
              <span>Player</span>
              <select value={player} onChange={(e) => setPlayer(e.target.value)}>
                <option value="">All Operator players</option>
                {holders.map((p) => (
                  <option key={p.player_id} value={p.player_id}>{p.name}</option>
                ))}
              </select>
            </label>
            <MapCanvas
              geometry={data.geometry}
              heatCellCm={data.engagement_cell_cm}
              heat={[]}
              points={points}
              highlights={hotspots.map((h) => ({
                cx: h.cell[0],
                cy: h.cell[1],
                cellCm: data.engagement_cell_cm,
                label: `${h.kills} Operator kills here across ${h.series} series (${h.players.join(", ")})`,
                active: false,
              }))}
              label={`${points.length} Operator kill positions on ${mapName(ctx.map)}`}
              width={520}
            />
            <p className="fine">
              {points.length} kills shown; dots are the killer&apos;s position. Outlined cells had at least three Operator kills in two or more series.
            </p>
          </>
        )}
        {hotspots.length > 0 && (
          <ul className="plain-list">
            {hotspots.slice(0, 6).map((h) => (
              <li key={`${h.map}-${h.side}-${h.cell.join(",")}`}>
                {mapName(h.map)} {sideName(h.side).toLowerCase()}: {h.kills} kills ({h.first_kills} opening) in {h.series} series by {h.players.join(", ")}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
