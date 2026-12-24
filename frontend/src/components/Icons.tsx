import type { Page } from "../lib/route";

const PATHS: Record<Page, string> = {
  // Concentric rings with a bearing line: a summary view.
  overview: "M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18Zm0 5a4 4 0 1 1 0 8a4 4 0 0 1 0-8Zm0 4L18.4 5.6",
  // Folded map with a marked location.
  tactical: "M3 6l6-2l6 2l6-2v14l-6 2l-6-2l-6 2Zm6-2v14m6-12v14",
  // Scope reticle.
  operator: "M12 4a8 8 0 1 1 0 16a8 8 0 0 1 0-16ZM12 1v5m0 12v5M1 12h5m12 0h5M12 11v2",
  // Two moves meeting head-on.
  counter: "M3 8h11m-3-3l3 3l-3 3M21 16H10m3-3l-3 3l3 3",
  // A timeline with a confirmed point.
  validation: "M3 19h18M6 19v-4m6 4V9m6 10v-7M9.5 6.5l2.5 2.5l5-5",
  // A sheet with lines of text.
  brief: "M6 3h9l4 4v14H6ZM15 3v4h4M9 11h7M9 15h7M9 18h4",
  // A frame with a play mark: watching a round back.
  replay: "M3 5h18v14H3ZM10 9v6l5-3Z",
  prep: "M9 4h6v3H9ZM6 6h3M15 6h3v15H6V6M9 12l2 2l4-4M9 17h6",
  openings: "M5 19L14 10M14 10l2-6l4 4l-6 2ZM5 5l4 4M3 21l2-2",
  economy: "M4 7h16v10H4ZM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5ZM7 7V5h10v2",
  positions: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9ZM12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2Z",
};

export function ModuleIcon({ page }: { page: Page }) {
  return (
    <svg className="module-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d={PATHS[page]} />
    </svg>
  );
}

// Original glyphs for ability types, drawn on a 24-unit grid.
const CATEGORY_PATHS: Record<string, string> = {
  // A soft cloud.
  smoke: "M7 17a4 4 0 0 1 .6-8A5 5 0 0 1 17 8.5A3.8 3.8 0 0 1 17 17Z",
  // A burst of light.
  flash: "M12 3v5m0 8v5M3 12h5m8 0h5M5.6 5.6l3.5 3.5m5.8 5.8l3.5 3.5m0-12.8l-3.5 3.5m-5.8 5.8l-3.5 3.5",
  // An eye.
  recon: "M2.5 12S6 6 12 6s9.5 6 9.5 6S18 18 12 18S2.5 12 2.5 12Zm9.5-3a3 3 0 1 1 0 6a3 3 0 0 1 0-6Z",
  // A tripwire between two posts.
  trap: "M4 6v12M20 6v12M4 12h16M9 10l-2 2l2 2m6-4l2 2l-2 2",
  // A blast.
  damage: "M12 2l2 6l6-2l-3 5l5 3l-6 1l1 6l-5-4l-5 4l1-6l-6-1l5-3l-3-5l6 2Z",
  // A closing bracket around a point.
  control: "M5 5h4M5 5v4m14-4h-4m4 0v4M5 19h4m-4 0v-4m14 4h-4m4 0v-4M12 10a2 2 0 1 1 0 4a2 2 0 0 1 0-4Z",
  // A raised barrier.
  wall: "M3 19h18M5 19V9h14v10M5 14h14M9.5 9v5m5 0v5",
  // A forward dash.
  movement: "M3 12h12m-4-5l5 5l-5 5M18 6v12",
  ultimate: "M12 2l3 7h7l-5.5 4.5L18.5 21L12 16.5L5.5 21l2-7.5L2 9h7Z",
};

/** Ability type glyph centred on (x, y) inside an SVG. */
export function CategoryGlyph({ category, x, y, size }: { category: string; x: number; y: number; size: number }) {
  const path = CATEGORY_PATHS[category] ?? "M12 8a4 4 0 1 1 0 8a4 4 0 0 1 0-8Z";
  const scale = size / 24;
  return (
    <path d={path} className={`glyph glyph-${category}`} transform={`translate(${x - size / 2} ${y - size / 2}) scale(${scale})`} aria-hidden="true" />
  );
}
