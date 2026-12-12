"""Turn a game's own raw score into 0-100 points, the one scale leagues use."""

from __future__ import annotations

from typing import Any

MODES = ("linear", "table")


class ScoreRuleError(ValueError):
    pass


def validate_rule(rule: dict[str, Any]) -> None:
    mode = rule.get("mode")
    if mode == "linear":
        lo, hi = rule.get("min"), rule.get("max")
        if not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (lo, hi)) or lo >= hi:
            raise ScoreRuleError("linear score needs numeric min < max")
    elif mode == "table":
        steps = rule.get("steps")
        if not steps or not all(isinstance(s, list) and len(s) == 2 and 0 <= s[1] <= 100 for s in steps):
            raise ScoreRuleError("table score needs steps: [[raw, points 0-100], ...]")
    else:
        raise ScoreRuleError(f"score mode must be one of {MODES}")


def raw_range(rule: dict[str, Any]) -> tuple[float, float]:
    """The raw values a game may report. Anything outside is rejected, not clamped."""
    if rule["mode"] == "linear":
        return float(rule["min"]), float(rule["max"])
    raws = [s[0] for s in rule["steps"]]
    return float(min(raws)), float(max(raws))


def to_points(rule: dict[str, Any], raw: float) -> int:
    """0-100, rounded. Linear scales between min and max (flip with higherIsBetter=false).
    Table gives the points of the highest step whose raw value is at or below the score."""
    lo, hi = raw_range(rule)
    raw = min(max(float(raw), lo), hi)
    if rule["mode"] == "linear":
        frac = (raw - lo) / (hi - lo)
        if rule.get("higherIsBetter", True) is False:
            frac = 1 - frac
        return round(frac * 100)
    steps = sorted(rule["steps"], key=lambda s: s[0])
    points = steps[0][1]
    for threshold, pts in steps:
        if raw >= threshold:
            points = pts
    return int(points)
