"""Partner games: games that live on their own website but count on Arcadia's leaderboards.

The flow, for a player who is signed in (or playing as a guest):
  1. The hub's launch endpoint hands back the game's address with a short-lived signed token for that player.
  2. The game's website keeps the token and, when the player finishes, its *server* posts the result here,
     authenticated with the partner key only the two servers know.
  3. The hub checks the key, the token and the score range and records a verified score.

The token never carries a score, and a score never arrives from a browser, so a player can't type in a result.
"""

from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import json
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .db import Launch, Score, User
from .deps import rate_limit, require_user, today
from .games import get_game
from .scoring import raw_range, to_points

router = APIRouter(prefix="/api")

TOKEN_HOURS = 36  # a player may leave the game open overnight; the day is checked separately


def _sign(secret: str, body: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()).decode().rstrip("=")


def make_token(secret: str, user_id: int, game_key: str, now: float | None = None) -> str:
    payload = {"u": user_id, "g": game_key, "e": int((now if now is not None else time.time()) + TOKEN_HOURS * 3600)}
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    return f"{body}.{_sign(secret, 'arcadia-partner:' + body)}"


def read_token(secret: str, token: str, game_key: str, now: float | None = None) -> int | None:
    """The user id a valid token names for this game, or None."""
    try:
        body, sig = token.split(".", 1)
        if not hmac.compare_digest(sig, _sign(secret, "arcadia-partner:" + body)):
            return None
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if payload["g"] != game_key or payload["e"] < (now if now is not None else time.time()):
            return None
        return int(payload["u"])
    except (ValueError, KeyError, TypeError):
        return None


def with_token(url: str, token: str) -> str:
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k != "arcadia"] + [("arcadia", token)]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))


@router.post("/games/{key}/launch", dependencies=[Depends(rate_limit("launch", 120))])
def launch(key: str, request: Request, user: User = Depends(require_user)):
    """Where to send this player to play a partner game, with their sign-in for it attached."""
    game = get_game(request, key, kind="external")
    token = make_token(request.app.state.settings.secret, user.id, game.key)
    with request.app.state.Session() as s, s.begin():
        s.add(Launch(user_id=user.id, game_key=game.key))  # so the game shows under "recently played" even before a score arrives
    return {"url": with_token(game.url, token)}


class PartnerScoreIn(BaseModel):
    token: str = Field(max_length=600)
    raw: float
    playKey: str = Field(max_length=10)  # the day this result is for, YYYY-MM-DD
    details: dict = Field(default_factory=dict)


@router.post("/partner/{key}/score", dependencies=[Depends(rate_limit("partner-score", 1200, 60, by="ip"))])
def partner_score(key: str, body: PartnerScoreIn, request: Request, authorization: str | None = Header(default=None)):
    game = get_game(request, key, kind="external")
    settings = request.app.state.settings
    expected = settings.partner_keys.get(game.key)
    supplied = (authorization or "").removeprefix("Bearer ").strip()
    if not expected or not hmac.compare_digest(supplied.encode(), expected.encode()):
        raise HTTPException(401, "bad partner key")
    user_id = read_token(settings.secret, body.token, game.key)
    if user_id is None:
        raise HTTPException(400, "that sign-in token is invalid or has expired")
    try:
        day = dt.date.fromisoformat(body.playKey)
    except ValueError:
        raise HTTPException(400, "playKey must be a date like 2026-01-31") from None
    now = today(request)
    if not (now - dt.timedelta(days=1) <= day <= now):
        raise HTTPException(400, "that day is not open for scoring")
    lo, hi = raw_range(game.score)
    if not (lo <= body.raw <= hi):
        raise HTTPException(400, "score outside the game's declared range")
    points = to_points(game.score, body.raw)
    with request.app.state.Session() as s:
        player = s.get(User, user_id)
        if player is None or player.banned_at is not None:
            raise HTTPException(400, "that sign-in token is invalid or has expired")
        existing = s.scalar(select(Score).where(Score.user_id == user_id, Score.game_key == game.key, Score.play_key == day.isoformat()))
        if existing is None:
            try:
                s.add(Score(user_id=user_id, game_key=game.key, play_key=day.isoformat(), played_on=day, raw=float(body.raw),
                            points=points, verified=True, details=_small(body.details)))
                s.flush()
                from .progress import sync_progress

                sync_progress(s, user_id, request)
                from .social import after_result

                after_result(s, request, user_id, game.key)
                s.commit()
                return {"accepted": True, "points": points, "duplicate": False}
            except IntegrityError:  # two reports raced; the first one stands
                s.rollback()
                existing = s.scalar(select(Score).where(Score.user_id == user_id, Score.game_key == game.key, Score.play_key == day.isoformat()))
        return {"accepted": True, "points": existing.points, "duplicate": True}


def _small(details: dict) -> dict:
    """Keep partner-supplied details to a sane size; they are for display only."""
    return details if len(json.dumps(details, default=str)) <= 4000 else {}
