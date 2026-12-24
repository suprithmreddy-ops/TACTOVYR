import type { Context } from "../App";
import { FeaturedFinding } from "../components/FeaturedFinding";
import { RateBar } from "../components/RateBar";
import { StatusBadge } from "../components/Status";
import { Load } from "../components/States";
import { abilityName, mapName, pct, sideName, SPLIT_LABEL } from "../lib/format";
import type { Page } from "../lib/route";
import type { ValidationData } from "../lib/types";
import { useData } from "../lib/useData";

const STEPS: { verb: string; text: string; page: Page; target: string }[] = [
  { verb: "Discover", text: "Where they cast utility, fight and stand, who opens rounds, how they buy, who holds the Operator.", page: "tactical", target: "Open the Tactical Map" },
  { verb: "Counter", text: "How teams that answered the same habit did in comparable rounds.", page: "counter", target: "Open the Counter-Strategy Lab" },
  { verb: "Validate", text: "Which habits held in later matches that played no part in finding them.", page: "validation", target: "Open Strategy Validation" },
  { verb: "Hand over", text: "One screen before the match and a printable brief, with every claim marked by how well it held.", page: "prep", target: "Open Match Prep" },
];

export function OverviewPage({ ctx }: { ctx: Context }) {
  const validation = useData<ValidationData>("validation", {});
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const featured =
    validation.state === "ready"
      ? validation.data.findings
          .filter((f) => f.team_id === ctx.teamId && f.heldout.status === "supported" && (!ctx.map || f.map === ctx.map))
          .sort((a, b) => b.heldout.rounds_total - a.heldout.rounds_total)[0]
      : undefined;

  return (
    <section className="page overview">
      <header className="overview-head">
        <h1 className="page-title">Scouting {team?.name}</h1>
        <p className="lede">
          {team?.series} series and {team?.rounds.toLocaleString()} rounds of professional VALORANT, read event by event.
        </p>
      </header>

      {featured ? (
        <FeaturedFinding key={featured.id} ctx={ctx} finding={featured} teamName={team?.name ?? ""} />
      ) : (
        validation.state === "ready" && (
          <div className="panel">
            <p className="hero-empty">
              No habit of {team?.name} held up in later matches{ctx.map ? ` on ${mapName(ctx.map)}` : ""}. Strategy Validation lists what was
              found and why it did not hold.
            </p>
          </div>
        )
      )}

      <ol className="route" aria-label="How to scout a team">
        {STEPS.map((step) => (
          <li key={step.verb}>
            <h2 className="route-verb">{step.verb}</h2>
            <p>{step.text}</p>
            <button type="button" className="link-button" onClick={() => ctx.go(step.page)}>
              {step.target}
            </button>
          </li>
        ))}
      </ol>

      <div className="overview-grid">
        <Load data={validation} what="validation results">
          {(v) => {
            const mine = v.findings.filter((f) => f.team_id === ctx.teamId && (!ctx.map || f.map === ctx.map));
            return (
              <div className="panel">
                <h2>Do discovered habits last?</h2>
                <p className="muted">Habits found in early matches, checked against later matches that played no part in finding them.</p>
                <div className="compare">
                  <div className="compare-row">
                    <div className="compare-label">
                      <span>Discovered habits that held</span>
                      <strong className="figure">{pct(v.heldout_summary.support_rate)}</strong>
                    </div>
                    <RateBar value={v.heldout_summary.support_rate} label={`Discovered habits that held: ${pct(v.heldout_summary.support_rate)}`} />
                    <span className="fine">
                      {v.heldout_summary.supported} of {v.heldout_summary.supported + v.heldout_summary.not_consistent} that could be checked
                    </span>
                  </div>
                  <div className="compare-row">
                    <div className="compare-label">
                      <span>Other patterns that held</span>
                      <strong className="figure figure-muted">{pct(v.baseline_summary.support_rate)}</strong>
                    </div>
                    <RateBar value={v.baseline_summary.support_rate} tone="muted" label={`Patterns that did not pass discovery and held: ${pct(v.baseline_summary.support_rate)}`} />
                    <span className="fine">
                      {v.baseline_summary.supported.toLocaleString()} of {(v.baseline_summary.supported + v.baseline_summary.not_consistent).toLocaleString()} patterns that did not pass discovery
                    </span>
                  </div>
                </div>
                <h3>{team?.name}: habits found</h3>
                {mine.length === 0 ? (
                  <p className="muted">No habit of this team passed discovery{ctx.map ? ` on ${mapName(ctx.map)}` : ""}.</p>
                ) : (
                  <ul className="finding-list">
                    {mine.slice(0, 6).map((f) => (
                      <li key={f.id}>
                        <button type="button" className="finding-link" onClick={() => ctx.go("tactical", { map: f.map, finding: `${f.side}:${f.ability}:${f.cell[0]}:${f.cell[1]}` })}>
                          <span>
                            {abilityName(f.ability)} on {mapName(f.map)} {sideName(f.side).toLowerCase()}, {pct(f.discovery.frequency)} of rounds
                          </span>
                          <StatusBadge status={f.heldout.status} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          }}
        </Load>

        <div className="panel">
          <h2>Data in this workspace</h2>
          <dl className="facts">
            <div>
              <dt>Series</dt>
              <dd>{ctx.meta.counts.series}</dd>
            </div>
            <div>
              <dt>Maps played</dt>
              <dd>{ctx.meta.counts.games}</dd>
            </div>
            <div>
              <dt>Rounds</dt>
              <dd>{ctx.meta.counts.rounds.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Ability casts</dt>
              <dd>{ctx.meta.counts.casts.toLocaleString()}</dd>
            </div>
          </dl>
          <ol className="timeline" aria-label="Periods">
            {ctx.meta.splits.map((s) => (
              <li key={s.split} className={`timeline-${s.split}`}>
                <span className="timeline-name">{SPLIT_LABEL[s.split] ?? s.split}</span>
                <span className="timeline-dates">
                  {s.first} to {s.last}
                </span>
                <span className="timeline-count">{s.series} series</span>
              </li>
            ))}
          </ol>
          <p className="fine">Each series belongs to one period, so later matches can test what earlier ones suggested.</p>
        </div>
      </div>
    </section>
  );
}
