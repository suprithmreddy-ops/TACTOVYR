import { useId, useMemo, type KeyboardEvent } from "react";
import { boundsFrom, project } from "../lib/geometry";
import { MapBase } from "./MapBase";
import type { Geometry } from "../lib/types";

export interface HeatCell {
  cx: number;
  cy: number;
  value: number;
  title: string;
}

export interface MapPoint {
  x: number;
  y: number;
  kind: "won" | "lost" | "cast" | "operator";
  title: string;
  /** Opens the round this point belongs to. */
  onSelect?: () => void;
}

export interface Highlight {
  cx: number;
  cy: number;
  cellCm: number;
  label: string;
  active: boolean;
  rank?: number;
  onSelect?: () => void;
}

interface Props {
  geometry: Geometry;
  heatCellCm: number;
  heat: HeatCell[];
  points: MapPoint[];
  highlights: Highlight[];
  label: string;
  width?: number;
}

const SCALE_BAR_CM = 1000;

/** Deepen the ink wash towards dark ink as intensity rises. */
function heatColour(t: number): string {
  const from = [63, 111, 158];
  const to = [16, 36, 58];
  const k = Math.max(0, Math.min(1, (t - 0.55) / 0.45));
  const [r, g, b] = from.map((c, i) => Math.round(c + ((to[i] ?? c) - c) * k));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Schematic map: the outline is the area covered by every observed position on
 * the map (where players stood, cast and fought, all teams), smoothed. It is not an official map
 * image. Orientation follows game coordinates.
 */
export function MapCanvas({ geometry, heatCellCm, heat, points, highlights, label, width = 640 }: Props) {
  const id = useId().replace(/:/g, "");
  const bounds = boundsFrom(geometry.bounds, geometry.footprint, geometry.footprint_cell_cm);
  const projection = useMemo(() => (bounds ? project(bounds, width, 18) : null), [bounds, width]);
  if (!projection || !bounds) return <div className="state state-empty">No position data for this map.</div>;

  const heatCell = heatCellCm * projection.scale;
  const max = Math.max(1, ...heat.map((h) => h.value));
  const barPx = SCALE_BAR_CM * projection.scale;

  return (
    <svg className="map-canvas" viewBox={`0 0 ${projection.width} ${projection.height}`} role="group" aria-label={label}>
      <defs>
        {/* Blur, then quantise opacity into bands: reads like contour lines on a heat map. */}
        <filter id={`${id}-heat`} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation={heatCell * 0.5} />
          <feComponentTransfer>
            <feFuncA type="discrete" tableValues="0 0.12 0.26 0.42 0.58 0.74 0.88" />
          </feComponentTransfer>
        </filter>
        <filter id={`${id}-core`} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation={heatCell * 0.35} />
          <feComponentTransfer>
            <feFuncA type="discrete" tableValues="0 0 0.55 0.9" />
          </feComponentTransfer>
        </filter>
        <radialGradient id={`${id}-vignette`} cx="50%" cy="50%" r="70%">
          <stop offset="55%" stopColor="#f6f8fa" stopOpacity="0" />
          <stop offset="100%" stopColor="#f6f8fa" stopOpacity="0.8" />
        </radialGradient>
      </defs>
      <MapBase id={id} geometry={geometry} bounds={bounds} projection={projection} />

      <g className="map-heat" aria-hidden="true">
        <g filter={`url(#${id}-heat)`}>
          {heat.map((h) => {
            const r = projection.cellRect(h.cx, h.cy, heatCellCm);
            const t = h.value / max;
            return <rect key={`h${h.cx},${h.cy}`} x={r.x} y={r.y} width={r.size} height={r.size} fill="#3f6f9e" opacity={0.35 + 0.65 * t} />;
          })}
        </g>
        <g filter={`url(#${id}-core)`}>
          {heat
            .filter((h) => h.value / max >= 0.6)
            .map((h) => {
              const r = projection.cellRect(h.cx, h.cy, heatCellCm);
              const t = h.value / max;
              return <rect key={`c${h.cx},${h.cy}`} x={r.x} y={r.y} width={r.size} height={r.size} fill={heatColour(t)} opacity={t} />;
            })}
        </g>
      </g>
      <g>
        {heat.map((h) => {
          const r = projection.cellRect(h.cx, h.cy, heatCellCm);
          return (
            <rect key={`t${h.cx},${h.cy}`} x={r.x} y={r.y} width={r.size} height={r.size} className="heat-hit">
              <title>{h.title}</title>
            </rect>
          );
        })}
      </g>

      <rect x="0" y="0" width={projection.width} height={projection.height} fill={`url(#${id}-vignette)`} pointerEvents="none" aria-hidden="true" />

      <g className="map-points">
        {points.map((p, i) => {
          const [x, y] = projection.toSvg(p.x, p.y);
          const link = p.onSelect ? { onClick: p.onSelect, className: "pt-link" } : null;
          if (p.kind === "lost") {
            return (
              <g key={i} className={`pt pt-lost${link ? " pt-link" : ""}`} onClick={link?.onClick}>
                <path d={`M${x - 2.6} ${y - 2.6}L${x + 2.6} ${y + 2.6}M${x + 2.6} ${y - 2.6}L${x - 2.6} ${y + 2.6}`} />
                <title>{p.title}</title>
              </g>
            );
          }
          return (
            <circle key={i} cx={x} cy={y} r={p.kind === "operator" ? 3.8 : p.kind === "cast" ? 2 : 2.8} className={`pt pt-${p.kind}${link ? " pt-link" : ""}`}
              onClick={link?.onClick}>
              <title>{p.title}</title>
            </circle>
          );
        })}
      </g>

      <g>
        {highlights.map((h) => {
          const r = projection.cellRect(h.cx, h.cy, h.cellCm);
          const interactive = Boolean(h.onSelect);
          return (
            <g
              key={`p${h.cx},${h.cy},${h.label}`}
              className={`pattern-cell${h.active ? " is-active" : ""}`}
              {...(interactive
                ? {
                    role: "button",
                    tabIndex: 0,
                    // The name starts with the number shown on the cell, so voice control can use what is seen.
                    "aria-label": h.rank !== undefined ? `${h.rank}. ${h.label}` : h.label,
                    "aria-pressed": h.active,
                    onClick: h.onSelect,
                    onKeyDown: (e: KeyboardEvent) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        h.onSelect?.();
                      }
                    },
                  }
                : {})}
            >
              {h.active && (
                <rect className="pattern-pulse" x={r.x} y={r.y} width={r.size} height={r.size} rx={r.size / 2} aria-hidden="true" />
              )}
              <rect x={r.x} y={r.y} width={r.size} height={r.size} rx={r.size / 2} />
              <circle cx={r.x + r.size / 2} cy={r.y + r.size / 2} r={Math.max(1.6, r.size * 0.07)} className="pattern-core" aria-hidden="true" />
              {h.rank !== undefined && (
                <g className="pattern-badge" aria-hidden="true">
                  <circle cx={r.x + r.size * 0.15} cy={r.y + r.size * 0.15} r={8} />
                  <text x={r.x + r.size * 0.15} y={r.y + r.size * 0.15 + 3.4} textAnchor="middle">{h.rank}</text>
                </g>
              )}
              <title>{h.label}</title>
            </g>
          );
        })}
      </g>

      <g className="scale-bar" aria-hidden="true" transform={`translate(${18}, ${projection.height - 14})`}>
        <line x1={0} x2={barPx} y1={0} y2={0} />
        <line x1={0} x2={0} y1={-4} y2={4} />
        <line x1={barPx} x2={barPx} y1={-4} y2={4} />
        <text x={barPx + 6} y={4}>10 m</text>
      </g>
    </svg>
  );
}
