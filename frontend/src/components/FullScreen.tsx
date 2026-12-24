import { useEffect, useState, type RefObject } from "react";

/** Show an element on the whole screen, and back. Hidden where the browser does not allow full screen. */
export function FullScreenButton({ target }: { target: RefObject<HTMLElement | null> }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const update = () => setOn(document.fullscreenElement !== null && document.fullscreenElement === target.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [target]);
  if (typeof document === "undefined" || !document.fullscreenEnabled) return null;
  const toggle = () => {
    if (on) void document.exitFullscreen().catch(() => undefined);
    else void target.current?.requestFullscreen().catch(() => undefined);
  };
  return (
    <button type="button" className="button button-quiet fullscreen-button" onClick={toggle} aria-pressed={on}>
      <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
        {on ? <path d="M8 3v5H3M12 3v5h5M8 17v-5H3M12 17v-5h5" /> : <path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" />}
      </svg>
      {on ? "Exit full screen" : "Full screen"}
    </button>
  );
}

/**
 * Scroll an element up under the top bar when part of it is off screen, so a view
 * and its controls are seen together after switching.
 */
export function bringIntoView(el: HTMLElement | null): void {
  if (!el || document.fullscreenElement) return;
  const r = el.getBoundingClientRect();
  if (r.top >= 0 && r.bottom <= window.innerHeight) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
}
