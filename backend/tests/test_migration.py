"""The Westerndle migration, run against a database built with Westerndle's own table layout."""

import json
import sqlite3
from datetime import date

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app.db import Base, ImportedStats, Score, User, init_db
from tools.migrate_westerndle import main, migrate, open_source

DDL = """
CREATE TABLE users (id INTEGER PRIMARY KEY, google_sub TEXT UNIQUE, email TEXT, name TEXT, picture TEXT, created_at TEXT, last_login_at TEXT);
CREATE TABLE scores (id INTEGER PRIMARY KEY, user_id INTEGER, game_key TEXT, puzzle_date TEXT, points INTEGER, details TEXT, created_at TEXT);
CREATE TABLE imported_stats (id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE, payload TEXT, imported_at TEXT);
"""


@pytest.fixture()
def westerndle(tmp_path):
    path = tmp_path / "westerndle.db"
    db = sqlite3.connect(path)
    db.executescript(DDL)
    db.executemany("INSERT INTO users VALUES (?,?,?,?,?,?,?)", [
        (7, "g-ann", "ann@x.com", "Ann", None, "2026-09-02 10:00:00", "2026-10-01 10:00:00"),
        (9, "g-ben", "ben@x.com", "Ben", "http://p", "2026-09-05 10:00:00", "2026-10-01 10:00:00"),
    ])
    db.executemany("INSERT INTO scores (user_id, game_key, puzzle_date, points, details, created_at) VALUES (?,?,?,?,?,?)", [
        (7, "westerndle:daily", "2026-09-02", 7, json.dumps({"puzzle": 2, "guesses": 1, "won": True}), "2026-09-02 12:00:00"),
        (7, "westerndle:daily", "2026-09-03", 0, json.dumps({"won": False}), "2026-09-03 12:00:00"),
        (7, "westerndle:photo", "2026-09-03", 5, "{}", "2026-09-03 12:00:00"),
        (9, "westerndle:daily", "2026-09-02", 3, "{}", "2026-09-02 12:00:00"),
        (9, "someother:game", "2026-09-02", 3, "{}", "2026-09-02 12:00:00"),
    ])
    db.execute("INSERT INTO imported_stats (user_id, payload, imported_at) VALUES (9, ?, '2026-09-06')", (json.dumps({"daily": {"played": 12}}),))
    db.commit()
    db.close()
    return f"sqlite:///{path}"


@pytest.fixture()
def target(tmp_path):
    import os
    eng = create_engine(os.environ["TEST_DATABASE_URL"].replace("postgresql://", "postgresql+psycopg://") if os.environ.get("TEST_DATABASE_URL") else f"sqlite:///{tmp_path}/hub.db")
    init_db(eng)
    yield eng
    if eng.dialect.name == "postgresql":
        Base.metadata.drop_all(eng)


def run(westerndle, target, **kw):
    with Session(target) as s:
        rep = migrate(open_source(westerndle), s, **kw)
        s.commit()
        return rep


def test_users_scores_and_stats_are_copied_and_normalised(westerndle, target):
    rep = run(westerndle, target)
    assert (rep.users_added, rep.scores_added, rep.stats_added, rep.mismatches) == (2, 4, 1, [])
    assert rep.scores_skipped == {"unknown game 'someother:game'": 1}
    with Session(target) as s:
        ann = s.scalar(select(User).where(User.google_sub == "g-ann"))
        rows = {(r.game_key, r.played_on): r for r in s.scalars(select(Score).where(Score.user_id == ann.id))}
        assert rows[("westerndle", date(2026, 9, 2))].points == 100 and rows[("westerndle", date(2026, 9, 2))].raw == 7
        assert rows[("westerndle", date(2026, 9, 3))].points == 0
        assert rows[("westerndle-photo", date(2026, 9, 3))].points == 100
        assert all(not r.verified and r.details["legacy"] == "westerndle" for r in rows.values())  # unverified by default
        assert rows[("westerndle", date(2026, 9, 2))].details["guesses"] == 1
        ben = s.scalar(select(User).where(User.google_sub == "g-ben"))
        assert s.scalar(select(Score.points).where(Score.user_id == ben.id)) == round(3 / 7 * 100)
        assert s.scalar(select(ImportedStats.payload).where(ImportedStats.user_id == ben.id)) == {"daily": {"played": 12}}
        assert ann.friend_code and ann.email == "ann@x.com"


def test_running_twice_adds_nothing(westerndle, target):
    run(westerndle, target)
    rep = run(westerndle, target)
    assert (rep.users_added, rep.scores_added, rep.stats_added) == (0, 0, 0)
    assert (rep.users_existing, rep.scores_existing) == (2, 4)
    with Session(target) as s:
        assert s.scalar(select(func.count(User.id))) == 2 and s.scalar(select(func.count(Score.id))) == 4


def test_existing_hub_user_is_matched_on_google_sub_not_overwritten(westerndle, target):
    with Session(target) as s, s.begin():
        s.add(User(google_sub="g-ann", email="renamed@x.com", name="Ann Renamed"))
    run(westerndle, target)
    with Session(target) as s:
        assert s.scalar(select(func.count(User.id))) == 2  # matched, not duplicated
        ann = s.scalar(select(User).where(User.google_sub == "g-ann"))
        assert ann.email == "renamed@x.com"
        assert s.scalar(select(func.count(Score.id)).where(Score.user_id == ann.id)) == 3


def test_a_hub_score_for_the_same_day_is_not_overwritten(westerndle, target):
    with Session(target) as s, s.begin():
        u = User(google_sub="g-ann", email="a@x", name="Ann")
        s.add(u)
        s.flush()
        s.add(Score(user_id=u.id, game_key="westerndle", play_key="2026-09-02", played_on=date(2026, 9, 2), raw=2, points=29, verified=True))
    run(westerndle, target)
    with Session(target) as s:
        assert s.scalar(select(Score.points).where(Score.game_key == "westerndle", Score.play_key == "2026-09-02", Score.raw == 2)) == 29


def test_legacy_scores_are_unverified_by_default_and_stay_out_of_leagues(westerndle, target):
    from app.leagues import totals
    run(westerndle, target)
    with Session(target) as s:
        assert s.scalar(select(func.count(Score.id)).where(Score.verified.is_(True))) == 0
        assert s.scalar(select(func.count(Score.id)).where(Score.verified.is_(False))) == 4
        ids = list(s.scalars(select(User.id)))
        assert all(t["points"] == 0 for t in totals(s, ids, None).values())


def test_mark_verified_is_an_explicit_opt_in(westerndle, target):
    run(westerndle, target, mark_unverified=False)
    with Session(target) as s:
        assert s.scalar(select(func.count(Score.id)).where(Score.verified.is_(True))) == 4


def test_the_source_is_never_written(westerndle, target):
    before = sqlite3.connect(westerndle.split("///")[1]).execute("SELECT count(*) FROM scores").fetchone()
    run(westerndle, target)
    with open_source(westerndle).connect() as c:
        with pytest.raises(Exception, match="readonly|read-only"):
            c.exec_driver_sql("DELETE FROM scores")
    assert sqlite3.connect(westerndle.split("///")[1]).execute("SELECT count(*) FROM scores").fetchone() == before


def test_cli_dry_run_writes_nothing_and_apply_does(westerndle, tmp_path, capsys):
    url = f"sqlite:///{tmp_path}/cli.db"
    assert main(["--source", westerndle, "--target", url]) == 0
    assert "dry run" in capsys.readouterr().out
    with Session(create_engine(url)) as s:
        assert s.scalar(select(func.count(User.id))) == 0
    assert main(["--source", westerndle, "--target", url, "--apply"]) == 0
    with Session(create_engine(url)) as s:
        assert s.scalar(select(func.count(User.id))) == 2
        assert s.scalar(select(func.count(Score.id)).where(Score.verified.is_(True))) == 0
    assert main(["--source", westerndle, "--target", f"sqlite:///{tmp_path}/cli2.db", "--apply", "--mark-verified"]) == 0
    with Session(create_engine(f"sqlite:///{tmp_path}/cli2.db")) as s:
        assert s.scalar(select(func.count(Score.id)).where(Score.verified.is_(True))) == 4


def test_cli_refuses_a_production_looking_target(westerndle):
    from app.config import UnsafeDatabase
    with pytest.raises(UnsafeDatabase):
        main(["--source", westerndle, "--target", "postgresql://u:p@ep-x.neon.tech/westerndle"])


def test_cli_refuses_same_source_and_target(westerndle):
    assert main(["--source", westerndle, "--target", westerndle]) == 2
