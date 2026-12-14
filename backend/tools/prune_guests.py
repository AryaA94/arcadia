"""Delete guest accounts nobody has used for a while.

    python -m tools.prune_guests --days 60            # dry run: says what it would delete
    python -m tools.prune_guests --days 60 --apply

A guest is removed only if it was created more than --days ago, has no live login, and has not scored in that time.
Accounts that signed in are never touched. A guest's plays go with it. The server also does this by itself once a
day (ARCADIA_GUEST_PRUNE_DAYS, default 60); this script is for a manual dry run.
"""

from __future__ import annotations

import argparse

from app.config import Settings
from app.db import make_engine, session_factory
from app.housekeeping import prune_guests

prune = prune_guests  # the same pass the server runs by itself once a day (app/housekeeping.py)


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
