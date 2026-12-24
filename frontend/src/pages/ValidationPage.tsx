import { useState } from "react";
import type { Context } from "../App";
import { EvidenceStrip } from "../components/EvidenceStrip";
import { StatusBadge } from "../components/Status";
import { Empty, Load } from "../components/States";
import { abilityName, mapName, pct, sideName, SPLIT_LABEL, STATUS_LABEL, titleCase } from "../lib/format";
import type { Finding, ValidationData } from "../lib/types";
import { useData } from "../lib/useData";
import { validationTakeaway } from "../lib/takeaways";
import { Takeaway } from "../components/Takeaway";

const PAGE_SIZE = 25;

export function ValidationPage({ ctx }: { ctx: Context }) {
  const data = useData<ValidationData>("validation", {});
  return (
    <section className="page">
      <h1 className="page-title">Strategy Validation</h1>
      <p className="lede">
        Tendencies are found in earlier matches only, then checked against later matches that played no part in finding them.
        A pattern that fades is reported as such.
      </p>
      <Load data={data} what="validation results">
        {(v) => <Validation v={v} ctx={ctx} />}
      </Load>
    </section>
  );
}

function Validation({ v, ctx }: { v: ValidationData; ctx: Context }) {
  const [scope, setScope] = useState<"team" | "all">("team");
  const [status, setStatus] = useState<string>("");
  const [shown, setShown] = useState(PAGE_SIZE);
  const names = new Map(ctx.meta.teams.map((t) => [t.team_id, t.name]));
  const findings = v.findings.filter(
    (f) => (scope === "all" || f.team_id === ctx.teamId) && (!ctx.map || f.map === ctx.map) && (!status || f.heldout.status === status),
  );
  const plan = ctx.meta.plan as { tendency?: { min_rounds?: number; min_occurrences?: number; eval_min_rounds?: number } };

  return (
    <>
      <Takeaway lines={validationTakeaway(v, ctx.teamId, names.get(ctx.teamId) ?? ctx.teamId)} />
      <div className="two-col">
        <div className="panel">
          <h2>Method</h2>
          <table tabIndex={0} className="table compact">
            <caption>Each series belongs to exactly one period, so rounds of a match never cross a boundary.</caption>
            <thead><tr><th scope="col">Period</th><th scope="col">Role</th><th scope="col">Dates</th><th scope="col" className="num">Series</th></tr></thead>
            <tbody>
              {ctx.meta.splits.map((s) => (
                <tr key={s.split}>
                  <th scope="row">{SPLIT_LABEL[s.split] ?? s.split}</th>
                  <td>{s.split === "discovery" ? "Find tendencies" : s.split === "tuning" ? "Choose the frequency threshold" : "Check, once"}</td>
                  <td>{s.first} to {s.last}</td>
                  <td className="num">{s.series}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="plain-list">
            <li>Found: same ability from the same {(ctx.meta.plan.pattern_cell_cm as number) / 100} m cell in at least {plan.tendency?.min_occurrences} of {plan.tendency?.min_rounds}+ rounds on a map and side, at or above the chosen frequency, and with a lower 95% bound above the rate of every other team.</li>
            <li>Held: in later matches, at least {plan.tendency?.eval_min_rounds} rounds, still above other teams, and still plausibly at the discovery threshold.</li>
            <li>Analysis plan version <code>{v.plan_version}</code>; the thresholds are fixed in code before results are computed.</li>
          </ul>
        </div>
        <div className="panel">
          <h2>Threshold choice</h2>
          <table tabIndex={0} className="table compact">
            <caption>Tested on the tuning period only; the highest share that held was kept.</caption>
            <thead><tr><th scope="col">Minimum frequency</th><th scope="col" className="num">Held</th><th scope="col" className="num">Did not hold</th><th scope="col" className="num">Too few rounds</th><th scope="col" className="num">Share held</th></tr></thead>
            <tbody>
              {v.tuning.map((t) => (
                <tr key={t.min_frequency} className={t.min_frequency === v.chosen_min_frequency ? "is-chosen" : ""}>
                  <th scope="row">{pct(t.min_frequency)}{t.min_frequency === v.chosen_min_frequency ? " (chosen)" : ""}</th>
                  <td className="num">{t.supported}</td>
                  <td className="num">{t.not_consistent}</td>
                  <td className="num">{t.insufficient}</td>
                  <td className="num">{pct(t.support_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Held-out result</h3>
          <p>
            Discovered tendencies: <strong className="figure">{v.heldout_summary.supported}</strong> held, {v.heldout_summary.not_consistent} did not,{" "}
            {v.heldout_summary.insufficient} could not be checked ({pct(v.heldout_summary.support_rate)} of those checked held).
          </p>
          <p>
            Baseline, patterns that did not pass discovery: {v.baseline_summary.supported} held, {v.baseline_summary.not_consistent} did not ({pct(v.baseline_summary.support_rate)}).
          </p>
        </div>
      </div>

      <div className="panel">
        <div className="list-head">
          <h2>Findings</h2>
          <div className="list-controls">
            <fieldset className="segmented">
              <legend className="sr-only">Teams</legend>
              {(["team", "all"] as const).map((s) => (
                <label key={s} className={scope === s ? "is-on" : ""}>
                  <input type="radio" name="scope" checked={scope === s} onChange={() => { setScope(s); setShown(PAGE_SIZE); }} />
                  {s === "team" ? names.get(ctx.teamId) : "All teams"}
                </label>
              ))}
            </fieldset>
            <label className="inline-field">
              <span>Outcome</span>
              <select value={status} onChange={(e) => { setStatus(e.target.value); setShown(PAGE_SIZE); }}>
                <option value="">Any</option>
                {["supported", "not_consistent", "insufficient"].map((s) => (
                  <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {findings.length === 0 ? (
          <Empty>No findings match. Try all teams, another map, or any outcome.</Empty>
        ) : (
          <>
            <ul className="findings">
              {findings.slice(0, shown).map((f) => (
                <FindingRow key={f.id} f={f} team={names.get(f.team_id) ?? f.team_id} ctx={ctx} />
              ))}
            </ul>
            {shown < findings.length && (
              <button type="button" className="link-button" onClick={() => setShown(shown + PAGE_SIZE)}>
                Show {Math.min(PAGE_SIZE, findings.length - shown)} more of {findings.length - shown}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

function FindingRow({ f, team, ctx }: { f: Finding; team: string; ctx: Context }) {
  const d = f.discovery;
  const h = f.heldout;
  const agentGone = h.agent && h.agent_rounds === 0 && h.rounds_total > 0;
  return (
    <li className="finding">
      <div className="finding-text">
        <h3>
          {team}: {abilityName(f.ability)} on {mapName(f.map)}, {sideName(f.side).toLowerCase()}
        </h3>
        <p>
          Earlier: {d.rounds_with} of {d.rounds_total} rounds ({pct(d.frequency)}; other teams {pct(d.league_frequency)}).{" "}
          {h.rounds_total > 0 ? `Later: ${h.rounds_with} of ${h.rounds_total} rounds (${pct(h.frequency)}; other teams ${pct(h.league_frequency)}).` : "No later rounds on this map and side."}
        </p>
        {agentGone && <p className="fine">{titleCase(h.agent ?? "")} was not played on this map and side in later matches.</p>}
        <div className="finding-actions">
          <StatusBadge status={h.status} />
          {f.team_id === ctx.teamId && (
            <button type="button" className="link-button" onClick={() => ctx.go("tactical", { map: f.map, split: "discovery", finding: `${f.side}:${f.ability}:${f.cell[0]}:${f.cell[1]}` })}>
              See it on the map
            </button>
          )}
          {f.team_id === ctx.teamId && (
            <button type="button" className="link-button" onClick={() => ctx.go("replay", { map: f.map, split: null, side: f.side, ability: f.ability, cx: String(f.cell[0]), cy: String(f.cell[1]) })}>
              Watch the rounds
            </button>
          )}
        </div>
      </div>
      <EvidenceStrip
        title="Share of rounds with the pattern"
        domain={[0, 1]}
        referenceLabel="other teams"
        format={(x) => pct(x)}
        rows={[
          { label: "Earlier", point: d.frequency, ci: d.frequency_ci, reference: d.league_frequency },
          { label: "Later", point: h.frequency, ci: h.rounds_total ? h.frequency_ci : null, reference: h.league_frequency, note: "no later rounds" },
        ]}
      />
    </li>
  );
}
