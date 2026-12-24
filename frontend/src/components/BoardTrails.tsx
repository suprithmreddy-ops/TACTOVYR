import { useEffect, useMemo, useState } from "react";
import { fetchJson } from "../lib/api";
import { boundsFrom, project } from "../lib/geometry";
import type { PositionsData } from "../lib/types";

const WIDTH = 1000;
/** Enough paths to draw the map's shape without turning it into a solid block. */
const MAX_PATHS = 420;
/** The background waits for the page's own data before asking for its own. */
const DELAY_MS = 700;

/**
 * The board's texture: every path the team's players took on their most played
 * map, sampled every two seconds, drawn faintly behind the page. It is real
 * match data, so it changes with the team.
 */
export function BoardTrails({ teamId, map }: { teamId: string; map: string | null }) {
  const [data, setData] = useState<PositionsData | null>(null);

  useEffect(() => {
    setData(null);
    if (!map) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      fetchJson<PositionsData>("positions", { team_id: teamId, map })
        .then((d) => active && setData(d))
        .catch(() => undefined);
    }, DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [teamId, map]);

  const drawing = useMemo(() => {
    if (!data) return null;
    const g = data.geometry;
    const bounds = boundsFrom(g.bounds, g.footprint, g.footprint_cell_cm);
    if (!bounds) return null;
    const projection = project(bounds, WIDTH, 12);
    const every = Math.max(1, Math.ceil(data.samples.length / MAX_PATHS));
    const paths: string[] = [];
    data.samples.forEach(([, , , coords], i) => {
      if (i % every !== 0) return;
      let d = "";
      let pen = false;
      for (let k = 0; k < coords.length; k += 2) {
        const x = coords[k];
        const y = coords[k + 1];
        if (x === null || x === undefined || y === null || y === undefined) {
          pen = false;
          continue;
        }
        const [sx, sy] = projection.toSvg(x, y);
        d += `${pen ? "L" : "M"}${sx.toFixed(1)} ${sy.toFixed(1)}`;
        pen = true;
      }
      if (d.includes("L")) paths.push(d);
    });
    return { paths, width: projection.width, height: projection.height };
  }, [data]);

  if (!drawing || !map) return null;
  return (
    <div className="board-trails" aria-hidden="true">
      <svg viewBox={`0 0 ${drawing.width} ${drawing.height}`} preserveAspectRatio="xMidYMid meet">
        {drawing.paths.map((d, i) => (
          <path key={i} d={d} pathLength={1} />
        ))}
      </svg>
    </div>
  );
}
