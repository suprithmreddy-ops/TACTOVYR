import { useState } from "react";
import type { Context } from "../App";
import { RateBar } from "../components/RateBar";
import { Empty, Load } from "../components/States";
import { Takeaway } from "../components/Takeaway";
import { mapName, pct, sideName, titleCase } from "../lib/format";
import type { Buy, BuyDistribution, EconomyData, Side } from "../lib/types";
import { useData } from "../lib/useData";

const BUYS: Buy[] = ["eco", "half", "full"];
const BUY_LABEL: Record<Buy, string> = { eco: "Save", half: "Half buy", full: "Full buy" };

export function EconomyPage({ ctx }: { ctx: Context }) {
  const [side, setSide] = useState<Side | "">("");
  const data = useData<EconomyData>("economy", { team_id: ctx.teamId, map: ctx.map, splits: ctx.split, side: side || null });
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  return (
    <section className="page">
      <h1 className="page-title">Economy &amp; Buys</h1>
      <p className="lede">
        What {team?.name} buy after a pistol round, after a win and after a run of losses
        {ctx.map ? ` on ${mapName(ctx.map)}` : ""}, which weapons they pick, and how well their next buy can be called in advance.
      </p>
      <fieldset className="segmented page-filter">
        <legend>Side</legend>
        {([["", "Both"], ["attacker", "Attack"], ["defender", "Defence"]] as const).map(([value, label]) => (
          <label key={value} className={side === value ? "is-on" : ""}>
            <input type="radio" name="eco-side" checked={side === value} onChange={() => setSide(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      <Load data={data} what="economy data">
        {(d) => <EconomyWorkspace data={d} />}
      </Load>
    </section>
  );
}

/** Save, half buy and full buy as one bar, so two bars compare at a glance. */
function BuyBar({ dist, label }: { dist: BuyDistribution; label: string }) {
  let x = 0;
  return (
    <svg className="buy-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img"
      aria-label={`${label}: ${BUYS.map((b) => `${BUY_LABEL[b]} ${pct(dist[b])}`).join(", ")}`}>
      {BUYS.map((b) => {
        const w = (dist[b] ?? 0) * 100;
        const rect = <rect key={b} className={`buy-${b}`} x={x} y="0" width={w} height="10" />;
        x += w;
        return rect;
      })}
    </svg>
  );
}

function EconomyWorkspace({ data }: { data: EconomyData }) {
  const p = data.prediction;
  if (!data.overall.team.rounds) {
    return (
      <div className="panel">
        <Empty>No rounds for these filters. Choose another map, side or period.</Empty>
      </div>
    );
  }
  return (
    <>
      <Takeaway lines={data.takeaway} />

      <div className="panel">
        <h2>What they buy, by situation</h2>
        <ul className="legend">
          {BUYS.map((b) => (
            <li key={b}>
              <span className={`key key-buy-${b}`} /> {BUY_LABEL[b]}
            </li>
          ))}
        </ul>
        <div className="table-wrap">
          <table tabIndex={0} className="table buy-table">
            <caption>
              Buys are read from the team&apos;s total loadout value when the buy phase ends: under {data.thresholds.half.toLocaleString()} is a
              save, under {data.thresholds.full.toLocaleString()} a half buy, anything above a full buy. Pistol and overtime rounds are left
              out. Round win rates are theirs, for each buy.
            </caption>
            <thead>
              <tr>
                <th scope="col">Situation</th>
                <th scope="col" className="num">Rounds</th>
                <th scope="col">{data.team_name}</th>
                <th scope="col">Every team</th>
                <th scope="col" className="num">Rounds won on a save, half, full</th>
              </tr>
            </thead>
            <tbody>
              {data.situations.map((s) => (
                <tr key={s.situation}>
                  <th scope="row">{s.label}</th>
                  <td className="num">{s.team.rounds}</td>
                  <td className="buy-cell">
                    {s.team.rounds ? (
                      <>
                        <BuyBar dist={s.team} label={data.team_name} />
                        <span className="buy-numbers">{BUYS.map((b) => pct(s.team[b])).join(" / ")}</span>
                      </>
                    ) : (
                      <span className="muted">no rounds</span>
                    )}
                  </td>
                  <td className="buy-cell">
                    <BuyBar dist={s.league} label="Every team" />
                    <span className="buy-numbers muted">{BUYS.map((b) => pct(s.league[b])).join(" / ")}</span>
                  </td>
                  <td className="num">{BUYS.map((b) => pct(s.team.win[b])).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="two-col">
        <div className="panel">
          <h2>What to expect next round</h2>
          <p>
            Their most likely buy in each situation, from all their matches. Where they have few rounds in a situation, the
            estimate leans on what every team does.
          </p>
          <div className="table-wrap">
            <table tabIndex={0} className="table compact">
              <thead>
                <tr>
                  <th scope="col">Situation</th>
                  <th scope="col">Side</th>
                  <th scope="col">Most likely</th>
                  <th scope="col" className="num">Their rounds</th>
                </tr>
              </thead>
              <tbody>
                {p.expect.map((e) => (
                  <tr key={`${e.situation}-${e.side}`}>
                    <th scope="row">{e.label}</th>
                    <td>{sideName(e.side)}</td>
                    <td>
                      {BUY_LABEL[e.likely]} <span className="muted">{pct(e.probabilities[e.likely])}</span>
                      {!e.own_enough && <span className="muted ci-note"> mostly every team&apos;s habit</span>}
                    </td>
                    <td className="num">{e.rounds}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>Checked on later matches</h3>
          {p.verdict === "too_few" && (
            <p className="muted">Fewer than 40 of their rounds in later matches: too few to tell these predictions apart.</p>
          )}
          {p.verdict === "untested" ? (
            <p className="muted">There are no rounds of theirs in the later matches to check the prediction on.</p>
          ) : (
            <div className="compare">
              {(
                [
                  ["Fitted on their earlier matches", p.model, "accent"],
                  ["Every team's habits", p.league_model, "muted"],
                  ["Their usual buy, ignoring the situation", p.usual_buy, "muted"],
                ] as const
              ).map(([label, score, tone]) => (
                <div key={label} className="compare-row">
                  <div className="compare-label">
                    <span>{label}</span>
                    <span>
                      <strong>{pct(score.accuracy)}</strong>{" "}
                      <span className="muted">
                        {score.correct} of {score.rounds}
                      </span>
                    </span>
                  </div>
                  <RateBar value={score.accuracy} tone={tone} label={`${label}: ${pct(score.accuracy)} correct`} />
                </div>
              ))}
            </div>
          )}
          <p className="fine">
            Fitted on {p.fit_rounds} rounds of the earlier periods and scored on {p.test_rounds} rounds of the later period, which
            played no part in fitting it. Correct means the most likely buy was the one they made.
          </p>
        </div>

        <div className="panel">
          <h2>Weapons by buy</h2>
          {data.weapons.by_buy.map((b) => (
            <div key={b.buy} className="weapon-group">
              <h3>{BUY_LABEL[b.buy]}</h3>
              <ul className="weapon-list">
                {b.weapons.map((w) => (
                  <li key={w.weapon}>
                    <span>{titleCase(w.weapon)}</span>
                    <RateBar value={w.share} label={`${titleCase(w.weapon)}: ${pct(w.share)} of their players`} />
                    <span className="num">
                      {pct(w.share)} <span className="muted">every team {pct(w.league_share)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <h3>Rifle on full buys</h3>
          <ul className="rifle-list">
            {data.weapons.players.map((pl) => (
              <li key={pl.player_id}>
                <span className="rifle-name">{pl.name}</span>
                <span className="rifle-split" role="img"
                  aria-label={`${pl.name}: Vandal ${pl.vandal}, Phantom ${pl.phantom}, Operator ${pl.operator} of ${pl.rounds} full buys`}>
                  <span className="rifle-vandal" style={{ flexGrow: pl.vandal }} />
                  <span className="rifle-phantom" style={{ flexGrow: pl.phantom }} />
                </span>
                <span className="muted">
                  Vandal {pl.vandal}, Phantom {pl.phantom}
                  {pl.operator ? `, Operator ${pl.operator}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
