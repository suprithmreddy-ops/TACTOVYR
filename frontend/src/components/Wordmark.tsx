/** An X and an O joined by a route: the oldest notation on any tactics board. */
export function Wordmark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
        <path d="M4 5l7 7m0-7l-7 7" className="mark-x" />
        <path d="M9 18c2 6 8 9 13 8" className="mark-route" />
        <circle cx="24" cy="22" r="4.5" className="mark-o" />
      </svg>
      <span className="wordmark-text">TACTOVYR</span>
    </span>
  );
}
