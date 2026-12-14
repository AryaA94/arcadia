"""Integration API v1: how a game on its own server reports verified results.

    Player opens the game from Arcadia  ->  the launch URL carries a one-time `arcadia_code`
    Partner server  POST /api/v1/games/{game}/sessions               {code}        -> {sessionId, player, day, ...}
    Partner server  POST /api/v1/games/{game}/sessions/{id}/result   {raw, details} -> {accepted, points, duplicate}

Every call is server to server with the game's partner key. The code is spent by the first exchange, a session takes one
result (repeating the same result is harmless, a different one is refused), and nothing a player's browser holds can
produce or change a score. The older /api/partner/{game}/score call still works for partners that haven't moved.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from .db import PlaySession, User
from .deps import RateLimiter, rate_limit, today
from .games import get_game
from .partners import SESSION_HOURS, check_partner_key, hash_code, record_partner_score

router = APIRouter(prefix="/api/v1")

PING_FIELDS = ("key", "name", "cadence")


def _aware(t: datetime | None) -> datetime | None:
    return t if t is None or t.tzinfo else t.replace(tzinfo=UTC)


def authorize(request: Request, key: str, authorization: str | None):
    """The partner game this key belongs to, after the key and the game's own request budget have been checked."""
    game = get_game(request, key, kind="external")
    check_partner_key(request, game, authorization)
    state = request.app.state
    if state.settings.rate_limits:
        lim = state.limiters.get("v1:game")
        if lim is None:
            lim = state.limiters.setdefault("v1:game", RateLimiter(state.settings.partner_requests_per_minute, 60))
        if not lim.allow(game.key):
            raise HTTPException(429, "this game is sending too many requests; slow down", headers={"Retry-After": str(lim.retry_after(game.key))})
    return game


def _public_game(game) -> dict:
    return {"key": game.key, "name": game.name, "cadence": game.cadence, "score": game.score}


@router.get("/games/{key}", dependencies=[Depends(rate_limit("v1", 1200, 60, by="ip"))])
def ping(key: str, request: Request, authorization: str | None = Header(default=None)):
    """Check your key and see what Arcadia expects of this game's scores."""
    game = authorize(request, key, authorization)
    return {"ok": True, "game": _public_game(game), "today": today(request).isoformat()}


class ExchangeIn(BaseModel):
    code: str = Field(min_length=8, max_length=128)


@router.post("/games/{key}/sessions", dependencies=[Depends(rate_limit("v1", 1200, 60, by="ip"))])
def exchange(key: str, body: ExchangeIn, request: Request, authorization: str | None = Header(default=None)):
    """Swap the launch's one-time code for a session id. The code works once and only for this game."""
    game = authorize(request, key, authorization)
    now = datetime.now(UTC)
    with request.app.state.Session() as s, s.begin():
        row = s.scalar(select(PlaySession).where(PlaySession.code_hash == hash_code(body.code)).with_for_update())
        if row is None or row.game_key != game.key:
            raise HTTPException(404, "unknown code")
        if row.exchanged_at is not None:
            raise HTTPException(409, "that code has already been used")
        if _aware(row.expires_at) < now:
            raise HTTPException(410, "that code has expired; send the player back through Arcadia to start again")
        player = s.get(User, row.user_id)
        if player is None or player.banned_at is not None:
            raise HTTPException(403, "this player can't play right now")
        row.exchanged_at, row.day = now, today(request)
        row.expires_at = now + timedelta(hours=SESSION_HOURS)
        return {
            "sessionId": row.id, "game": game.key, "day": row.day.isoformat(), "expiresAt": row.expires_at.isoformat(),
            "player": {"id": player.id, "name": player.name or "Player", "isGuest": player.is_guest},
        }


def _session(s, game, session_id: str) -> PlaySession:
    row = s.get(PlaySession, session_id)
    if row is None or row.game_key != game.key or row.exchanged_at is None:
        raise HTTPException(404, "unknown session")
    return row


def _state(row: PlaySession) -> str:
    if row.submitted_at is not None:
        return "submitted"
    return "expired" if _aware(row.expires_at) < datetime.now(UTC) else "open"


@router.get("/games/{key}/sessions/{session_id}", dependencies=[Depends(rate_limit("v1", 1200, 60, by="ip"))])
def session_status(key: str, session_id: str, request: Request, authorization: str | None = Header(default=None)):
    game = authorize(request, key, authorization)
    with request.app.state.Session() as s:
        row = _session(s, game, session_id)
        return {"sessionId": row.id, "state": _state(row), "day": row.day.isoformat(), "expiresAt": _aware(row.expires_at).isoformat(), "points": row.points}


class ResultIn(BaseModel):
    raw: float
    details: dict = Field(default_factory=dict)


def _digest(body: ResultIn) -> str:
    return hashlib.sha256(json.dumps({"raw": body.raw, "details": body.details}, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()


@router.post("/games/{key}/sessions/{session_id}/result", dependencies=[Depends(rate_limit("v1", 1200, 60, by="ip"))])
def submit_result(key: str, session_id: str, body: ResultIn, request: Request, authorization: str | None = Header(default=None)):
    """One result per session. Sending the same result again returns the same answer; a different one is a 409."""
    game = authorize(request, key, authorization)
    digest = _digest(body)
    with request.app.state.Session() as s, s.begin():
        row = _session(s, game, session_id)
        if row.submitted_at is not None:
            if row.payload_hash == digest:
                return {"accepted": True, "points": row.points, "duplicate": True, "sessionId": row.id}
            raise HTTPException(409, "this session already has a different result")
        if _aware(row.expires_at) < datetime.now(UTC):
            raise HTTPException(410, "this session has expired")
        user_id, day = row.user_id, row.day
    # Partner games are daily (the registry insists), so a player has one score per game per day, however many sessions.
    out = record_partner_score(request, user_id, game, day, day.isoformat(), body.raw, body.details)
    if out is None:
        raise HTTPException(403, "this player can't play right now")
    points, duplicate = out
    with request.app.state.Session() as s, s.begin():
        row = s.get(PlaySession, session_id)
        if row.submitted_at is None:  # a racing duplicate of this very call may have got here first; theirs stands
            row.submitted_at, row.payload_hash, row.points = datetime.now(UTC), digest, points
    return {"accepted": True, "points": points, "duplicate": duplicate, "sessionId": session_id}


