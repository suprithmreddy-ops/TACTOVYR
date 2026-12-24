import type { Bounds } from "./types";

export interface Projection {
  width: number;
  height: number;
  scale: number;
  toSvg: (x: number, y: number) => [number, number];
  cellRect: (cx: number, cy: number, cellCm: number) => { x: number; y: number; size: number };
}

/**
 * Project game coordinates (centimetres) into an SVG box that keeps the map's
 * aspect ratio. Game y grows upward, SVG y grows downward, so y is flipped.
 */
export function project(bounds: Bounds, width: number, padding = 16): Projection {
  const spanX = Math.max(1, bounds.max_x - bounds.min_x);
  const spanY = Math.max(1, bounds.max_y - bounds.min_y);
  const scale = (width - padding * 2) / spanX;
  const height = spanY * scale + padding * 2;
  const toSvg = (x: number, y: number): [number, number] => [
    padding + (x - bounds.min_x) * scale,
    padding + (bounds.max_y - y) * scale,
  ];
  return {
    width,
    height,
    scale,
    toSvg,
    cellRect: (cx, cy, cellCm) => {
      const [x, y] = toSvg(cx * cellCm, (cy + 1) * cellCm);
      return { x, y, size: cellCm * scale };
    },
  };
}

/** Bounds from the map metadata, or from the observed points when metadata is missing. */
export function boundsFrom(bounds: Bounds | null, cells: [number, number][], cellCm: number): Bounds | null {
  if (bounds) return bounds;
  if (!cells.length) return null;
  const xs = cells.map(([cx]) => cx * cellCm);
  const ys = cells.map(([, cy]) => cy * cellCm);
  return { min_x: Math.min(...xs), min_y: Math.min(...ys), max_x: Math.max(...xs) + cellCm, max_y: Math.max(...ys) + cellCm };
}

export function cellOf(x: number, y: number, cellCm: number): [number, number] {
  return [Math.floor(x / cellCm), Math.floor(y / cellCm)];
}
