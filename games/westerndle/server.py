"""Westerndle, the daily campus-building guessing game, as a verified Noise Floor game.

The answer lives only in the server-held state. The browser sees feedback on each guess and, once
the game is over, the answer. Scoring matches Westerndle: a win is guesses left plus one (1 to 7),
a loss is 0, and the hub converts that to 0-100.

Ported from Westerndle's daily mode. Photo and endless modes aren't part of this port.
"""

from __future__ import annotations

import json
import os
import random
from datetime import date
from pathlib import Path

from app.gamekit import GameError

from .logic import Building, score_guess

HERE = Path(__file__).resolve().parent
MAX_GUESSES = 7
LAUNCH_DATE = date(2026, 9, 1)  # puzzle #1, same as Westerndle, so puzzle numbers carry over
# Free clues: (guesses needed, key, label)
CLUES = [(0, "category", "Type"), (2, "zone", "Zone"), (4, "decade", "Built")]
ZONE_NAMES = {"Core": "Core campus", "North": "North campus", "South": "South campus", "Residence": "Residence", "Affiliate": "Affiliated college"}

_BUILDINGS: dict[str, dict] = {b["id"]: b for b in json.loads((HERE / "buildings.json").read_text())["buildings"]}
_FACTS: dict = json.loads((HERE / "facts.json").read_text())
# Only buildings with a verified year and size can be an answer, so every clue is trustworthy.
_ELIGIBLE = sorted(i for i, b in _BUILDINGS.items() if b.get("year_built") is not None and b.get("size_sqft") is not None)


def _building(b: dict) -> Building:
    return Building(b["id"], b["name"], b["lat"], b["lon"], b["zone"], b["category"], b.get("year_built"), b.get("size_sqft"))


def puzzle_number(day: date) -> int:
    return (day - LAUNCH_DATE).days + 1


def daily_answer_id(day: date, secret: str) -> str:
    """Secret-seeded schedule: every building once per cycle, in an order the source doesn't reveal.
    Uses WESTERNDLE_SECRET when set, so the order matches Westerndle's own."""
    ids = list(_ELIGIBLE)
    cycle, index = divmod(puzzle_number(day) - 1, len(ids))
    random.Random(f"{os.environ.get('WESTERNDLE_SECRET', secret)}:{cycle}").shuffle(ids)
    return ids[index]


def info() -> dict:
    """Public data for the autocomplete. Attributes are only revealed by guessing."""
    return {"buildings": [{"id": b["id"], "name": b["name"], "aliases": b.get("aliases", [])} for b in sorted(_BUILDINGS.values(), key=lambda b: b["name"])], "maxGuesses": MAX_GUESSES}


def new_game(ctx) -> dict:
    return {"puzzle": puzzle_number(ctx.day), "answer": daily_answer_id(ctx.day, ctx.secret), "guesses": [], "status": "playing"}


def _clue(answer: dict, key: str) -> str:
    if key == "category":
        return answer["category"]
    if key == "zone":
        return ZONE_NAMES.get(answer["zone"], answer["zone"])
    return f"{answer['year_built'] // 10 * 10}s"


def view(state: dict) -> dict:
    answer = _BUILDINGS[state["answer"]]
    n = len(state["guesses"])
    out = {
        "puzzle": state["puzzle"],
        "status": state["status"],
        "maxGuesses": MAX_GUESSES,
        "guesses": [{**score_guess(_building(_BUILDINGS[g]), _building(answer)), "lat": _BUILDINGS[g]["lat"], "lon": _BUILDINGS[g]["lon"]} for g in state["guesses"]],
    }
    if state["status"] == "playing":
        out["clues"] = [{"key": k, "label": label, "after": after, "value": _clue(answer, k) if n >= after else None} for after, k, label in CLUES]
    else:
        sources = _FACTS.get("sources", {})
        out["answer"] = {
            "id": answer["id"], "name": answer["name"], "lat": answer["lat"], "lon": answer["lon"],
            "facts": [{"text": f["text"], "source": sources.get(f["source"])} for f in _FACTS.get("facts", {}).get(answer["id"], []) if f["source"] in sources],
        }
    return out


def act(state: dict, action: dict, ctx) -> dict:
    if state["status"] != "playing":
        raise GameError("that game is already over")
    if action.get("type") != "guess":
        raise GameError("unknown action")
    bid = action.get("buildingId")
    if not isinstance(bid, str) or bid not in _BUILDINGS:
        raise GameError("pick a building from the list")
    if bid in state["guesses"]:
        raise GameError("you already guessed that building")
    state["guesses"].append(bid)
    if bid == state["answer"]:
        state["status"] = "won"
    elif len(state["guesses"]) >= MAX_GUESSES:
        state["status"] = "lost"
    return state


def result(state: dict) -> float | None:
    """Raw score once the game is over: guesses left plus one for a win, 0 for a loss."""
    if state["status"] == "won":
        return MAX_GUESSES - len(state["guesses"]) + 1
    return 0 if state["status"] == "lost" else None
