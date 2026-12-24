import { useEffect, useState } from "react";
import { fetchJson, type Params } from "./api";

export type Loadable<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; data: T };

/** Fetch an endpoint whenever its parameters change; `enabled` false keeps it idle. */
export function useData<T>(endpoint: string, params: Params, enabled = true): Loadable<T> {
  const key = JSON.stringify([endpoint, params, enabled]);
  const [result, setResult] = useState<Loadable<T>>({ state: enabled ? "loading" : "idle" });
  useEffect(() => {
    if (!enabled) {
      setResult({ state: "idle" });
      return;
    }
    let active = true;
    setResult({ state: "loading" });
    fetchJson<T>(endpoint, params)
      .then((data) => active && setResult({ state: "ready", data }))
      .catch((error: unknown) => active && setResult({ state: "error", message: error instanceof Error ? error.message : "Request failed." }));
    return () => {
      active = false;
    };
  }, [key]);
  return result;
}
