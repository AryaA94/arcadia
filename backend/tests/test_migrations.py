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
