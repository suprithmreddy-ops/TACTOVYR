"""Small, dependency-free statistical helpers."""

from __future__ import annotations

import math
import random
from collections import defaultdict
from collections.abc import Iterable, Sequence
from statistics import NormalDist


def z_value(confidence: float) -> float:
    return NormalDist().inv_cdf(0.5 + confidence / 2)


def wilson_interval(successes: int, trials: int, confidence: float = 0.95) -> tuple[float, float]:
    """Wilson score interval for a binomial proportion. Returns (0, 1) when there are no trials."""
    if trials <= 0:
        return 0.0, 1.0
    if not 0 <= successes <= trials:
        raise ValueError("successes must be between 0 and trials")
    z = z_value(confidence)
    p = successes / trials
    denom = 1 + z * z / trials
    centre = (p + z * z / (2 * trials)) / denom
    half = z * math.sqrt(p * (1 - p) / trials + z * z / (4 * trials * trials)) / denom
    low = 0.0 if successes == 0 else max(0.0, centre - half)
    high = 1.0 if successes == trials else min(1.0, centre + half)
    return low, high


def cluster_bootstrap_diff(
    treated: Sequence[tuple[str, bool]],
    control: Sequence[tuple[str, bool]],
    resamples: int,
    seed: int,
    confidence: float,
) -> tuple[float, float, float]:
    """Difference in win rate (treated minus control) with a percentile interval.

    Each observation is (cluster_id, won). Clusters are series: rounds of the same
    series are correlated, so whole series are resampled rather than rounds. A
    series can contribute rounds to both arms; resampling it keeps them together.
    """
    if not treated or not control:
        raise ValueError("both arms need observations")
    by_cluster: dict[str, list[list[int]]] = defaultdict(lambda: [[0, 0], [0, 0]])
    for arm, rows in ((0, treated), (1, control)):
        for cluster, won in rows:
            cell = by_cluster[cluster][arm]
            cell[0] += int(won)
            cell[1] += 1
    clusters = list(by_cluster.values())
    point = _rate(treated) - _rate(control)
    rng = random.Random(seed)
    diffs = []
    for _ in range(resamples):
        tw = tn = cw = cn = 0
        for _ in range(len(clusters)):
            (a_w, a_n), (b_w, b_n) = rng.choice(clusters)
            tw += a_w
            tn += a_n
            cw += b_w
            cn += b_n
        if tn and cn:
            diffs.append(tw / tn - cw / cn)
    if not diffs:
        return point, -1.0, 1.0
    diffs.sort()
    alpha = (1 - confidence) / 2
    low = diffs[int(math.floor(alpha * (len(diffs) - 1)))]
    high = diffs[int(math.ceil((1 - alpha) * (len(diffs) - 1)))]
    return point, low, high


def _rate(rows: Iterable[tuple[str, bool]]) -> float:
    rows = list(rows)
    return sum(1 for _, won in rows if won) / len(rows)
