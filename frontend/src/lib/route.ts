import { useCallback, useEffect, useState } from "react";

export const PAGES = ["overview", "tactical", "replay", "positions", "openings", "economy", "operator", "counter", "validation", "prep", "brief"] as const;
export type Page = (typeof PAGES)[number];

export interface Route {
  page: Page;
  params: URLSearchParams;
}

const ALLOWED_PARAMS = new Set(["team", "map", "split", "self", "situation", "status", "finding", "game", "round", "side", "ability", "cx", "cy"]);

export function parseHash(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const page = (PAGES as readonly string[]).includes(path) ? (path as Page) : "overview";
  const raw = new URLSearchParams(query);
  const params = new URLSearchParams();
  for (const [key, value] of raw) {
    if (ALLOWED_PARAMS.has(key) && /^[A-Za-z0-9'_:,.\-]{1,80}$/.test(value)) params.set(key, value);
  }
  return { page, params };
}

export function buildHash(page: Page, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const text = query.toString();
  return `#/${page}${text ? `?${text}` : ""}`;
}

export function useRoute(): [Route, (page: Page, params: Record<string, string | null | undefined>) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const navigate = useCallback((page: Page, params: Record<string, string | null | undefined>) => {
    const hash = buildHash(page, params);
    if (hash !== window.location.hash) window.location.hash = hash;
  }, []);
  return [route, navigate];
}
