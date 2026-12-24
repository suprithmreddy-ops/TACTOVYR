import type { ReactNode } from "react";
import type { Loadable } from "../lib/useData";

export function Loading({ what }: { what: string }) {
  return (
    <div className="state state-loading" role="status" aria-live="polite">
      <svg className="loader" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
        <path d="M16 2 L30 16 L16 30 L2 16 Z" className="loader-frame" />
        <path d="M16 8 L24 16 L16 24 Z" className="loader-fill" />
      </svg>
      <span>Loading {what}</span>
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="state state-error" role="alert">
      <svg className="state-icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
        <path d="M10 2 L18 17 H2 Z" />
        <path d="M10 8 V11.5 M10 14 V14.2" />
      </svg>
      <span>{message}</span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="state state-empty">{children}</div>;
}

/** Render loading, error and idle states, and the content once data is ready. */
export function Load<T>({ data, what, idle, children }: { data: Loadable<T>; what: string; idle?: ReactNode; children: (value: T) => ReactNode }) {
  switch (data.state) {
    case "idle":
      return <>{idle ?? null}</>;
    case "loading":
      return <Loading what={what} />;
    case "error":
      return <ErrorState message={data.message} />;
    case "ready":
      return <>{children(data.data)}</>;
  }
}
