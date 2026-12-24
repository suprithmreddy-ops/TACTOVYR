import type { Projection } from "../lib/geometry";
import type { Bounds, Geometry } from "../lib/types";

const GRID_CM = 1000;

interface Props {
  id: string;
  geometry: Geometry;
  bounds: Bounds;
  projection: Projection;
}

/**
 * The schematic floor shared by every map view: the walkable area (cells where
 * players stood, plus cast and kill positions), blurred and re-thresholded into
 * a smooth outline, with a rim, a 10 m grid clipped to the floor, and a
 * background. Draw it first; other layers go on top.
 */
export function MapBase({ id, geometry, bounds, projection }: Props) {
  const floorCell = geometry.footprint_cell_cm * projection.scale;
  const floorRects = geometry.footprint.map(([cx, cy]) => {
    const r = projection.cellRect(cx, cy, geometry.footprint_cell_cm);
    return <rect key={`${cx},${cy}`} x={r.x} y={r.y} width={r.size + 0.5} height={r.size + 0.5} />;
  });
  const grid = [];
  for (let x = Math.ceil(bounds.min_x / GRID_CM) * GRID_CM; x <= bounds.max_x; x += GRID_CM) {
    const [sx] = projection.toSvg(x, 0);
    grid.push(<line key={`gx${x}`} x1={sx} x2={sx} y1={0} y2={projection.height} />);
  }
  for (let y = Math.ceil(bounds.min_y / GRID_CM) * GRID_CM; y <= bounds.max_y; y += GRID_CM) {
    const [, sy] = projection.toSvg(0, y);
    grid.push(<line key={`gy${y}`} x1={0} x2={projection.width} y1={sy} y2={sy} />);
  }
  // Blur spreads each cell over its neighbours; the alpha threshold then cuts a smooth edge.
  const blur = Math.max(1.2, floorCell * 0.55);
  return (
    <>
      <defs>
        <filter id={`${id}-smooth`} x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation={blur} />
          <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />
        </filter>
        <filter id={`${id}-inner`} x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
          <feGaussianBlur stdDeviation={blur} />
          <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />
          <feMorphology operator="erode" radius={1.4} />
        </filter>
        <clipPath id={`${id}-clip`}>{floorRects}</clipPath>
      </defs>
      <rect x="0" y="0" width={projection.width} height={projection.height} className="map-bg" />
      <g aria-hidden="true" className="map-base">
        <g filter={`url(#${id}-smooth)`} className="map-rim">{floorRects}</g>
        <g filter={`url(#${id}-inner)`} className="map-floor">{floorRects}</g>
        <g className="map-grid" clipPath={`url(#${id}-clip)`}>{grid}</g>
      </g>
    </>
  );
}
