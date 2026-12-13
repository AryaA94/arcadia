"""Delete guest accounts nobody has used for a while.

    python -m tools.prune_guests --days 60            # dry run: says what it would delete
    python -m tools.prune_guests --days 60 --apply

A guest is removed only if it was created more than --days ago, has no live login, and has not scored in that time.
Accounts that signed in are never touched. A guest's plays go with it.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select

from app.config import Settings
from app.db import ArcadeRun, GameSession, LoginSession, Score, User, make_engine, session_factory


def prune(session, days: int, now: datetime | None = None, apply: bool = False) -> int:
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days)
    live = select(LoginSession.user_id).where(LoginSession.expires_at > now)
    recent = select(Score.user_id).where(Score.created_at > cutoff)
    ids = list(session.scalars(select(User.id).where(User.is_guest.is_(True), User.created_at < cutoff, User.id.not_in(live), User.id.not_in(recent))))
    if apply and ids:
        for model in (Score, GameSession, ArcadeRun, LoginSession):
            session.execute(delete(model).where(model.user_id.in_(ids)))
        session.execute(delete(User).where(User.id.in_(ids)))
    return len(ids)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=60)
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args(argv)
    engine = make_engine(Settings().database_url)
    with session_factory(engine)() as s, s.begin():
        n = prune(s, a.days, apply=a.apply)
    print(f"{'deleted' if a.apply else 'would delete'} {n} guest account(s) idle for {a.days}+ days")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
