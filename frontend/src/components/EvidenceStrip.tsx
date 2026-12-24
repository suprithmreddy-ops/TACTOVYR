export interface StripRow {
  label: string;
  point: number | null;
  ci: [number, number] | null;
  reference?: number | null;
  note?: string;
}

interface Props {
  rows: StripRow[];
  domain: [number, number];
  referenceLabel?: string;
  zeroLine?: boolean;
  format: (value: number) => string;
  title: string;
}

const WIDTH = 320;
const ROW = 22;
const LEFT = 72;
const RIGHT = 46;

/** Discovery and held-out estimates on one axis, with intervals and a reference marker. */
export function EvidenceStrip({ rows, domain, referenceLabel, zeroLine, format, title }: Props) {
  const [lo, hi] = domain;
  const x = (v: number) => LEFT + ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (WIDTH - LEFT - RIGHT);
  const height = rows.length * ROW + 18;
  const description = rows
    .map((r) => `${r.label}: ${r.point === null ? "no estimate" : format(r.point)}${r.ci ? ` (interval ${format(r.ci[0])} to ${format(r.ci[1])})` : ""}${r.reference !== undefined && r.reference !== null ? `, ${referenceLabel ?? "reference"} ${format(r.reference)}` : ""}`)
    .join("; ");
  return (
    <svg className="strip" viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={`${title}. ${description}`}>
      <line x1={LEFT} x2={WIDTH - RIGHT} y1={height - 14} y2={height - 14} className="strip-axis" />
      {[lo, (lo + hi) / 2, hi].map((t) => (
        <text key={t} x={x(t)} y={height - 2} className="strip-tick" textAnchor="middle">
          {format(t)}
        </text>
      ))}
      {zeroLine && lo < 0 && hi > 0 && <line x1={x(0)} x2={x(0)} y1={2} y2={height - 14} className="strip-zero" />}
      {rows.map((r, i) => {
        const cy = i * ROW + 12;
        return (
          <g key={r.label}>
            <text x={0} y={cy + 4} className="strip-label">
              {r.label}
            </text>
            {r.reference !== undefined && r.reference !== null && (
              <line x1={x(r.reference)} x2={x(r.reference)} y1={cy - 8} y2={cy + 8} className="strip-ref" />
            )}
            {r.ci && <line x1={x(r.ci[0])} x2={x(r.ci[1])} y1={cy} y2={cy} className={`strip-ci strip-ci-${i}`} />}
            {r.point !== null ? (
              <>
                <circle cx={x(r.point)} cy={cy} r={4.5} className={`strip-point strip-point-${i}`} />
                <text x={WIDTH - 2} y={cy + 4} textAnchor="end" className={`strip-value strip-value-${i}`}>
                  {format(r.point)}
                </text>
              </>
            ) : (
              <text x={LEFT} y={cy + 4} className="strip-none">
                {r.note ?? "no estimate"}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
