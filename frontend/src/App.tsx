import { useEffect, useMemo, useState } from "react";
import { BoardTrails } from "./components/BoardTrails";
import { Guide, guideSeen } from "./components/Guide";
import { ModuleIcon } from "./components/Icons";
import { Load } from "./components/States";
import { Wordmark } from "./components/Wordmark";
import { mapName, SPLIT_LABEL } from "./lib/format";
import { type Page, useRoute } from "./lib/route";
import type { Meta } from "./lib/types";
import { useData } from "./lib/useData";
import { BriefPage } from "./pages/BriefPage";
import { CounterPage } from "./pages/CounterPage";
import { EconomyPage } from "./pages/EconomyPage";
import { OpeningsPage } from "./pages/OpeningsPage";
import { OperatorPage } from "./pages/OperatorPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PositioningPage } from "./pages/PositioningPage";
import { PrepPage } from "./pages/PrepPage";
import { ReplayPage } from "./pages/ReplayPage";
import { TacticalPage } from "./pages/TacticalPage";
import { ValidationPage } from "./pages/ValidationPage";

const NAV: { page: Page; label: string }[] = [
  { page: "overview", label: "Overview" },
  { page: "tactical", label: "Tactical Map" },
  { page: "replay", label: "Round Replay" },
  { page: "positions", label: "Positioning" },
  { page: "openings", label: "Opening Duels" },
  { page: "economy", label: "Economy & Buys" },
  { page: "operator", label: "Operator Profiler" },
  { page: "counter", label: "Counter-Strategy Lab" },
  { page: "validation", label: "Strategy Validation" },
  { page: "prep", label: "Match Prep" },
  { page: "brief", label: "Coach Brief" },
];

/** The menu follows the scouting workflow: find habits, answer them, check they last, hand over. */
const NAV_GROUPS: { title: string | null; pages: Page[] }[] = [
  { title: null, pages: ["overview"] },
  { title: "Discover", pages: ["tactical", "replay", "positions", "openings", "economy", "operator"] },
  { title: "Counter", pages: ["counter"] },
  { title: "Validate", pages: ["validation"] },
  { title: "Hand over", pages: ["prep", "brief"] },
];

export interface Context {
  meta: Meta;
  teamId: string;
  map: string | null;
  split: string | null;
  params: URLSearchParams;
  go: (page: Page, extra?: Record<string, string | null | undefined>) => void;
}

export function App() {
  const meta = useData<Meta>("meta", {});
  return (
    <Load data={meta} what="dataset">
      {(m) => <Shell meta={m} />}
    </Load>
  );
}

function Shell({ meta }: { meta: Meta }) {
  const [route, navigate] = useRoute();
  const [guideOpen, setGuideOpen] = useState(() => !guideSeen());
  const defaultTeam = useMemo(() => meta.teams.find((t) => t.name === "Cloud9")?.team_id ?? [...meta.teams].sort((a, b) => b.rounds - a.rounds)[0]?.team_id ?? "", [meta.teams]);
  const requested = route.params.get("team");
  const team = meta.teams.find((t) => t.team_id === requested) ?? meta.teams.find((t) => t.team_id === defaultTeam);
  const mapParam = route.params.get("map");
  const map = mapParam && team?.maps.includes(mapParam) ? mapParam : null;
  const splitParam = route.params.get("split");
  const split = splitParam && splitParam in SPLIT_LABEL ? splitParam : null;

  const base = { team: team?.team_id, map, split };
  const go = (page: Page, extra: Record<string, string | null | undefined> = {}) => navigate(page, { ...base, ...extra });

  useEffect(() => {
    const current = NAV.find((n) => n.page === route.page)?.label ?? "Overview";
    document.title = `${current} | TACTOVYR`;
  }, [route.page]);

  if (!team) return <div className="state state-error">No teams found in the analytical database. Run ingestion first.</div>;
  const ctx: Context = { meta, teamId: team.team_id, map, split, params: route.params, go };

  return (
    <div className="shell">
      <BoardTrails teamId={team.team_id} map={map ?? team.top_map} />
      <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <a className="brand" href="#/overview" aria-label="TACTOVYR overview">
          <Wordmark />
        </a>
        <div className="context" role="group" aria-label="Scouting context">
          <span className="context-word">Scouting</span>
          <select aria-label="Team" value={team.team_id} onChange={(e) => navigate(route.page, { ...base, team: e.target.value, map: null })}>
            {[...meta.teams]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((t) => (
                <option key={t.team_id} value={t.team_id}>
                  {t.name} ({t.series} series)
                </option>
              ))}
          </select>
          <span className="context-word">on</span>
          <select aria-label="Map" value={map ?? ""} onChange={(e) => navigate(route.page, { ...base, map: e.target.value || null })}>
            <option value="">all maps</option>
            {team.maps.map((m) => (
              <option key={m} value={m}>
                {mapName(m)}
              </option>
            ))}
          </select>
          <span className="context-word">in</span>
          <select aria-label="Period" value={split ?? ""} onChange={(e) => navigate(route.page, { ...base, split: e.target.value || null })}>
            <option value="">all periods</option>
            {meta.splits.map((s) => (
              <option key={s.split} value={s.split}>
                {SPLIT_LABEL[s.split] ?? s.split} ({s.first} to {s.last})
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="link-button guide-link" onClick={() => setGuideOpen(true)}>
          How to read this
        </button>
      </header>
      <nav className="sidenav" aria-label="Modules">
        {NAV_GROUPS.map((g) => (
          <div key={g.title ?? "home"} className="nav-group">
            {g.title && <p className="nav-group-title">{g.title}</p>}
            <ul>
              {g.pages.map((page) => (
                <li key={page}>
                  <a href={`#/${page}?team=${team.team_id}${map ? `&map=${map}` : ""}${split ? `&split=${split}` : ""}`} aria-current={route.page === page ? "page" : undefined}>
                    <ModuleIcon page={page} />
                    {NAV.find((n) => n.page === page)?.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main id="main" tabIndex={-1}>
        <div className="page-stage" key={route.page}>
          {route.page === "overview" && <OverviewPage ctx={ctx} />}
          {route.page === "tactical" && <TacticalPage ctx={ctx} />}
          {route.page === "replay" && <ReplayPage ctx={ctx} />}
          {route.page === "positions" && <PositioningPage ctx={ctx} />}
          {route.page === "openings" && <OpeningsPage ctx={ctx} />}
          {route.page === "economy" && <EconomyPage ctx={ctx} />}
          {route.page === "prep" && <PrepPage ctx={ctx} />}
          {route.page === "operator" && <OperatorPage ctx={ctx} />}
          {route.page === "counter" && <CounterPage ctx={ctx} />}
          {route.page === "validation" && <ValidationPage ctx={ctx} />}
          {route.page === "brief" && <BriefPage ctx={ctx} />}
        </div>
        <footer className="footer">
          <Wordmark />
          <p>
            Match data provided by GRID. Analysis plan {meta.plan_version}. Findings are checked against later
            matches before they are called supported. The lines behind the page are the paths {team.name} players took on{" "}
            {mapName(map ?? team.top_map ?? "")}.
          </p>
        </footer>
      </main>
    </div>
  );
}
