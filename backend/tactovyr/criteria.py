"""The analysis plan: data scope, chronological splits and decision thresholds.

These values were fixed before held-out results were computed. Changing any of
them changes PLAN_VERSION, which every validation result reports, so a result
can always be traced to the exact plan that produced it.
"""

from __future__ import annotations

import hashlib
import json

# Series are assigned to a split by event, so every round of a series stays in
# one split and no series straddles a boundary.
SPLIT_EVENTS: dict[str, tuple[str, ...]] = {
    "discovery": ("VCT Americas - Kickoff 2025", "VCT Americas - Stage 1 2025"),
    "tuning": ("VALORANT Masters - Masters Toronto",),
    "heldout": ("VCT Americas - Stage 2 2025",),
}
SPLIT_ORDER = ("discovery", "tuning", "heldout")

# Opening window: utility cast in the first OPENING_MS after the barriers drop.
OPENING_MS = 25_000
# Spatial cells used to define a recurring utility location (centimetres).
PATTERN_CELL_CM = 800

# Team economy buckets by total loadout value at the end of the buy phase.
PISTOL_ROUNDS = frozenset({1, 13})
FULL_BUY_MIN = 18_000
HALF_BUY_MIN = 9_000

# Tendency discovery (team-specific utility location patterns).
TENDENCY_MIN_ROUNDS = 10          # team rounds on that map and side in the split
TENDENCY_MIN_OCCURRENCES = 4      # rounds in which the pattern was seen
TENDENCY_FREQ_CANDIDATES = (0.25, 0.35, 0.45)  # chosen on the tuning split
TENDENCY_DEFAULT_MIN_FREQ = 0.35  # used if the tuning split cannot decide
TENDENCY_EVAL_MIN_ROUNDS = 8      # held-out rounds needed to judge a tendency
# A tendency must be distinctive: the lower 95% Wilson bound of the team's
# frequency has to exceed the rate of every other team in the same situation.
# In the evaluation split it must still be distinctive, and its upper 95%
# Wilson bound must reach the discovery threshold, so a pattern that dropped
# well below the level it was discovered at does not count as supported.

# Counter-strategy comparisons.
COUNTER_MIN_ROUNDS_PER_ARM = 30
COUNTER_MIN_SERIES_PER_ARM = 5
COUNTER_MIN_ROUND_DURATION_MS = OPENING_MS  # responses are measured in the opening window only
BOOTSTRAP_RESAMPLES = 2000
BOOTSTRAP_SEED = 20250101
CONFIDENCE = 0.90

# Weakness flags on win rates.
WEAKNESS_MIN_ROUNDS = 15

PLAN: dict[str, object] = {
    "split_events": SPLIT_EVENTS,
    "opening_ms": OPENING_MS,
    "pattern_cell_cm": PATTERN_CELL_CM,
    "economy": {"pistol_rounds": sorted(PISTOL_ROUNDS), "full_buy_min": FULL_BUY_MIN, "half_buy_min": HALF_BUY_MIN},
    "tendency": {
        "min_rounds": TENDENCY_MIN_ROUNDS,
        "min_occurrences": TENDENCY_MIN_OCCURRENCES,
        "freq_candidates": TENDENCY_FREQ_CANDIDATES,
        "default_min_freq": TENDENCY_DEFAULT_MIN_FREQ,
        "eval_min_rounds": TENDENCY_EVAL_MIN_ROUNDS,
        "rule": "discovery: freq >= min_freq and wilson_low_95 > league_rate; "
                "evaluation: wilson_low_95 > league_rate and wilson_high_95 >= min_freq",
    },
    "counter": {
        "min_rounds_per_arm": COUNTER_MIN_ROUNDS_PER_ARM,
        "min_series_per_arm": COUNTER_MIN_SERIES_PER_ARM,
        "min_round_duration_ms": COUNTER_MIN_ROUND_DURATION_MS,
        "bootstrap_resamples": BOOTSTRAP_RESAMPLES,
        "bootstrap_seed": BOOTSTRAP_SEED,
        "confidence": CONFIDENCE,
    },
    "weakness_min_rounds": WEAKNESS_MIN_ROUNDS,
}

PLAN_VERSION = hashlib.sha256(json.dumps(PLAN, sort_keys=True, default=list).encode()).hexdigest()[:12]


def split_for_event(event: str, mapping: dict[str, tuple[str, ...]] | None = None) -> str | None:
    for split, events in (mapping or SPLIT_EVENTS).items():
        if event in events:
            return split
    return None
