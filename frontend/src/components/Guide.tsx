import { useEffect, useRef } from "react";

const SEEN_KEY = "tactovyr.guide.seen";

export function guideSeen(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* storage can be unavailable; the guide then shows again next visit */
  }
}

/** A short orientation shown on the first visit and on request. */
export function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);
  const close = () => {
    markSeen();
    onClose();
  };
  return (
    <dialog ref={ref} className="guide" aria-labelledby="guide-title" onClose={close} onCancel={close}>
      <h2 id="guide-title">How to read TACTOVYR</h2>
      <ol className="guide-steps">
        <li>
          <strong>Pick a team</strong> in the top bar. Every page then scouts that team; the map and period narrow it down.
        </li>
        <li>
          <strong>Discover.</strong> Habits are found in earlier matches: the same ability from the same spot, round after
          round, more often than other teams.
        </li>
        <li>
          <strong>Validate.</strong> Each habit is checked in later matches that played no part in finding it.{" "}
          <span className="status status-supported">Supported</span> means it held.
        </li>
        <li>
          <strong>Watch it.</strong> Round Replay plays back the rounds where a habit happened, with every player moving on the
          map. Switch to 3D to turn around the round on a model of the map, or to the time tower to see the whole round at once,
          with the clock as height.
        </li>
        <li>
          <strong>Prepare.</strong> The Counter-Strategy Lab shows how other teams answered. Match Prep puts everything on one
          screen before a match, and the Coach Brief prints it.
        </li>
      </ol>
      <div className="guide-actions">
        <button type="button" className="button button-primary" onClick={close} autoFocus>
          Start scouting
        </button>
      </div>
    </dialog>
  );
}
