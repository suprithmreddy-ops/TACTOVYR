import { describe, expect, it } from "vitest";
import { briefToText, CHAT_LIMIT } from "./briefText";
import type { BriefData } from "./types";

function brief(priorities: number): BriefData {
  return {
    team_id: "1", team_name: "Northwind", map: "solace", self_scout: false, plan_version: "abc123def456",
    overview: [{ map: "solace", games: 4, rounds: 90, round_win_rate: 0.5, attack_rounds: 45, attack_win_rate: 0.5, defense_rounds: 45, defense_win_rate: 0.5 }],
    tendencies: [], tendency_counts: {},
    operator_threats: [],
    operator_hotspots: [],
    weaknesses: [{ text: "Full-buy rounds on Solace as defender: 40% won over 30 rounds, against 55% for other teams." }] as BriefData["weaknesses"],
    responses: [],
    priorities: Array.from({ length: priorities }, (_, i) => ({ kind: "tendency", ref: `T${i}`, text: `They cast Trapwire from the same 8 m area in ${i + 20} of 73 defender rounds on Solace (an observed habit that held in later matches).` })),
    openings: ["They win the opening duel in 52% of rounds."], buys: [],
    limitations: [], evidence: [],
  };
}

describe("briefToText", () => {
  it("lists priorities and weak spots with a header", () => {
    const text = briefToText(brief(2));
    expect(text.startsWith("**Preparation brief: Northwind**\nSolace, 90 rounds. Analysis plan abc123def456.")).toBe(true);
    expect(text).toContain("1. They cast Trapwire");
    expect(text).toContain("**Other weak spots**\n- Full-buy rounds on Solace");
    expect(text).not.toContain("**Operator**");
  });

  it("does not repeat lines already listed as priorities", () => {
    const b = brief(1);
    b.priorities.push({ kind: "weakness", ref: "W1", text: b.weaknesses[0]!.text });
    const text = briefToText(b);
    expect(text.split(b.weaknesses[0]!.text)).toHaveLength(2);
    expect(text).not.toContain("**Other weak spots**");
  });


  it("drops whole lines to fit a chat message", () => {
    const text = briefToText(brief(40));
    expect(text.length).toBeLessThanOrEqual(CHAT_LIMIT);
    expect(text).toContain("**Other weak spots**");
    expect(text.split("\n").every((line) => !line.startsWith("1") || line.endsWith(").") || line.endsWith("."))).toBe(true);
  });

  it("includes opening duels and leaves out empty sections", () => {
    const text = briefToText(brief(1));
    expect(text).toContain("**Opening duels**");
    expect(text).toContain("They win the opening duel in 52% of rounds.");
    expect(text).not.toContain("**Buying**");
  });
});
