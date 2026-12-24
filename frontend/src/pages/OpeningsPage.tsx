import { useState } from "react";
import type { Context } from "../App";
import { MapCanvas, type MapPoint } from "../components/MapCanvas";
import { RateBar } from "../components/RateBar";
import { Empty, Load } from "../components/States";
import { Takeaway } from "../components/Takeaway";
import { interval, mapName, pct, sideName, titleCase } from "../lib/format";
import { roundClock } from "../lib/replay";
import type { OpeningsData, Side } from "../lib/types";
import { useData } from "../lib/useData";

export function OpeningsPage({ ctx }: { ctx: Context }) {
  const [side, setSide] = useState<Side | "">("");
  const data = useData<OpeningsData>("openings", {
    team_id: ctx.teamId,
    map: ctx.map,
    splits: ctx.split,
    side: side || null,
  });
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  return (
    <section className="page">
      <h1 className="page-title">Opening Duels</h1>
      <p className="lede">
        The first kill of a round. Who takes it for {team?.name}, how often they
        win it, where and when it happens
        {ctx.map ? ` on ${mapName(ctx.map)}` : ""}, and what it does to the
        round, next to every team in the same scope.
      </p>
      <fieldset className="segmented page-filter">
        <legend>Side</legend>
        {(
          [
            ["", "Both"],
            ["attacker", "Attack"],
            ["defender", "Defence"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={side === value ? "is-on" : ""}>
            <input
              type="radio"
              name="open-side"
              checked={side === value}
              onChange={() => setSide(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Load data={data} what="opening duels">
        {(d) => <OpeningsWorkspace data={d} ctx={ctx} />}
      </Load>
    </section>
  );
}

function OpeningsWorkspace({
  data,
  ctx,
}: {
  data: OpeningsData;
  ctx: Context;
}) {
  const t = data.team;
  const lg = data.league;
  if (!t.rounds) {
    return (
      <div className="panel">
        <Empty>
          No rounds for these filters. Choose another map, side or period.
        </Empty>
      </div>
    );
  }
  const points: MapPoint[] = data.points
    .filter((p) => !ctx.map || p.map === ctx.map)
    .map((p) => ({
      x: p.team_won_duel ? p.killer_x : p.victim_x,
      y: p.team_won_duel ? p.killer_y : p.victim_y,
      kind: p.team_won_duel ? "won" : "lost",
      title: `${p.team_player ?? "Player"} ${p.team_won_duel ? "won" : "lost"} the opening duel at ${roundClock(p.t_ms)}${
        p.weapon ? ` (${titleCase(p.weapon)})` : ""
      }, ${sideName(p.side).toLowerCase()} round ${p.round_no}, ${p.date}. Round ${p.round_won ? "won" : "lost"}. Click to open the replay.`,
      onSelect: () =>
        ctx.go("replay", { game: p.game_id, round: String(p.round_no) }),
    }));
  const spots = data.spots.filter((s) => ctx.map && s.map === ctx.map);

  return (
    <>
      <Takeaway lines={data.takeaway} />

      <div className="panel">
        <dl className="facts">
          <div>
            <dt>Opening duels won</dt>
            <dd>{pct(t.opening_rate)}</dd>
            <dd className="fact-note">every team {pct(lg.opening_rate)}</dd>
          </div>
          <div>
            <dt>Round won after winning it</dt>
            <dd>{pct(t.win_after_opening)}</dd>
            <dd className="fact-note">
              every team {pct(lg.win_after_opening)}
            </dd>
          </div>
          <div>
            <dt>Round won after losing it</dt>
            <dd>{pct(t.win_after_losing_opening)}</dd>
            <dd className="fact-note">
              every team {pct(lg.win_after_losing_opening)}
            </dd>
          </div>
          <div>
            <dt>Earlier matches, later matches</dt>
            <dd>
              {pct(t.discovery_opening_rate)}, {pct(t.heldout_opening_rate)}
            </dd>
            <dd className="fact-note">
              {t.discovery_rounds} and {t.heldout_rounds} rounds
            </dd>
          </div>
        </dl>
        <p className="fine">
          {t.rounds} rounds. Opening duels won: {t.openings_won} of {t.rounds},
          95% interval {interval(t.opening_rate_ci)}.
        </p>
      </div>

      <div className="panel">
        <h2>Who takes the opening duel</h2>
        <div className="table-wrap">
          <table tabIndex={0} className="table compact">
            <caption>
              Expected is the share every team&apos;s players win on the same
              sides, weighted by how often this player opened on attack and
              defence. Earlier and later are the first and last periods of the
              analysis plan.
            </caption>
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col" className="num">
                  Duels
                </th>
                <th scope="col">Share of the team&apos;s</th>
                <th scope="col" className="num">
                  Won
                </th>
                <th scope="col" className="num">
                  Expected
                </th>
                <th scope="col" className="num">
                  Earlier, later
                </th>
                <th scope="col">Main weapon</th>
              </tr>
            </thead>
            <tbody>
              {data.players.map((p) => {
                const ci = p.success_ci;
                const clear =
                  p.enough &&
                  ci !== null &&
                  (ci[1] < p.league_success || ci[0] > p.league_success);
                return (
                  <tr key={p.player_id}>
                    <th scope="row">{p.name}</th>
                    <td className="num">{p.duels}</td>
                    <td className="rate-cell">
                      <span>{pct(p.share)}</span>
                      <RateBar
                        value={p.share}
                        label={`${p.name} takes ${pct(p.share)} of the team's opening duels`}
                      />
                    </td>
                    <td className="num">
                      {clear ? (
                        <span className="verdict">{pct(p.success)}</span>
                      ) : (
                        pct(p.success)
                      )}
                      <span className="muted ci-note">{interval(ci)}</span>
                    </td>
                    <td className="num">{pct(p.league_success)}</td>
                    <td className="num">
                      {pct(p.discovery_success)}, {pct(p.heldout_success)}
                    </td>
                    <td>{p.top_weapon ? titleCase(p.top_weapon) : "n/a"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="fine">
          A highlighted rate is clearly different from expected: its 95%
          interval leaves the expected rate out. Players with fewer than 10
          duels are never highlighted.
        </p>
      </div>

      <div className="two-col">
        <div className="panel">
          <h2>When the first kill happens</h2>
          <div className="compare">
            {data.timing.map((b, i) => (
              <div key={b.label} className="compare-row">
                <div className="compare-label">
                  <span>{b.label}</span>
                  <span>
                    <strong>{pct(b.share)}</strong>{" "}
                    <span className="muted">
                      every team {pct(lg.timing[i]?.share)}
                    </span>
                  </span>
                </div>
                <RateBar
                  value={b.share}
                  label={`${pct(b.share)} of their opening duels ${b.label}`}
                />
                <RateBar
                  value={lg.timing[i]?.share ?? null}
                  tone="muted"
                  label={`${pct(lg.timing[i]?.share)} for every team`}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="panel">
          <h2>Weapons in the duels they won</h2>
          <ul className="weapon-list">
            {data.weapons.map((w) => (
              <li key={w.weapon}>
                <span>{titleCase(w.weapon)}</span>
                <RateBar
                  value={w.share}
                  label={`${titleCase(w.weapon)}: ${pct(w.share)} of their opening kills`}
                />
                <span className="num">
                  {pct(w.share)} <span className="muted">{w.kills} kills</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="panel">
        <h2>Where the opening duels happen</h2>
        {!ctx.map || !data.geometry ? (
          <Empty>
            Choose a map in the top bar to see where their opening duels happen.
          </Empty>
        ) : (
          <>
            <MapCanvas
              geometry={data.geometry}
              heatCellCm={data.duel_cell_cm}
              heat={[]}
              points={points}
              highlights={spots.map((s) => ({
                cx: s.cell[0],
                cy: s.cell[1],
                cellCm: data.duel_cell_cm,
                label: `${s.duels} opening duels here on ${sideName(s.side).toLowerCase()}, ${s.won} won (${pct(s.success)})`,
                active: false,
              }))}
              label={`${points.length} opening duels of ${data.team_name} on ${mapName(ctx.map)}`}
              width={760}
            />
            <ul className="legend">
              <li>
                <span className="key key-won" /> their player won the duel, at
                the killer&apos;s position
              </li>
              <li>
                <span className="key key-lost" /> their player lost it, where
                they died
              </li>
              <li>
                <span className="key key-pattern" /> the most frequent duel
                spots (6 m squares)
              </li>
            </ul>
            <p className="fine">
              Click a mark to open that round in Round Replay.
            </p>
          </>
        )}
      </div>
    </>
  );
}
