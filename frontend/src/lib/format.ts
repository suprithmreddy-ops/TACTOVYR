export function pct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "n/a";
  return `${(value * 100).toFixed(digits)}%`;
}

export function signedPts(value: number | null | undefined): string {
  if (value === null || value === undefined) return "n/a";
  const points = value * 100;
  return `${points > 0 ? "+" : points < 0 ? "−" : ""}${Math.abs(points).toFixed(1)} pts`;
}

export function interval(ci: [number, number] | null | undefined): string {
  if (!ci) return "";
  return `${pct(ci[0])} to ${pct(ci[1])}`;
}

export function ptsInterval(ci: [number, number] | null | undefined): string {
  if (!ci) return "";
  return `${signedPts(ci[0])} to ${signedPts(ci[1])}`;
}

export function titleCase(text: string): string {
  return text.replace(/(^|[\s-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase());
}

export function mapName(map: string | null | undefined): string {
  return map ? titleCase(map) : "All maps";
}

export function sideName(side: string): string {
  return side === "attacker" ? "Attack" : side === "defender" ? "Defence" : side;
}

export function abilityName(ability: string): string {
  return titleCase(ability.replace(/-/g, " "));
}

export const STATUS_LABEL: Record<string, string> = {
  supported: "Held in later matches",
  not_consistent: "Did not hold",
  insufficient: "Not enough evidence",
  observation: "No clear difference",
};

export const SPLIT_LABEL: Record<string, string> = {
  discovery: "Discovery",
  tuning: "Tuning",
  heldout: "Held-out",
};
