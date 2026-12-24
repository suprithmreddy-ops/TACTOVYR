/** The few sentences a coach should take from a page, written from the figures on it. */
export function Takeaway({ lines, title = "What to take from this" }: { lines: string[]; title?: string }) {
  if (lines.length === 0) return null;
  return (
    <section className="takeaway" aria-label={title}>
      <h2 className="takeaway-title">{title}</h2>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
