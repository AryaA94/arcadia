"""The migrations are what production runs, so they must build exactly the schema the code expects."""

import os

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, inspect

from app.db import Base
from app.migrate import alembic_config


def _wipe(url):
    from sqlalchemy import text
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("DROP SCHEMA public CASCADE"))
        c.execute(text("CREATE SCHEMA public"))
    eng.dispose()


@pytest.fixture()
def url(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        yield f"sqlite:///{tmp_path}/m.db"
        return
    assert url.rsplit("/", 1)[-1].split("?")[0].endswith("_test"), "this test wipes its database; point it at a *_test database"
    _wipe(url)  # start from nothing, and leave nothing behind for the other tests
    yield url
    _wipe(url)


def test_migrations_build_the_same_schema_as_the_models(url):
    command.upgrade(alembic_config(url), "head")
    eng = create_engine(url)
    with eng.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn, opts={"compare_type": True}), Base.metadata)
    assert diff == [], f"models and migrations disagree; run alembic revision --autogenerate: {diff}"
    assert "alembic_version" in inspect(eng).get_table_names()
    eng.dispose()


def test_upgrade_is_repeatable_and_downgrade_to_nothing_works(url):
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    command.upgrade(cfg, "head")  # a second start does nothing
    command.downgrade(cfg, "base")
    eng = create_engine(url)
    assert set(inspect(eng).get_table_names()) <= {"alembic_version"}
    eng.dispose()


def test_upgrading_keeps_existing_players_and_scores(url):
    """The roles/safety migration only adds: players and scores that exist beforehand come through unchanged."""
    from sqlalchemy import text

    cfg = alembic_config(url)
    command.upgrade(cfg, "0001")
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("INSERT INTO users (id, google_sub, email, name, is_guest, friend_code, created_at, last_login_at) "
                       "VALUES (1, 'sub-1', 'a@example.com', 'Ann', false, 'ABC234', '2026-01-01', '2026-01-01')"))
        c.execute(text("INSERT INTO scores (id, user_id, game_key, play_key, played_on, raw, points, verified, details, created_at) "
                       "VALUES (1, 1, 'westerndle', '2026-01-01', '2026-01-01', 6, 86, true, '{}', '2026-01-01')"))
    command.upgrade(cfg, "head")
    with eng.connect() as c:
        user = c.execute(text("SELECT name, role, banned_at FROM users WHERE id = 1")).one()
        score = c.execute(text("SELECT points, invalidated_at FROM scores WHERE id = 1")).one()
    assert tuple(user) == ("Ann", "player", None)
    assert tuple(score) == (86, None)
    eng.dispose()


def test_the_store_migration_only_adds(url):
    """0003 adds favourites, launches and game overrides plus one index; what was there before is untouched."""
    from sqlalchemy import text

    cfg = alembic_config(url)
    command.upgrade(cfg, "0002")
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("INSERT INTO users (id, google_sub, email, name, is_guest, friend_code, role, created_at, last_login_at) "
                       "VALUES (1, 'sub-1', 'a@example.com', 'Ann', false, 'ABC234', 'player', '2026-01-01', '2026-01-01')"))
        c.execute(text("INSERT INTO scores (id, user_id, game_key, play_key, played_on, raw, points, verified, details, created_at) "
                       "VALUES (1, 1, 'westerndle', '2026-01-01', '2026-01-01', 6, 86, true, '{}', '2026-01-01')"))
    command.upgrade(cfg, "head")
    with eng.connect() as c:
        assert tuple(c.execute(text("SELECT name FROM users WHERE id = 1")).one()) == ("Ann",)
        assert tuple(c.execute(text("SELECT points FROM scores WHERE id = 1")).one()) == (86,)
        for table in ("favorites", "launches", "game_overrides"):
            assert c.execute(text(f"SELECT count(*) FROM {table}")).scalar() == 0  # noqa: S608 (fixed names)
    eng.dispose()


def test_the_social_migration_only_adds_and_defaults_sharing_on(url):
    """0005 adds notifications and challenges and one users column; existing players share activity by default."""
    from sqlalchemy import text

    cfg = alembic_config(url)
    command.upgrade(cfg, "0004")
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("INSERT INTO users (id, google_sub, email, name, is_guest, friend_code, role, created_at, last_login_at) "
                       "VALUES (1, 'sub-1', 'a@example.com', 'Ann', false, 'ABC234', 'player', '2026-01-01', '2026-01-01')"))
        c.execute(text("INSERT INTO scores (id, user_id, game_key, play_key, played_on, raw, points, verified, details, created_at) "
                       "VALUES (1, 1, 'westerndle', '2026-01-01', '2026-01-01', 6, 86, true, '{}', '2026-01-01')"))
    command.upgrade(cfg, "head")
    with eng.connect() as c:
        assert tuple(c.execute(text("SELECT name FROM users WHERE id = 1")).one()) == ("Ann",)
        assert c.execute(text("SELECT share_activity FROM users WHERE id = 1")).scalar() in (True, 1)
        assert tuple(c.execute(text("SELECT points FROM scores WHERE id = 1")).one()) == (86,)
        for table in ("notifications", "challenges"):
            assert c.execute(text(f"SELECT count(*) FROM {table}")).scalar() == 0  # noqa: S608 (fixed names)
    eng.dispose()


def test_the_integration_migration_only_adds(url):
    """0006 adds the play_sessions table; scores and players are untouched."""
    from sqlalchemy import text

    cfg = alembic_config(url)
    command.upgrade(cfg, "0005")
    eng = create_engine(url)
    with eng.begin() as c:
        c.execute(text("INSERT INTO users (id, google_sub, email, name, is_guest, friend_code, role, created_at, last_login_at) "
                       "VALUES (1, 'sub-1', 'a@example.com', 'Ann', false, 'ABC234', 'player', '2026-01-01', '2026-01-01')"))
        c.execute(text("INSERT INTO scores (id, user_id, game_key, play_key, played_on, raw, points, verified, details, created_at) "
                       "VALUES (1, 1, 'westerndle', '2026-01-01', '2026-01-01', 6, 86, true, '{}', '2026-01-01')"))
    command.upgrade(cfg, "head")
    with eng.connect() as c:
        assert tuple(c.execute(text("SELECT points FROM scores WHERE id = 1")).one()) == (86,)
        assert c.execute(text("SELECT count(*) FROM play_sessions")).scalar() == 0
    eng.dispose()
