import { mapName, pct } from "./format";
import type { BriefData } from "./types";

/** Team chats such as Discord cap a message at 2,000 characters. */
export const CHAT_LIMIT = 2000;

/**
 * A plain-text version of the brief for pasting into a team chat: priorities,
 * Operator threats, weak spots and only the responses that held up in later
 * matches. Lines are dropped from the end of each list, never cut mid-sentence,
 * to stay within the chat limit.
 */
export function briefToText(b: BriefData): string {
  const rounds = b.overview.reduce((n, o) => n + o.rounds, 0);
  const title = b.self_scout ? `Self-scouting brief: ${b.team_name}` : `Preparation brief: ${b.team_name}`;
  const header = [`**${title}**`, `${mapName(b.map)}, ${rounds} rounds. Analysis plan ${b.plan_version}.`];

  // Priorities already repeat the top Operator threats and weak spots; list only the rest.
  const listed = new Set(b.priorities.map((p) => p.text));
  const extra = (texts: string[]) => texts.filter((t) => !listed.has(t)).map((t) => `- ${t}`);
  const sections: [string, string[]][] = [
    ["Priorities", b.priorities.map((p, i) => `${i + 1}. ${p.text}`)],
    ["Other Operator players", extra(b.operator_threats.map((p) => p.text))],
    [b.self_scout ? "Where we also underperform" : "Other weak spots", extra(b.weaknesses.map((w) => w.text))],
    ["Opening duels", (b.openings ?? []).map((t) => `- ${t}`)],
    ["Buying", (b.buys ?? []).map((t) => `- ${t}`)],
    [
      "Responses that held up in later matches",
      b.responses.flatMap((r) =>
        r.suggested.map((s) => `- ${r.situation.label}: ${s.description.toLowerCase()} (${pct(s.heldout.win_rate_with)} against ${pct(s.heldout.win_rate_without)}).`),
      ),
    ],
  ];

  const footer = "Habits and responses were found in earlier matches and checked against later ones.";
  const build = (limits: number[]) =>
    [
      ...header,
      ...sections.flatMap(([heading, lines], i) => (lines.length && (limits[i] ?? 0) > 0 ? ["", `**${heading}**`, ...lines.slice(0, limits[i])] : [])),
      "",
      footer,
    ].join("\n");

  const limits = sections.map(([, lines]) => lines.length);
  let text = build(limits);
  // Trim the longest list first until the message fits.
  while (text.length > CHAT_LIMIT && limits.some((n) => n > 0)) {
    const longest = limits.indexOf(Math.max(...limits));
    limits[longest] = (limits[longest] ?? 0) - 1;
    text = build(limits);
  }
  return text;
}
