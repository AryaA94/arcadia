"""Shared request helpers: who is signed in, the cookie, the origin check, today's date."""

from __future__ import annotations

import hashlib
import secrets
import threading
import time
from datetime import UTC, date, datetime
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request
from sqlalchemy import select

from .db import LoginSession, User
from .security import client_ip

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
            .where(LoginSession.token_hash == hash_token(raw), LoginSession.expires_at > datetime.now(UTC))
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
        self._lock = threading.Lock()

    def allow(self, key: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        with self._lock:
            return self._allow(key, now)

    def retry_after(self, key: str, now: float | None = None) -> int:
        now = time.monotonic() if now is None else now
        recent = [t for t in self.hits.get(key, []) if now - t < self.window]
        return max(1, int(self.window - (now - recent[0]))) if recent else 1

    def _allow(self, key: str, now: float) -> bool:
        recent = [t for t in self.hits.get(key, []) if now - t < self.window]
        if len(recent) >= self.limit:
            self.hits[key] = recent
            return False
        recent.append(now)
        self.hits[key] = recent
        if len(self.hits) > 10_000:  # forget keys with nothing recent, so this can't grow without bound
            self.hits = {k: v for k, v in self.hits.items() if v and now - v[-1] < self.window}
        return True


def rate_limit(name: str, limit: int, window: float = 3600.0, by: str = "session"):
    """A route dependency that answers 429 once a caller has used `limit` requests in `window` seconds.

    by="session" counts per login cookie (so per player), and also per address at three times the limit so one
    address can't be used to spread a guessing run over many sessions. by="ip" counts per address only, for routes
    that have no player yet (sign-in, guest creation).
    """

    def dependency(request: Request) -> None:
        state = request.app.state
        if not state.settings.rate_limits:
            return
        ip = client_ip(request, state.settings.proxy_hops)
        checks = [(f"{name}:ip", ip, limit if by == "ip" else limit * 3)]
        raw = request.cookies.get(COOKIE)
        if by == "session" and raw:
            checks.append((f"{name}:s", hash_token(raw), limit))
        for bucket, key, cap in checks:
            lim = state.limiters.get(bucket)
            if lim is None:
                lim = state.limiters.setdefault(bucket, RateLimiter(cap, window))
            if not lim.allow(key):
                raise HTTPException(429, "too many requests; slow down and try again shortly", headers={"Retry-After": str(lim.retry_after(key))})

    return dependency
