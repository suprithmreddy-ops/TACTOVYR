interface Props {
  value: number | null;
  tone?: "accent" | "signal" | "muted";
  label: string;
}

/** A thin horizontal bar for a share between 0 and 1. */
export function RateBar({ value, tone = "accent", label }: Props) {
  const width = Math.max(0, Math.min(1, value ?? 0)) * 100;
  return (
    <svg className={`rate-bar rate-bar-${tone}`} viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label={label}>
      <rect className="rate-bar-track" x="0" y="0" width="100" height="6" rx="3" />
      {width > 0 && <rect className="rate-bar-fill" x="0" y="0" width={Math.max(width, 1.5)} height="6" rx="3" />}
    </svg>
  );
}
