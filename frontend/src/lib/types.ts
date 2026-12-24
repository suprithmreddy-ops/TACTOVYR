export type Side = "attacker" | "defender";
export type Split = "discovery" | "tuning" | "heldout";
export type Status = "supported" | "not_consistent" | "insufficient" | "observation";

export interface TeamSummary {
  team_id: string;
  name: string;
  rounds: number;
  series: number;
  maps: string[];
  /** The map this team played most rounds on. */
  top_map: string | null;
}

export interface SplitSummary {
  split: string;
  series: number;
  first: string;
  last: string;
  events: string[];
}

export interface Meta {
  teams: TeamSummary[];
  maps: string[];
  splits: SplitSummary[];
  counts: { series: number; games: number; rounds: number; casts: number; kills: number };
  categories: string[];
  ability_categories: Record<string, string>;
  plan: Record<string, unknown>;
  plan_version: string;
}

export interface Pattern {
  ability: string;
  category: string;
  cell: [number, number];
  cell_center: [number, number];
  rounds_with: number;
  rounds_total: number;
  series_with: number;
  frequency: number | null;
  frequency_ci: [number, number];
  league_frequency: number | null;
  win_rate_with: number | null;
  win_rate_without: number | null;
  rounds_without: number;
  distinctive: boolean;
  map: string;
  side: Side;
}

export interface Bounds { min_x: number; min_y: number; max_x: number; max_y: number }

export interface Geometry {
  bounds: Bounds | null;
  footprint_cell_cm: number;
  footprint: [number, number][];
}

export interface RoundRow {
  series_id: string;
  game_id: string;
  round_no: number;
  side: Side;
  won: boolean;
  buy: string;
  split: Split;
  date: string;
}

// [round, player, ability, t_ms, x, y, grid_position, low_rate]
export type CastTuple = [number, number, number, number, number, number, number, number];
// [round, player, won_duel, first_kill, weapon, t_ms, x, y]
export type EngagementTuple = [number, number, number, number, number, number, number, number];

export interface TacticalData {
  team_id: string;
  team_name: string;
  map: string;
  geometry: Geometry;
  rounds: RoundRow[];
  players: { id: string; name: string; agents: string[] }[];
  abilities: { ability: string; agent: string; category: string }[];
  weapons: string[];
  casts: CastTuple[];
  casts_truncated: boolean;
  engagements: EngagementTuple[];
  engagements_truncated: boolean;
  patterns: Pattern[];
  pattern_cell_cm: number;
  pattern_min_frequency: number;
  phases: Record<string, [number, number | null]>;
  pattern_window: [number, number];
  coverage: {
    series: number; rounds: number; first_match: string | null; last_match: string | null;
    casts: number; supplement: number; low_rate: number; no_position: number;
  };
}

export interface OperatorPlayer {
  player_id: string;
  name: string;
  main_agent: string | null;
  rounds: number;
  series: number;
  operator_rounds: number;
  operator_rate: number | null;
  operator_rate_ci: [number, number];
  attack_rounds: number;
  attack_operator_rate: number | null;
  defense_rounds: number;
  defense_operator_rate: number | null;
  full_buy_rounds: number;
  full_buy_operator_rate: number | null;
  discovery_rounds: number;
  discovery_operator_rate: number | null;
  heldout_rounds: number;
  heldout_operator_rate: number | null;
  operator_round_win_rate: number | null;
  kills: number;
  operator_kills: number;
  first_kills: number;
  operator_first_kills: number;
  first_deaths: number;
  first_deaths_operator_round: number;
}

export interface OperatorMapRow {
  map: string;
  side: Side;
  rounds: number;
  operator_rounds: number;
  operator_rate: number | null;
  full_rounds: number;
  full_operator_rounds: number;
  full_buy_operator_rate: number | null;
  full_win_rate_with_operator: number | null;
  full_win_rate_without_operator: number | null;
  full_rounds_without_operator: number;
}

export interface OperatorEngagement {
  event_id: string;
  series_id: string;
  round_no: number;
  map: string;
  side: Side;
  killer_id: string;
  killer_name: string | null;
  first_kill: boolean;
  t_ms: number;
  x: number;
  y: number;
}

export interface Hotspot {
  map: string;
  side: Side;
  cell: [number, number];
  cell_center: [number, number];
  kills: number;
  first_kills: number;
  players: string[];
  series: number;
}

export interface OperatorData {
  geometry: Geometry | null;
  team_id: string;
  team_name: string;
  rounds: number;
  players: OperatorPlayer[];
  by_map: OperatorMapRow[];
  by_buy: { buy: string; rounds: number; operator_rounds: number; operator_rate: number | null }[];
  engagements: OperatorEngagement[];
  engagements_truncated: boolean;
  recurring_engagements: Hotspot[];
  engagement_cell_cm: number;
}

export interface Arm {
  response: string;
  description: string;
  rounds_with: number;
  rounds_without: number;
  series_with: number;
  series_without: number;
  win_rate_with: number | null;
  win_rate_without: number | null;
  difference: number | null;
  interval: [number, number] | null;
  sufficient: boolean;
}

export interface ResponseResult {
  response: string;
  description: string;
  status: Status;
  reason: string;
  discovery: Arm;
  heldout: Arm;
}

export interface SituationInfo {
  kind: "operator" | "pattern";
  map: string | null;
  opponent_side: Side;
  ability: string | null;
  cell: [number, number] | null;
  label: string;
}

export interface SituationContext {
  pool_rounds: number;
  situation_rounds: number;
  situation_series: number;
  responder_win_rate_in_situation: number | null;
  responder_win_rate_otherwise: number | null;
  rounds_otherwise: number;
}

export interface CounterResult {
  situation: SituationInfo;
  context: { discovery: SituationContext; heldout: SituationContext };
  responses: ResponseResult[];
  plan_version: string;
  opponent?: { team_id: string; rounds: number; rounds_with: number; frequency: number | null };
}

export interface CatalogEntry {
  kind: "operator" | "pattern";
  map: string | null;
  opponent_side: Side;
  ability?: string;
  cell?: [number, number];
  label: string;
  finding_id?: string;
  validation?: Status;
  opponent: { rounds?: number; rounds_with: number; rounds_total?: number; frequency: number | null };
}

export interface HeldoutEvaluation {
  status: Exclude<Status, "observation">;
  rounds_with: number;
  rounds_total: number;
  frequency: number | null;
  frequency_ci: [number, number];
  league_frequency: number | null;
  series: number;
  agent: string | null;
  agent_rounds: number | null;
}

export interface Finding {
  id: string;
  team_id: string;
  map: string;
  side: Side;
  ability: string;
  category: string;
  cell: [number, number];
  cell_center: [number, number];
  discovery: {
    rounds_with: number; rounds_total: number; frequency: number; frequency_ci: [number, number];
    league_frequency: number | null; series_with: number; win_rate_with: number | null; win_rate_without: number | null;
  };
  heldout: HeldoutEvaluation;
}

export interface Summary {
  supported: number;
  not_consistent: number;
  insufficient: number;
  total: number;
  support_rate: number | null;
}

export interface ValidationData {
  plan_version: string;
  chosen_min_frequency: number;
  tuning: (Summary & { min_frequency: number })[];
  heldout_summary: Summary;
  baseline_summary: Summary;
  findings: Finding[];
}

export interface Weakness {
  id: string;
  label: string;
  map: string;
  side: Side;
  rounds: number;
  series: number;
  win_rate: number;
  win_rate_ci: [number, number];
  league_win_rate: number;
  gap: number;
  text: string;
}

export interface BriefData {
  team_id: string;
  team_name: string;
  map: string | null;
  self_scout: boolean;
  plan_version: string;
  overview: {
    map: string; games: number; rounds: number; round_win_rate: number | null;
    attack_rounds: number; attack_win_rate: number | null; defense_rounds: number; defense_win_rate: number | null;
  }[];
  tendencies: (Finding & { text: string })[];
  tendency_counts: Record<string, number>;
  operator_threats: (OperatorPlayer & { text: string })[];
  operator_hotspots: Hotspot[];
  weaknesses: Weakness[];
  responses: {
    situation: SituationInfo;
    why: string;
    suggested: ResponseResult[];
    cautions: ResponseResult[];
    checked: number;
    statuses: Record<string, Status>;
  }[];
  priorities: { kind: string; ref: string; text: string }[];
  openings: string[];
  buys: string[];
  limitations: string[];
  evidence: { series_id: string; event: string; stage: string; scheduled_start: string; teams_label: string; split: string }[];
}

export interface RoundListRow {
  game_id: string;
  round_no: number;
  series_id: string;
  date: string;
  split: Split;
  side: Side;
  buy: string;
  won: boolean;
  win_type: string;
  opponent_team_id: string;
  opponent: string;
  game_number: number | null;
  score_team: number;
  score_opponent: number;
  has_track: boolean;
  habit: boolean;
}

export interface RoundList {
  team_id: string;
  map: string;
  rounds: RoundListRow[];
  habit: { side: Side; ability: string; cell: [number, number]; cell_cm: number } | null;
}

export interface ReplayPlayer {
  player_id: string;
  player_name: string;
  team_id: string;
  side: Side;
  agent: string | null;
  main_weapon: string | null;
  armor: string | null;
  loadout: number | null;
}

export type HitPart = "head" | "body" | "leg";
export type DamageKind = "enemy" | "team" | "self";
export type DeathKind = "kill" | "team" | "self";

/**
 * One hit: [t_ms, attacker, victim, amount, health after, part, kind, weapon,
 * attacker x, attacker y, victim x, victim y]; players are indexes into `players`.
 * Data ingested before hit details were recorded has only the first three fields.
 */
export type Hit = [
  number, number, number,
  (number | null)?, (number | null)?, (HitPart | null)?, DamageKind?, (string | null)?,
  (number | null)?, (number | null)?, (number | null)?, (number | null)?,
];

export interface ReplayTrack {
  /** 2 when deaths, revives and hit details are recorded. */
  v?: number;
  players: string[];
  /** [t_ms, then x, y, health per player]; health -1 means dead, null x/y means not in that snapshot. */
  frames: (number | null)[][];
  damage: Hit[];
  /** [t_ms, victim, killer or null, kind]. */
  deaths?: [number, number, number | null, DeathKind][];
  /** [t_ms, player]: a dead player back in the round (a resurrection or self-revive). */
  revives?: [number, number][];
  spike: [number, string, number | null, number | null][];
}

export interface ReplayCast {
  player_id: string;
  ability: string;
  category: string;
  t_ms: number;
  x: number;
  y: number;
}

export interface ReplayKill {
  killer_id: string;
  victim_id: string;
  weapon: string | null;
  first_kill: boolean;
  t_ms: number;
  killer_x: number | null;
  killer_y: number | null;
  victim_x: number | null;
  victim_y: number | null;
}

export interface ReplayData {
  game_id: string;
  round_no: number;
  series_id: string;
  attacker_team_id: string;
  defender_team_id: string;
  winner_team_id: string;
  win_type: string;
  duration_ms: number;
  map: string;
  game_number: number | null;
  date: string;
  event: string;
  split: Split;
  attacker_name: string;
  defender_name: string;
  score_attacker: number;
  score_defender: number;
  geometry: Geometry;
  players: ReplayPlayer[];
  track: ReplayTrack | null;
  casts: ReplayCast[];
  kills: ReplayKill[];
}

export interface PositionRound {
  game_id: string;
  round_no: number;
  side: Side;
  buy: string;
  won: boolean;
  split: string;
  date: string;
  opponent: string;
}

/** [round index, player index, agent, [x, y, x, y, ...] one pair per time step, null when unknown or dead] */
export type PositionSample = [number, number, string | null, (number | null)[]];

export interface PositionsData {
  team_id: string;
  map: string;
  start_ms: number;
  step_ms: number;
  steps: number;
  geometry: Geometry;
  players: { player_id: string; name: string }[];
  rounds: PositionRound[];
  sample_columns: string[];
  samples: PositionSample[];
}

export interface TimingBucket {
  label: string;
  duels: number;
  share: number | null;
}

export interface OpeningPlayer {
  player_id: string;
  name: string;
  duels: number;
  won: number;
  share: number | null;
  success: number | null;
  success_ci: [number, number] | null;
  league_success: number;
  attack_duels: number;
  attack_success: number | null;
  defense_duels: number;
  defense_success: number | null;
  discovery_duels: number;
  discovery_success: number | null;
  heldout_duels: number;
  heldout_success: number | null;
  top_weapon: string | null;
  enough: boolean;
}

export interface OpeningPoint {
  game_id: string;
  round_no: number;
  map: string;
  side: Side;
  team_won_duel: boolean;
  round_won: boolean;
  t_ms: number;
  weapon: string | null;
  killer_x: number;
  killer_y: number;
  victim_x: number;
  victim_y: number;
  date: string;
  team_player: string | null;
}

export interface OpeningsData {
  team_id: string;
  team_name: string;
  map: string | null;
  side: Side | null;
  team: {
    rounds: number;
    openings_won: number;
    openings_lost: number;
    opening_rate: number | null;
    opening_rate_ci: [number, number] | null;
    win_after_opening: number | null;
    win_after_losing_opening: number | null;
    discovery_rounds: number;
    discovery_opening_rate: number | null;
    heldout_rounds: number;
    heldout_opening_rate: number | null;
  };
  league: {
    rounds: number;
    opening_rate: number | null;
    win_after_opening: number | null;
    win_after_losing_opening: number | null;
    timing: TimingBucket[];
  };
  timing: TimingBucket[];
  players: OpeningPlayer[];
  spots: { map: string; side: Side; cell: [number, number]; duels: number; won: number; success: number | null }[];
  duel_cell_cm: number;
  weapons: { weapon: string; kills: number; share: number | null }[];
  points: OpeningPoint[];
  geometry: Geometry | null;
  takeaway: string[];
}

export type Buy = "eco" | "half" | "full";

export interface BuyDistribution {
  rounds: number;
  eco: number | null;
  half: number | null;
  full: number | null;
  win: Record<Buy, number | null>;
}

export interface PredictionScore {
  rounds: number;
  correct: number;
  accuracy: number | null;
  log_loss: number | null;
}

export interface EconomyData {
  team_id: string;
  team_name: string;
  map: string | null;
  side: Side | null;
  thresholds: { half: number; full: number };
  situations: { situation: string; label: string; team: BuyDistribution; league: BuyDistribution }[];
  overall: { team: BuyDistribution; league: BuyDistribution };
  weapons: {
    by_buy: { buy: Buy; weapons: { weapon: string; share: number | null; league_share: number | null }[] }[];
    players: { player_id: string; name: string; vandal: number; phantom: number; operator: number; rounds: number; vandal_share: number | null }[];
  };
  prediction: {
    fit_rounds: number;
    test_rounds: number;
    model: PredictionScore;
    league_model: PredictionScore;
    usual_buy: PredictionScore;
    verdict: "better" | "same" | "worse" | "untested" | "too_few";
    expect: { situation: string; label: string; side: Side; rounds: number; own_enough: boolean; likely: Buy; probabilities: Record<Buy, number> }[];
  };
  takeaway: string[];
}
