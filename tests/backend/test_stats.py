from __future__ import annotations

import pytest

from tactovyr.stats import cluster_bootstrap_diff, wilson_interval


def test_wilson_reference_values() -> None:
    low, high = wilson_interval(5, 10)
    assert low == pytest.approx(0.2366, abs=1e-3) and high == pytest.approx(0.7634, abs=1e-3)
    low, high = wilson_interval(0, 10)
    assert low == 0 and high == pytest.approx(0.2775, abs=1e-3)


def test_wilson_edges() -> None:
    assert wilson_interval(0, 0) == (0.0, 1.0)
    with pytest.raises(ValueError):
        wilson_interval(11, 10)


def test_bootstrap_is_deterministic_and_centered() -> None:
    treated = [(f"s{i % 10}", i % 2 == 0) for i in range(200)]
    control = [(f"s{i % 10}", i % 2 == 0) for i in range(200)]
    first = cluster_bootstrap_diff(treated, control, 500, 1, 0.9)
    assert first == cluster_bootstrap_diff(treated, control, 500, 1, 0.9)
    assert first[0] == 0 and first[1] <= 0 <= first[2]


def test_bootstrap_detects_clear_difference() -> None:
    treated = [(f"s{i % 12}", i % 10 < 8) for i in range(240)]
    control = [(f"s{i % 12}", i % 10 < 3) for i in range(240)]
    point, low, high = cluster_bootstrap_diff(treated, control, 500, 3, 0.9)
    assert point == pytest.approx(0.5) and low > 0.3 and high < 0.7


def test_clustered_rounds_widen_the_interval() -> None:
    # Same totals, but outcomes concentrated in a few series must give a wider interval.
    spread = [(f"s{i}", i % 2 == 0) for i in range(100)]
    lumped = [(f"s{i // 25}", i < 50) for i in range(100)]
    control = [(f"c{i}", i % 2 == 0) for i in range(100)]
    _, l1, h1 = cluster_bootstrap_diff(spread, control, 1000, 5, 0.9)
    _, l2, h2 = cluster_bootstrap_diff(lumped, control, 1000, 5, 0.9)
    assert (h2 - l2) > (h1 - l1)


def test_bootstrap_requires_both_arms() -> None:
    with pytest.raises(ValueError):
        cluster_bootstrap_diff([], [("a", True)], 10, 1, 0.9)
