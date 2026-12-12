import pytest

from app.scoring import ScoreRuleError, raw_range, to_points, validate_rule


def test_linear_scales_to_100():
    rule = {"mode": "linear", "min": 0, "max": 7}
    assert [to_points(rule, r) for r in (0, 3.5, 7)] == [0, 50, 100]


def test_linear_lower_is_better_flips():
    rule = {"mode": "linear", "min": 20, "max": 120, "higherIsBetter": False}  # seconds
    assert to_points(rule, 20) == 100 and to_points(rule, 120) == 0 and to_points(rule, 70) == 50


def test_linear_clamps_outside_range():
    rule = {"mode": "linear", "min": 0, "max": 10}
    assert to_points(rule, -5) == 0 and to_points(rule, 99) == 100


def test_table_uses_highest_step_reached():
    rule = {"mode": "table", "steps": [[0, 0], [10, 40], [50, 80], [100, 100]]}
    assert [to_points(rule, r) for r in (0, 9, 10, 49, 50, 100)] == [0, 0, 40, 40, 80, 100]
    assert raw_range(rule) == (0.0, 100.0)


@pytest.mark.parametrize("rule", [
    {"mode": "linear", "min": 5, "max": 5}, {"mode": "linear", "min": "a", "max": 3},
    {"mode": "table", "steps": []}, {"mode": "table", "steps": [[1, 101]]}, {"mode": "curve"}, {},
])
def test_bad_rules_rejected(rule):
    with pytest.raises(ScoreRuleError):
        validate_rule(rule)
