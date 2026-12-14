"""Routine tidying that runs by itself once a day: idle guest accounts and spent launch sessions.

A guest is removed only if it was created more than `days` ago, has no live login and has not scored in that time.
Accounts that signed in are never touched. Everything that points at a guest goes with it (see account.delete_account).
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

from .account import delete_account
from .audit import audit
from .db import LoginSession, PlaySession, Score, User

log = logging.getLogger("arcadia.housekeeping")

EVERY_SECONDS = 24 * 3600
FIRST_RUN_SECONDS = 120  # let the server settle (and the free host finish waking) before the first sweep
BATCH = 500  # guests removed per pass, so one sweep never holds the database for long


def prune_guests(session, days: int, now: datetime | None = None, apply: bool = False) -> int:
    now = now or datetime.now(UTC)
    cutoff = now - timedelta(days=days)
    live = select(LoginSession.user_id).where(LoginSession.expires_at > now)
    recent = select(Score.user_id).where(Score.created_at > cutoff)
    ids = list(session.scalars(select(User.id).where(User.is_guest.is_(True), User.created_at < cutoff, User.id.not_in(live), User.id.not_in(recent)).limit(BATCH)))
    if apply:
        for uid in ids:
            delete_account(session, session.get(User, uid), record=False)
        if ids:
            audit(session, None, "guests.prune", count=len(ids), days=days)
    return len(ids)


def sweep(session, guest_days: int, now: datetime | None = None) -> dict:
    """One pass of everything: returns what was removed."""
    now = now or datetime.now(UTC)
    guests = prune_guests(session, guest_days, now, apply=True)
    old = session.execute(delete(PlaySession).where(PlaySession.created_at < now - timedelta(days=7))).rowcount
    expired = session.execute(delete(LoginSession).where(LoginSession.expires_at < now)).rowcount
    return {"guests": guests, "playSessions": old, "loginSessions": expired}


async def run_forever(app, first_in: float = FIRST_RUN_SECONDS, every: float = EVERY_SECONDS) -> None:
    """Sweep now and then until the server stops. A failed pass is logged and tried again tomorrow."""
    await asyncio.sleep(first_in)
    while True:
        try:
            def once():
                with app.state.Session() as s, s.begin():
                    return sweep(s, app.state.settings.guest_prune_days)

            done = await asyncio.to_thread(once)
            if any(done.values()):
                log.info("housekeeping removed %s", done)
        except Exception:
            log.exception("housekeeping failed; will try again later")
        await asyncio.sleep(every)
