"""What an administrator has switched for a game at runtime: hidden from players, or pinned to the store's carousel.

The rows are tiny and read on most requests, so they are kept in memory for a few seconds and dropped whenever an
admin changes one. (One server process, so the cache is per process, like the rate limiter.)
"""

from __future__ import annotations

import time

from fastapi import Request
from sqlalchemy import select

from .db import GameOverride
from .registry import GameDef

TTL_SECONDS = 5.0


def load_overrides(request: Request) -> dict[str, GameOverride]:
    state = request.app.state
    cached = getattr(state, "overrides_cache", None)
    if cached and time.monotonic() - cached[0] < TTL_SECONDS:
        return cached[1]
    with state.Session() as s:
        rows = {o.game_key: o for o in s.scalars(select(GameOverride))}
        s.expunge_all()
    state.overrides_cache = (time.monotonic(), rows)
    return rows


def forget_overrides(request: Request) -> None:
    request.app.state.overrides_cache = None


def is_enabled(request: Request, game: GameDef) -> bool:
    o = load_overrides(request).get(game.key)
    return o is None or o.enabled


def is_featured(request: Request, game: GameDef) -> bool:
    """An admin's choice wins; with none, the manifest's."""
    o = load_overrides(request).get(game.key)
    return game.featured if o is None or o.featured is None else o.featured


def enabled_games(request: Request) -> list[GameDef]:
    return [g for g in request.app.state.registry.all() if is_enabled(request, g)]
