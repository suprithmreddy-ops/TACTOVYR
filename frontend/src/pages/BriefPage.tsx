import type { Context } from "../App";
import { useState } from "react";
import { StatusBadge } from "../components/Status";
import { Load } from "../components/States";
import { briefToText } from "../lib/briefText";
import { mapName, pct, sideName, SPLIT_LABEL } from "../lib/format";
import type { BriefData } from "../lib/types";
import { useData } from "../lib/useData";

export function BriefPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const selfParam = ctx.params.get("self");
  const selfScout = selfParam === null ? team?.name === "Cloud9" : selfParam === "1";
  const data = useData<BriefData>("brief", { team_id: ctx.teamId, map: ctx.map, self_scout: selfScout });
  return (
    <section className="page brief-page">
      <div className="brief-toolbar no-print">
        <fieldset className="segmented">
          <legend className="sr-only">Brief type</legend>
          <label className={!selfScout ? "is-on" : ""}>
            <input type="radio" name="brief" checked={!selfScout} onChange={() => ctx.go("brief", { self: "0" })} />
            Opponent scouting
          </label>
          <label className={selfScout ? "is-on" : ""}>
            <input type="radio" name="brief" checked={selfScout} onChange={() => ctx.go("brief", { self: "1" })} />
            Self-scouting
          </label>
        </fieldset>
        <button type="button" className="button" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>
      <Load data={data} what="brief">
        {(b) => <Brief b={b} />}
      </Load>
    </section>
  );
}

function CopyForChat({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("manual");
    }
  };
  return (
    <div className="copy-chat no-print">
      <button type="button" className="button" onClick={copy}>
        Copy for team chat
      </button>
      <span className="fine" role="status" aria-live="polite">
        {state === "copied" ? `Copied ${text.length.toLocaleString()} characters. Paste it into your team chat.` : ""}
        {state === "manual" ? "The browser blocked copying. Select the text below and copy it." : ""}
      </span>
      {state === "manual" && <textarea className="copy-chat-text" readOnly value={text} rows={10} aria-label="Brief for team chat" />}
    </div>
  );
}

function Brief({ b }: { b: BriefData }) {
  const totalRounds = b.overview.reduce((n, o) => n + o.rounds, 0);
  return (
    <article className="brief">
      <header className="brief-head">
        <h1 className="page-title">
          {b.self_scout ? `Self-scouting brief: ${b.team_name}` : `Preparation brief: ${b.team_name}`}
        </h1>
        <p className="lede">
          {mapName(b.map)}, {totalRounds} rounds.{" "}
          {b.self_scout
            ? "Habits an opponent could read from our matches, and spots where we lose more than other teams."
            : "What they repeat, where they lose more often than other teams, and how teams have answered them."}
        </p>
        <p className="fine">
          Built from computed results under analysis plan {b.plan_version}
.
        </p>
        <CopyForChat text={briefToText(b)} />
      </header>

      <section className="brief-section">
        <h2>Preparation priorities</h2>
        {b.priorities.length === 0 ? (
          <p>No finding met the evidence thresholds for this selection, so there are no priorities to report.</p>
        ) : (
          <ol className="priorities">
            {b.priorities.map((p) => (
              <li key={`${p.kind}-${p.ref}-${p.text}`} className={`priority priority-${p.kind}`}>
                {p.text}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="brief-section">
        <h2>Overview</h2>
        <table tabIndex={0} className="table compact">
          <thead>
            <tr><th scope="col">Map</th><th scope="col" className="num">Maps played</th><th scope="col" className="num">Rounds won</th><th scope="col" className="num">Attack</th><th scope="col" className="num">Defence</th></tr>
          </thead>
          <tbody>
            {b.overview.map((o) => (
              <tr key={o.map}>
                <th scope="row">{mapName(o.map)}</th>
                <td className="num">{o.games}</td>
                <td className="num">{pct(o.round_win_rate)} of {o.rounds}</td>
                <td className="num">{pct(o.attack_win_rate)} of {o.attack_rounds}</td>
                <td className="num">{pct(o.defense_win_rate)} of {o.defense_rounds}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="brief-section">
        <h2>{b.self_scout ? "Readable utility habits" : "Utility tendencies"}</h2>
        <p className="fine">
          Found in earlier matches: {b.tendency_counts.supported ?? 0} held in later matches, {b.tendency_counts.not_consistent ?? 0} did not,{" "}
          {b.tendency_counts.insufficient ?? 0} could not be checked.
        </p>
        {b.tendencies.length === 0 ? (
          <p>No tendency passed discovery for this selection.</p>
        ) : (
          <ul className="brief-list">
            {b.tendencies.map((t) => (
              <li key={t.id}>
                <StatusBadge status={t.heldout.status} /> {t.text}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="brief-section">
        <h2>Operator</h2>
        {b.operator_threats.length === 0 ? (
          <p>No player started at least 15% of 30 or more rounds with an Operator.</p>
        ) : (
          <ul className="brief-list">
            {b.operator_threats.map((p) => <li key={p.player_id}>{p.text}</li>)}
          </ul>
        )}
        {b.operator_hotspots.length > 0 && (
          <p>
            Recurring Operator kill spots:{" "}
            {b.operator_hotspots.map((h) => `${mapName(h.map)} ${sideName(h.side).toLowerCase()} (${h.kills} kills, ${h.series} series)`).join("; ")}.
          </p>
        )}
      </section>

      <section className="brief-section">
        <h2>{b.self_scout ? "Where we underperform" : "Weak spots"}</h2>
        {b.weaknesses.length === 0 ? (
          <p>No situation with at least 15 rounds where the win rate is clearly below other teams.</p>
        ) : (
          <ul className="brief-list">
            {b.weaknesses.map((w) => <li key={w.id}>{w.text}</li>)}
          </ul>
        )}
      </section>

      <section className="brief-section">
        <h2>Opening duels</h2>
        <ul className="brief-list">
          {b.openings.map((t) => <li key={t}>{t}</li>)}
        </ul>
      </section>

      <section className="brief-section">
        <h2>Buying</h2>
        <ul className="brief-list">
          {b.buys.map((t) => <li key={t}>{t}</li>)}
        </ul>
      </section>

      <section className="brief-section">
        <h2>Responses checked</h2>
        {b.responses.length === 0 ? (
          <p>No tendency was frequent enough to compare responses against.</p>
        ) : (
          <ul className="brief-list">
            {b.responses.map((r) => (
              <li key={r.situation.label}>
                <strong>{r.situation.label}.</strong>{" "}
                {r.suggested.length + r.cautions.length === 0
                  ? `${r.checked} responses checked; none held up in both earlier and later matches.`
                  : [...r.suggested.map((s) => `Held up: ${s.description.toLowerCase()} (${pct(s.heldout.win_rate_with)} against ${pct(s.heldout.win_rate_without)} later).`),
                     ...r.cautions.map((s) => `Caution: ${s.description.toLowerCase()} went with fewer wins (${pct(s.heldout.win_rate_with)} against ${pct(s.heldout.win_rate_without)} later).`)].join(" ")}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="brief-section">
        <h2>Data coverage and limitations</h2>
        <ul className="brief-list">
          {b.limitations.map((l) => <li key={l}>{l}</li>)}
        </ul>
      </section>

      <section className="brief-section">
        <h2>Evidence</h2>
        <table tabIndex={0} className="table compact evidence">
          <thead><tr><th scope="col">Series</th><th scope="col">Date</th><th scope="col">Event</th><th scope="col">Match</th><th scope="col">Period</th></tr></thead>
          <tbody>
            {b.evidence.map((e) => (
              <tr key={e.series_id}>
                <th scope="row">{e.series_id}</th>
                <td>{e.scheduled_start.slice(0, 10)}</td>
                <td>{e.event}</td>
                <td>{e.teams_label}</td>
                <td>{SPLIT_LABEL[e.split] ?? e.split}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </article>
  );
}
