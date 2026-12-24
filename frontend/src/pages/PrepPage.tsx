import type { Context } from "../App";
import { Empty, Load } from "../components/States";
import { abilityName, mapName, pct, sideName } from "../lib/format";
import type { BriefData, Buy, EconomyData, OpeningsData } from "../lib/types";
import { useData } from "../lib/useData";

const BUY_LABEL: Record<Buy, string> = { eco: "save", half: "half buy", full: "full buy" };
const KEY_SITUATIONS = ["after_pistol_win", "after_pistol_loss", "after_losses"];

/** One screen to read before a match: everything the other pages found about this opponent, on this map. */
export function PrepPage({ ctx }: { ctx: Context }) {
  const team = ctx.meta.teams.find((t) => t.team_id === ctx.teamId);
  const params = { team_id: ctx.teamId, map: ctx.map };
  const brief = useData<BriefData>("brief", { ...params, self_scout: false });
  const openings = useData<OpeningsData>("openings", params);
  const economy = useData<EconomyData>("economy", params);
  return (
    <section className="page">
      <h1 className="page-title">
        Match prep: {team?.name}
        {ctx.map ? ` on ${mapName(ctx.map)}` : ""}
      </h1>
      <p className="lede">
        Everything the other pages found about {team?.name}, on one screen: what to prepare for first, the habits that held in
        later matches, how they open rounds, how they buy, and what has worked against them.
      </p>
      {!ctx.map && (
        <div className="panel prep-maps">
          <h2>Pick the map you will play</h2>
          <div className="chip-row">
            {team?.maps.map((m) => (
              <button key={m} type="button" className="chip" onClick={() => ctx.go("prep", { map: m })}>
                {mapName(m)}
              </button>
            ))}
          </div>
          <p className="fine">Without a map, the page covers all of their maps.</p>
        </div>
      )}

      <Load data={brief} what="the preparation">
        {(b) => (
          <>
            <div className="panel prep-first">
              <h2>Prepare for these first</h2>
              {b.priorities.length === 0 ? (
                <Empty>Nothing stands out clearly enough to prepare for first. Read the sections below.</Empty>
              ) : (
                <ol className="priorities">
                  {b.priorities.map((p) => (
                    <li key={p.ref} className={`priority-${p.kind}`}>
                      {p.text}
                    </li>
                  ))}
                </ol>
              )}
              <div className="featured-actions">
                <button type="button" className="button button-primary" onClick={() => ctx.go("brief", { self: "0" })}>
                  Open the printable coach brief
                </button>
              </div>
            </div>

            <div className="two-col">
              <div className="panel">
                <h2>Habits that held</h2>
                {b.tendencies.filter((t) => t.heldout.status === "supported").length === 0 ? (
                  <Empty>No habit of theirs held up in later matches{ctx.map ? " on this map" : ""}.</Empty>
                ) : (
                  <ul className="prep-list">
                    {b.tendencies
                      .filter((t) => t.heldout.status === "supported")
                      .map((t) => (
                        <li key={t.id}>
                          <span className="status status-supported">Held</span>
                          <span>
                            {abilityName(t.ability)} from the same spot, {mapName(t.map)} {sideName(t.side).toLowerCase()}:{" "}
                            {t.heldout.rounds_with} of {t.heldout.rounds_total} later rounds ({pct(t.heldout.frequency)}).{" "}
                            <button
                              type="button"
                              className="link-button"
                              onClick={() =>
                                ctx.go("replay", {
                                  map: t.map,
                                  side: t.side,
                                  ability: t.ability,
                                  cx: String(t.cell[0]),
                                  cy: String(t.cell[1]),
                                })
                              }
                            >
                              Watch it
                            </button>
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>

              <div className="panel">
                <h2>What has worked against them</h2>
                {b.responses.every((r) => r.suggested.length === 0) ? (
                  <Empty>No answer to their habits both helped in early matches and kept helping in later ones.</Empty>
                ) : (
                  <ul className="prep-list">
                    {b.responses.flatMap((r) =>
                      r.suggested.map((s) => (
                        <li key={`${r.situation.label}-${s.response}`}>
                          <span className="status status-supported">Held</span>
                          <span>
                            <strong>{r.situation.label}:</strong> {s.description} Rounds won {pct(s.heldout.win_rate_with)} with it and{" "}
                            {pct(s.heldout.win_rate_without)} without, in later matches.
                          </span>
                        </li>
                      )),
                    )}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </Load>

      <div className="two-col">
        <div className="panel">
          <h2>How they open rounds</h2>
          <Load data={openings} what="opening duels">
            {(o) => (
              <>
                <ul className="brief-list">
                  {o.takeaway.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                <button type="button" className="link-button" onClick={() => ctx.go("openings")}>
                  Open Opening Duels
                </button>
              </>
            )}
          </Load>
        </div>
        <div className="panel">
          <h2>How they buy</h2>
          <Load data={economy} what="economy data">
            {(e) => (
              <>
                <ul className="prep-list">
                  {e.prediction.expect
                    .filter((x) => KEY_SITUATIONS.includes(x.situation))
                    .map((x) => (
                      <li key={`${x.situation}-${x.side}`}>
                        <span className="prep-side">{sideName(x.side)}</span>
                        <span>
                          {x.own_enough ? (
                            <>
                              {x.label}: most likely a <strong>{BUY_LABEL[x.likely]}</strong> ({pct(x.probabilities[x.likely])}, from{" "}
                              {x.rounds} of their rounds).
                            </>
                          ) : (
                            <>
                              {x.label}: only {x.rounds} of their rounds; most teams make a <strong>{BUY_LABEL[x.likely]}</strong> here.
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                </ul>
                <ul className="brief-list">
                  {e.takeaway.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                <button type="button" className="link-button" onClick={() => ctx.go("economy")}>
                  Open Economy &amp; Buys
                </button>
              </>
            )}
          </Load>
        </div>
      </div>
    </section>
  );
}
