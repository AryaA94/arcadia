"""Copy Westerndle's users, scores and imported stats into the Noise Floor database.

    python -m tools.migrate_westerndle --source <westerndle db url>            # dry run: does everything, then rolls back
    python -m tools.migrate_westerndle --source <westerndle db url> --apply    # keeps it

Safe by design:
  * The source is opened read-only (SQLite mode=ro, PostgreSQL read-only transactions). Westerndle is never written to.
  * The target must pass the same dev/test database guard as the app unless NOISEFLOOR_ENV=prod.
  * People are matched on google_sub, Google's stable account id, never on email or row id.
  * It is idempotent: run it twice and the second run adds nothing.
  * Existing Noise Floor users and scores are never overwritten.
  * Imported scores are UNVERIFIED by default (visible on profiles, excluded from leagues). --mark-verified opts in.
  * It ends by checking, per person, that points copied equal points read. A mismatch exits 1 and rolls back.

Not copied: login sessions (people sign in again), guest games, in-progress games, feedback, per-puzzle play stats.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field
from datetime import date, datetime

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session

from app.config import Settings, assert_safe_database, normalize_url
from app.db import ImportedStats, Score, User, init_db, make_engine

# Westerndle game_key -> (Noise Floor game_key, highest raw score). Points become raw / max * 100.
GAME_MAP = {
    "westerndle:daily": ("westerndle", 7),
    "westerndle:photo": ("westerndle-photo", 5),
}


@dataclass
class Report:
    users_read: int = 0
    users_added: int = 0
    users_existing: int = 0
    scores_read: int = 0
    scores_added: int = 0
    scores_existing: int = 0
    scores_skipped: dict = field(default_factory=dict)  # reason -> count
    stats_added: int = 0
    mismatches: list = field(default_factory=list)

    def lines(self) -> list[str]:
        out = [
            f"users   read {self.users_read}  added {self.users_added}  already there {self.users_existing}",
            f"scores  read {self.scores_read}  added {self.scores_added}  already there {self.scores_existing}",
            f"stats   imported_stats added {self.stats_added}",
        ]
        out += [f"skipped {n} scores: {why}" for why, n in self.scores_skipped.items()]
        out += [f"MISMATCH {m}" for m in self.mismatches]
        return out


def open_source(url: str):
    """A read-only engine on Westerndle's database."""
    url = normalize_url(url)
    if url.startswith("sqlite"):
        path = url.split("///", 1)[1].split("?")[0]
        return create_engine(f"sqlite:///file:{path}?mode=ro&uri=true")
    return create_engine(url, connect_args={"options": "-c default_transaction_read_only=on"})


def _json(v):
    return json.loads(v) if isinstance(v, str) else (v or {})


def _day(v) -> date:
    return v if isinstance(v, date) and not isinstance(v, datetime) else date.fromisoformat(str(v)[:10])


def normalize(points: int, top: int) -> int:
    return round(max(0, min(points, top)) / top * 100)


def migrate(source, session: Session, mark_unverified: bool = True) -> Report:
    """Old Westerndle scores come across unverified by default: they show on profiles but stay out of leagues."""
    rep = Report()
    id_map: dict[int, int] = {}
    with source.connect() as src:
        users = src.execute(text("SELECT id, google_sub, email, name, picture, created_at, last_login_at FROM users ORDER BY id")).mappings().all()
        for u in users:
            rep.users_read += 1
            existing = session.scalar(select(User).where(User.google_sub == u["google_sub"]))
            if existing is None:
                existing = User(google_sub=u["google_sub"], email=u["email"], name=u["name"], picture=u["picture"])
                for col in ("created_at", "last_login_at"):
                    if u[col] is not None:
                        setattr(existing, col, u[col] if isinstance(u[col], datetime) else datetime.fromisoformat(str(u[col])))
                session.add(existing)
                session.flush()
                rep.users_added += 1
            else:
                rep.users_existing += 1
            id_map[u["id"]] = existing.id

        expected: dict[int, int] = {}  # new user id -> points that should now exist for the migrated keys
        for r in src.execute(text("SELECT user_id, game_key, puzzle_date, points, details, created_at FROM scores ORDER BY id")).mappings():
            rep.scores_read += 1
            if r["game_key"] not in GAME_MAP:
                rep.scores_skipped[f"unknown game '{r['game_key']}'"] = rep.scores_skipped.get(f"unknown game '{r['game_key']}'", 0) + 1
                continue
            if r["user_id"] not in id_map:
                rep.scores_skipped["no matching user"] = rep.scores_skipped.get("no matching user", 0) + 1
                continue
            key, top = GAME_MAP[r["game_key"]]
            uid, day = id_map[r["user_id"]], _day(r["puzzle_date"])
            pts = normalize(int(r["points"]), top)
            expected[uid] = expected.get(uid, 0) + pts
            if session.scalar(select(Score.id).where(Score.user_id == uid, Score.game_key == key, Score.play_key == day.isoformat())):
                rep.scores_existing += 1
                continue
            session.add(Score(
                user_id=uid, game_key=key, play_key=day.isoformat(), played_on=day, raw=float(r["points"]), points=pts,
                verified=not mark_unverified, details={"legacy": "westerndle", **_json(r["details"])},
            ))
            rep.scores_added += 1
        session.flush()

        for r in src.execute(text("SELECT user_id, payload FROM imported_stats")).mappings():
            uid = id_map.get(r["user_id"])
            if uid and session.scalar(select(ImportedStats.id).where(ImportedStats.user_id == uid)) is None:
                session.add(ImportedStats(user_id=uid, payload=_json(r["payload"])))
                rep.stats_added += 1
        session.flush()

    # Check: for each migrated person the copied points must equal what Westerndle holds.
    from sqlalchemy import func
    for uid, want in expected.items():
        have = session.scalar(select(func.coalesce(func.sum(Score.points), 0)).where(
            Score.user_id == uid, Score.game_key.in_([k for k, _ in GAME_MAP.values()]), Score.details["legacy"].as_string() == "westerndle"))
        if have != want:
            rep.mismatches.append(f"user {uid}: expected {want} points, found {have}")
    return rep


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True, help="Westerndle's database URL (opened read-only)")
    ap.add_argument("--target", help="Noise Floor database URL (default: NOISEFLOOR_DATABASE_URL)")
    ap.add_argument("--apply", action="store_true", help="keep the changes (default: dry run, rolled back)")
    ap.add_argument("--mark-verified", action="store_true", help="import scores as verified so they count in leagues (default: unverified)")
    args = ap.parse_args(argv)

    settings = Settings(database_url=args.target) if args.target else Settings()
    assert_safe_database(settings.database_url, settings.env, settings.allow_remote_db)
    if normalize_url(args.source) == settings.database_url:
        print("source and target are the same database", file=sys.stderr)
        return 2
    engine = make_engine(settings.database_url)
    init_db(engine)
    with Session(engine) as session:
        rep = migrate(open_source(args.source), session, mark_unverified=not args.mark_verified)
        print("\n".join(rep.lines()))
        if rep.mismatches:
            session.rollback()
            print("verification failed: nothing was written", file=sys.stderr)
            return 1
        if args.apply:
            session.commit()
            print("applied.")
        else:
            session.rollback()
            print("dry run: nothing was written. Re-run with --apply to keep this.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
