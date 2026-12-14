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
import secrets
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .db import Launch, PlaySession, Score, User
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


def with_token(url: str, token: str, code: str | None = None) -> str:
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in ("arcadia", "arcadia_code")] + [("arcadia", token)] + ([("arcadia_code", code)] if code else [])
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ""))


CODE_MINUTES = 30  # how long a launch's one-time code can be exchanged
SESSION_HOURS = 12  # how long a session can take a result once exchanged


def hash_code(code: str) -> str:
    return hashlib.sha256(("arcadia-code:" + code).encode()).hexdigest()


def new_play_session(s, user_id: int, game_key: str) -> str:
    """Create the session row for a launch and return its one-time code (only the hash is kept)."""
    now = dt.datetime.now(dt.UTC)
    for old in s.scalars(select(PlaySession).where(PlaySession.user_id == user_id, PlaySession.created_at < now - dt.timedelta(days=7))):
        s.delete(old)  # a week-old launch is of no use to anyone
    code = secrets.token_urlsafe(24)
    s.add(PlaySession(id=secrets.token_urlsafe(18), code_hash=hash_code(code), user_id=user_id, game_key=game_key, created_at=now, expires_at=now + dt.timedelta(minutes=CODE_MINUTES)))
    return code


@router.post("/games/{key}/launch", dependencies=[Depends(rate_limit("launch", 120))])
def launch(key: str, request: Request, user: User = Depends(require_user)):
    """Where to send this player to play a partner game, with their sign-in for it attached."""
    game = get_game(request, key, kind="external")
    token = make_token(request.app.state.settings.secret, user.id, game.key)
    with request.app.state.Session() as s, s.begin():
        s.add(Launch(user_id=user.id, game_key=game.key))  # so the game shows under "recently played" even before a score arrives
        code = new_play_session(s, user.id, game.key)
    return {"url": with_token(game.url, token, code)}


class PartnerScoreIn(BaseModel):
    token: str = Field(max_length=600)
    raw: float
    playKey: str = Field(max_length=10)  # the day this result is for, YYYY-MM-DD
    details: dict = Field(default_factory=dict)


def check_partner_key(request: Request, game, authorization: str | None) -> None:
    """401 unless the Authorization header carries this game's key (or its _NEXT key while one is being rotated in)."""
    settings = request.app.state.settings
    keys = [k for k in (settings.partner_keys.get(game.key), settings.partner_keys_next.get(game.key)) if k]
    supplied = (authorization or "").removeprefix("Bearer ").strip().encode()
    ok = False
    for key in keys:  # compare against every key so the time taken doesn't say which one matched
        ok |= hmac.compare_digest(supplied, key.encode())
    if not keys or not ok:
        raise HTTPException(401, "bad partner key")


def record_partner_score(request: Request, user_id: int, game, day: dt.date, play_key: str, raw: float, details: dict) -> tuple[int, bool] | None:
    """Store a verified score from a partner server. Returns (points, duplicate), or None if the player can't score.

    A second result for the same play_key returns the first and changes nothing; two racing reports can't both win.
    """
    lo, hi = raw_range(game.score)
    if not (lo <= raw <= hi):
        raise HTTPException(400, "score outside the game's declared range")
    points = to_points(game.score, raw)
    with request.app.state.Session() as s:
        player = s.get(User, user_id)
        if player is None or player.banned_at is not None:
            return None
        existing = s.scalar(select(Score).where(Score.user_id == user_id, Score.game_key == game.key, Score.play_key == play_key))
        if existing is None:
            try:
                s.add(Score(user_id=user_id, game_key=game.key, play_key=play_key, played_on=day, raw=float(raw), points=points, verified=True, details=_small(details)))
                s.flush()
                from .progress import sync_progress

                sync_progress(s, user_id, request)
                from .social import after_result

                after_result(s, request, user_id, game.key)
                s.commit()
                return points, False
            except IntegrityError:  # two reports raced; the first one stands
                s.rollback()
                existing = s.scalar(select(Score).where(Score.user_id == user_id, Score.game_key == game.key, Score.play_key == play_key))
        return existing.points, True


@router.post("/partner/{key}/score", dependencies=[Depends(rate_limit("partner-score", 1200, 60, by="ip"))])
def partner_score(key: str, body: PartnerScoreIn, request: Request, authorization: str | None = Header(default=None)):
    """The original reporting call (a signed player token in the body). Kept so partners that use it keep working;
    new integrations should use the session flow in integration.py."""
    game = get_game(request, key, kind="external")
    settings = request.app.state.settings
    check_partner_key(request, game, authorization)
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
    out = record_partner_score(request, user_id, game, day, day.isoformat(), body.raw, body.details)
    if out is None:
        raise HTTPException(400, "that sign-in token is invalid or has expired")
    return {"accepted": True, "points": out[0], "duplicate": out[1]}


def _small(details: dict) -> dict:
    """Keep partner-supplied details to a sane size; they are for display only."""
    return details if len(json.dumps(details, default=str)) <= 4000 else {}
