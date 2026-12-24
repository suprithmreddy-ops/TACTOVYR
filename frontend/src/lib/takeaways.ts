import { abilityName, mapName, pct, sideName } from "./format";
import type { CounterResult, OperatorData, TacticalData, ValidationData } from "./types";

/** Takeaways built only from the figures a page already shows, so the sentence and the table never disagree. */

const MIN_PLAYER_ROUNDS = 40;
const MIN_WIN_GAP = 0.1;

export function tacticalTakeaway(d: TacticalData): string[] {
  const lines: string[] = [];
  const distinctive = d.patterns.filter((p) => p.distinctive);
  if (d.patterns.length === 0) {
    lines.push(`${d.team_name} have no repeated utility spot on ${mapName(d.map)} in the rounds shown.`);
    return lines;
  }
  const top = [...d.patterns].sort((a, b) => (b.frequency ?? 0) - (a.frequency ?? 0))[0];
  if (top) {
    lines.push(
      `Their most repeated habit on ${mapName(d.map)}: ${abilityName(top.ability)} from the same spot on ${sideName(top.side).toLowerCase()}, ` +
        `in ${top.rounds_with} of ${top.rounds_total} rounds (${pct(top.frequency)}), against ${pct(top.league_frequency)} for every team.`,
    );
    if (top.win_rate_with !== null && top.win_rate_without !== null && Math.abs(top.win_rate_with - top.win_rate_without) >= MIN_WIN_GAP) {
      const better = top.win_rate_with > top.win_rate_without;
      lines.push(
        `They win ${pct(top.win_rate_with)} of the rounds with it and ${pct(top.win_rate_without)} without, so it ${
          better ? "goes with their better rounds" : "does not save their rounds"
        }. That is a difference in these matches, not proof that the habit causes it.`,
      );
    }
  }
  lines.push(
    `${d.patterns.length} repeated spot${d.patterns.length === 1 ? "" : "s"} in total, ${distinctive.length} used clearly more than by every other team.`,
  );
  return lines;
}

export function operatorTakeaway(d: OperatorData): string[] {
  const regulars = d.players.filter((p) => p.rounds >= MIN_PLAYER_ROUNDS);
  const main = [...regulars].sort((a, b) => (b.operator_rate ?? 0) - (a.operator_rate ?? 0))[0];
  if (!main || !main.operator_rounds) return [`Nobody on ${d.team_name} starts rounds with an Operator in the rounds shown.`];
  const lines = [
    `${main.name} is their Operator player: one in ${pct(main.operator_rate)} of rounds, ${pct(main.attack_operator_rate)} on attack ` +
      `and ${pct(main.defense_operator_rate)} on defence.`,
  ];
  if (main.discovery_operator_rate !== null && main.heldout_operator_rate !== null) {
    lines.push(
      `It was ${pct(main.discovery_operator_rate)} in earlier matches and ${pct(main.heldout_operator_rate)} in later ones, so plan for it ` +
        `${Math.abs(main.discovery_operator_rate - main.heldout_operator_rate) < 0.1 ? "as a steady habit" : "but expect the share to move"}.`,
    );
  }
  const maps = d.by_map.filter((m) => m.rounds >= 20 && m.operator_rate !== null);
  const top = [...maps].sort((a, b) => (b.operator_rate ?? 0) - (a.operator_rate ?? 0))[0];
  if (top) lines.push(`They use it most on ${mapName(top.map)} ${sideName(top.side).toLowerCase()}: ${pct(top.operator_rate)} of ${top.rounds} rounds.`);
  return lines;
}

export function validationTakeaway(d: ValidationData, teamId: string, teamName: string): string[] {
  const h = d.heldout_summary;
  const b = d.baseline_summary;
  const mine = d.findings.filter((f) => f.team_id === teamId);
  const held = mine.filter((f) => f.heldout.status === "supported");
  const lines = [
    `Across every team, ${h.supported} of ${h.total} habits found in early matches held in later ones (${pct(h.support_rate)}). ` +
      `Repeated spots that failed the early-match test held only ${pct(b.support_rate)} of the time, so passing it is a real signal.`,
  ];
  if (mine.length) {
    lines.push(`For ${teamName}: ${held.length} of ${mine.length} habits held.${held.length ? " Those are the ones worth preparing for." : ""}`);
  } else {
    lines.push(`No habit of ${teamName} was strong enough in early matches to be tested.`);
  }
  return lines;
}

export function counterTakeaway(d: CounterResult): string[] {
  const held = d.responses.filter((r) => r.status === "supported");
  const failed = d.responses.filter((r) => r.status === "not_consistent");
  const lines: string[] = [];
  const when = d.situation.label.charAt(0).toLowerCase() + d.situation.label.slice(1);
  const list = (rs: typeof held) => rs.map((r) => r.description.replace(/\.$/, "")).join("; ");
  if (held.length) {
    lines.push(`When ${when}, what helped in early matches and kept helping in later ones: ${list(held)}.`);
  } else {
    lines.push("No answer to this situation both helped in early matches and kept helping in later ones.");
  }
  if (failed.length) lines.push(`Looked good early but did not hold: ${list(failed)}.`);
  return lines;
}
