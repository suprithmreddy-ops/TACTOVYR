import type { Context } from "../App";
import { EvidenceStrip } from "../components/EvidenceStrip";
import { StatusBadge } from "../components/Status";
import { Empty, Load } from "../components/States";
import { mapName, pct, ptsInterval, signedPts } from "../lib/format";
import type { CatalogEntry, CounterResult, ResponseResult } from "../lib/types";
import { useData } from "../lib/useData";
import { counterTakeaway } from "../lib/takeaways";
import { Takeaway } from "../components/Takeaway";

function entryKey(e: { kind: string; map: string | null; opponent_side: string; ability?: string | null; cell?: [number, number] | null }) {
  return [e.kind, e.map ?? "all", e.opponent_side, e.ability ?? "", e.cell?.[0] ?? "", e.cell?.[1] ?? ""].join(":");
}

export function CounterPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const catalog = useData<{ situations: CatalogEntry[] }>("counter/catalog", { team_id: ctx.teamId });
  return (
    <section className="page">
      <h1 className="page-title">Counter-Strategy Lab</h1>
      <p className="lede">
        Pick something {team?.name} does. The lab finds comparable full-buy rounds from every team where that happened and compares
        responders who did a given thing with those who did not, first in earlier matches, then in later ones.
      </p>
      <Load data={catalog} what="situations">
        {(c) => <Lab ctx={ctx} entries={c.situations} teamName={team?.name ?? ""} />}
      </Load>
    </section>
  );
}

function Lab({ ctx, entries, teamName }: { ctx: Context; entries: CatalogEntry[]; teamName: string }) {
  const visible = entries.filter((e) => !ctx.map || e.map === ctx.map || e.map === null);
  const chosenKey = ctx.params.get("situation");
  // Without an explicit choice, open the pooled Operator situation: it has the most comparable rounds.
  const chosen =
    visible.find((e) => entryKey(e) === chosenKey) ??
    visible.find((e) => e.kind === "operator" && e.map === null && e.opponent_side === "defender") ??
    visible[0];
  const result = useData<CounterResult>(
    "counter",
    chosen
      ? {
          kind: chosen.kind,
          opponent_side: chosen.opponent_side,
          map: chosen.map,
          ability: chosen.ability,
          cx: chosen.cell?.[0],
          cy: chosen.cell?.[1],
          team_id: ctx.teamId,
        }
      : {},
    Boolean(chosen),
  );
  if (!chosen) return <Empty>No situations are available for this team{ctx.map ? ` on ${mapName(ctx.map)}` : ""}.</Empty>;

  const operator = visible.filter((e) => e.kind === "operator");
  const patterns = visible.filter((e) => e.kind === "pattern");
  return (
    <div className="lab">
      <div className="panel lab-picker">
        <label>
          <span>Tendency to answer</span>
          <select value={entryKey(chosen)} onChange={(e) => ctx.go("counter", { situation: e.target.value })}>
            {patterns.length > 0 && (
              <optgroup label={`${teamName} cast locations`}>
                {patterns.map((e) => (
                  <option key={entryKey(e)} value={entryKey(e)}>
                    {e.label} ({pct(e.opponent.frequency)} of their rounds)
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Operator held by the opponent">
              {operator.map((e) => (
                <option key={entryKey(e)} value={entryKey(e)}>
                  {e.label} ({teamName}: {e.opponent.rounds_with} of {e.opponent.rounds ?? 0} full buys)
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>
      <Load data={result} what="comparison">
        {(r) => <Result result={r} teamName={teamName} />}
      </Load>
    </div>
  );
}

function Result({ result, teamName }: { result: CounterResult; teamName: string }) {
  const { discovery, heldout } = result.context;
  const responder = result.situation.opponent_side === "attacker" ? "defenders" : "attackers";
  const compared = result.responses.filter((r) => r.discovery.sufficient);
  const thin = result.responses.filter((r) => !r.discovery.sufficient);
  return (
    <>
      <Takeaway lines={counterTakeaway(result)} />
      <div className="panel situation">
        <h2>{result.situation.label}</h2>
        <dl className="facts">
          {result.opponent && (
            <div>
              <dt>{teamName} does this</dt>
              <dd>{result.opponent.rounds_with} of {result.opponent.rounds} comparable rounds ({pct(result.opponent.frequency)})</dd>
            </div>
          )}
          <div>
            <dt>Comparable rounds, earlier</dt>
            <dd>{discovery.situation_rounds} in {discovery.situation_series} series</dd>
          </div>
          <div>
            <dt>Comparable rounds, later</dt>
            <dd>{heldout.situation_rounds} in {heldout.situation_series} series</dd>
          </div>
          <div>
            <dt>{responder[0]?.toUpperCase()}{responder.slice(1)} won, earlier</dt>
            <dd>{pct(discovery.responder_win_rate_in_situation)} (otherwise {pct(discovery.responder_win_rate_otherwise)})</dd>
          </div>
        </dl>
        <p className="fine">
          Only rounds where both teams made a full buy and the round lasted at least 25 seconds count. Responses are things the
          {" "}{responder} visibly did; the comparison shows association in past matches, not proof that a response causes wins.
        </p>
      </div>
      {discovery.situation_rounds + heldout.situation_rounds === 0 ? (
        <Empty>No comparable full-buy rounds contain this situation, so no response can be compared.</Empty>
      ) : (
        <>
          {compared.length > 0 ? (
            <ol className="responses">
              {compared.map((r) => (
                <ResponseCard key={r.response} r={r} responder={responder} />
              ))}
            </ol>
          ) : (
            <p className="panel no-comparison">
              None of the six responses had enough comparable rounds in earlier matches to compare. TACTOVYR needs at least
              30 rounds and 5 series on each side of a comparison before it reports a difference.
            </p>
          )}
          {thin.length > 0 && <ThinEvidence rows={thin} responder={responder} />}
        </>
      )}
    </>
  );
}

function ThinEvidence({ rows, responder }: { rows: ResponseResult[]; responder: string }) {
  return (
    <div className="panel thin">
      <h3>Not enough comparable rounds</h3>
      <p className="fine">Rounds where the {responder} did or did not respond this way. A difference is computed only from 30 rounds and 5 series per side.</p>
      <div className="table-wrap">
        <table tabIndex={0} className="table compact">
          <thead>
            <tr>
              <th scope="col">Response</th>
              <th scope="col" className="num">Earlier: with / without</th>
              <th scope="col" className="num">Later: with / without</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.response}>
                <th scope="row">{r.description.replace(/^Responder (\w)/, (_, c: string) => c.toUpperCase())}</th>
                <td className="num">{r.discovery.rounds_with} / {r.discovery.rounds_without}</td>
                <td className="num">{r.heldout.rounds_with} / {r.heldout.rounds_without}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ResponseCard({ r, responder }: { r: ResponseResult; responder: string }) {
  const d = r.discovery;
  const h = r.heldout;
  const positive = r.status === "supported" && (h.difference ?? 0) > 0;
  const negative = r.status === "supported" && (h.difference ?? 0) < 0;
  return (
    <li className={`panel response response-${r.status}`}>
      <div className="response-head">
        <h3>{r.description.replace(/^Responder/, responder[0]?.toUpperCase() + responder.slice(1))}</h3>
        <StatusBadge status={r.status} />
      </div>
      {positive && (
        <p className="verdict">
          Worth preparing: {responder} who did this won {pct(h.win_rate_with)} of later comparable rounds, against {pct(h.win_rate_without)} without it.
        </p>
      )}
      {negative && (
        <p className="verdict verdict-caution">
          Caution: {responder} who did this won less often in both periods ({pct(h.win_rate_with)} against {pct(h.win_rate_without)} later).
        </p>
      )}
      <p className="reason">{r.reason}</p>
      <div className="response-body">
        <EvidenceStrip
          title="Difference in round win rate, with and without the response"
          domain={[-0.5, 0.5]}
          zeroLine
          format={(v) => signedPts(v).replace(" pts", "")}
          rows={[
            { label: "Earlier", point: d.difference, ci: d.interval, note: "too few rounds" },
            { label: "Later", point: h.difference, ci: h.interval, note: "too few rounds" },
          ]}
        />
        <table tabIndex={0} className="table compact">
          <thead>
            <tr><th scope="col" /><th scope="col" className="num">With</th><th scope="col" className="num">Without</th><th scope="col" className="num">Difference</th></tr>
          </thead>
          <tbody>
            {([["Earlier", d], ["Later", h]] as const).map(([label, arm]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td className="num">{pct(arm.win_rate_with)} <span className="muted">({arm.rounds_with} rounds, {arm.series_with} series)</span></td>
                <td className="num">{pct(arm.win_rate_without)} <span className="muted">({arm.rounds_without} rounds, {arm.series_without} series)</span></td>
                <td className="num">{arm.difference === null ? "not computed" : <>{signedPts(arm.difference)} <span className="muted">({ptsInterval(arm.interval)})</span></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </li>
  );
}
