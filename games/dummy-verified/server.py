"""Number Hunt: a minimal verified game, here to exercise the whole server-scored flow."""

import hashlib

from app.gamekit import GameError

MAX_GUESSES = 7


def new_game(ctx) -> dict:
    digest = hashlib.sha256(f"{ctx.secret}:{ctx.key}:{ctx.day.isoformat()}".encode()).digest()
    return {"secret": 1 + int.from_bytes(digest[:4], "big") % 100, "guesses": [], "status": "playing"}


def view(state: dict) -> dict:
    out = {
        "status": state["status"],
        "maxGuesses": MAX_GUESSES,
        "guesses": [{"value": g, "hint": "correct" if g == state["secret"] else ("higher" if g < state["secret"] else "lower")} for g in state["guesses"]],
    }
    if state["status"] != "playing":
        out["answer"] = state["secret"]
    return out


def act(state: dict, action: dict, ctx) -> dict:
    if state["status"] != "playing":
        raise GameError("that game is already over")
    value = action.get("value")
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 100:
        raise GameError("guess a whole number from 1 to 100")
    if value in state["guesses"]:
        raise GameError("you already guessed that number")
    state["guesses"].append(value)
    if value == state["secret"]:
        state["status"] = "won"
    elif len(state["guesses"]) >= MAX_GUESSES:
        state["status"] = "lost"
    return state


def result(state: dict):
    if state["status"] == "won":
        return MAX_GUESSES - len(state["guesses"]) + 1
    return 0 if state["status"] == "lost" else None
