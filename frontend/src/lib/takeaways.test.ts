import { describe, expect, it } from "vitest";
import { counterTakeaway, operatorTakeaway, validationTakeaway } from "./takeaways";
import type { CounterResult, OperatorData, ValidationData } from "./types";

const summary = (supported: number, total: number) => ({ supported, not_consistent: total - supported, insufficient: 0, total, support_rate: supported / total });

describe("takeaways", () => {
  it("states how many habits held, overall and for the team", () => {
    const v = {
      plan_version: "x",
      chosen_min_frequency: 0.35,
      tuning: [],
      heldout_summary: summary(35, 92),
      baseline_summary: summary(8, 100),
      findings: [
        { team_id: "79", heldout: { status: "supported" } },
        { team_id: "79", heldout: { status: "not_consistent" } },
        { team_id: "1", heldout: { status: "supported" } },
      ],
    } as unknown as ValidationData;
    const lines = validationTakeaway(v, "79", "Cloud9");
    expect(lines[0]).toContain("35 of 92");
    expect(lines[0]).toContain("8%");
    expect(lines[1]).toBe("For Cloud9: 1 of 2 habits held. Those are the ones worth preparing for.");
  });

  it("names the Operator player only from regular players", () => {
    const player = (name: string, rounds: number, rate: number) => ({
      name, rounds, operator_rounds: Math.round(rounds * rate), operator_rate: rate,
      attack_operator_rate: rate, defense_operator_rate: rate, discovery_operator_rate: rate, heldout_operator_rate: rate,
    });
    const d = {
      team_name: "Cloud9",
      players: [player("sub", 10, 0.9), player("OXY", 400, 0.3)],
      by_map: [],
    } as unknown as OperatorData;
    const lines = operatorTakeaway(d);
    expect(lines[0]).toMatch(/^OXY is their Operator player/);
    expect(lines[1]).toContain("as a steady habit");
  });

  it("lists answers that held and answers that did not", () => {
    const r = {
      situation: { label: "Attackers hold an Operator on Abyss" },
      responses: [
        { status: "supported", description: "Defenders used a flash first." },
        { status: "not_consistent", description: "Defenders pushed early." },
        { status: "insufficient", description: "Defenders stacked a site." },
      ],
    } as unknown as CounterResult;
    const lines = counterTakeaway(r);
    expect(lines[0]).toBe("When attackers hold an Operator on Abyss, what helped in early matches and kept helping in later ones: Defenders used a flash first.");
    expect(lines[1]).toBe("Looked good early but did not hold: Defenders pushed early.");
  });
});
