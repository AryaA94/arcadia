"""Shared request helpers: who is signed in, the cookie, the origin check, today's date."""

from __future__ import annotations

import hashlib
import secrets
from datetime import date, datetime, timezone
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request
from sqlalchemy import select

from .db import LoginSession, User

COOKIE = "arcadia_session"
SESSION_DAYS = 30


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


def today(request: Request) -> date:
    return datetime.now(tz=ZoneInfo(request.app.state.settings.timezone)).date()


def check_origin(request: Request) -> None:
    """Refuse browser requests that come from another site (a second guard on top of SameSite=Lax)."""
    origin = request.headers.get("origin")
    if origin and urlparse(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "cross-site request refused")


def cookie_secure(request: Request) -> bool:
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"


def session_user(request: Request) -> User | None:
    raw = request.cookies.get(COOKIE)
    if not raw:
        return None
    with request.app.state.Session() as s:
        return s.scalar(
            select(User)
            .join(LoginSession, LoginSession.user_id == User.id)
            .where(LoginSession.token_hash == hash_token(raw), LoginSession.expires_at > datetime.now(timezone.utc))
        )


def current_user(request: Request) -> User | None:
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        check_origin(request)
    return session_user(request)


def require_user(request: Request) -> User:
    user = current_user(request)
    if user is None:
        raise HTTPException(401, "sign in first")
    return user


def require_member(request: Request) -> User:
    """Signed in with an account. Guests can play but not join leagues or add friends."""
    user = require_user(request)
    if user.is_guest:
        raise HTTPException(403, "create a free account to use leagues and friends (your guest scores come with you)")
    return user


class RateLimiter:
    """At most `limit` events per key per `window` seconds, in memory. One server process, so this is per process."""

    def __init__(self, limit: int, window: float = 3600.0):
        self.limit, self.window, self.hits = limit, window, {}

    def allow(self, key: str, now: float | None = None) -> bool:
        import time

        now = time.monotonic() if now is None else now
        recent = [t for t in self.hits.get(key, []) if now - t < self.window]
        if len(recent) >= self.limit:
            self.hits[key] = recent
            return False
        recent.append(now)
        self.hits[key] = recent
        if len(self.hits) > 10_000:  # forget keys with nothing recent, so this can't grow without bound
            self.hits = {k: v for k, v in self.hits.items() if v and now - v[-1] < self.window}
        return True
