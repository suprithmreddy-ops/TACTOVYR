import type { ReactNode, RefObject } from "react";

interface Props {
  host: RefObject<HTMLDivElement | null>;
  failed: boolean;
  label: string;
  onReset: () => void;
  /** Hide the controls hint, for small decorative views. */
  quiet?: boolean;
  /** Controls shown in a row above the view. */
  tools?: ReactNode;
  /** Drawn over the view, such as the round clock. */
  overlay?: ReactNode;
}

/** The box a 3D view draws into, with the reset button and a plain message if 3D cannot start. */
export function SceneFrame({ host, failed, label, onReset, quiet = false, tools, overlay }: Props) {
  if (failed) {
    return (
      <div className="board3d board3d-failed" role="status">
        3D could not start in this browser. Switch back to 2D to keep working.
      </div>
    );
  }
  const frame = (
    <div className="board3d">
      <div ref={host} className="board3d-host" role="img" aria-label={label} />
      {overlay}
      {!quiet && (
        <div className="board3d-bar">
          <span className="board3d-hint">Drag to turn, scroll or pinch to zoom, right-drag to move</span>
          <button type="button" className="button button-quiet board3d-reset" onClick={onReset}>
            Reset view
          </button>
        </div>
      )}
    </div>
  );
  if (!tools) return frame;
  return (
    <div className="board3d-wrap">
      <div className="board3d-tools">{tools}</div>
      {frame}
    </div>
  );
}
