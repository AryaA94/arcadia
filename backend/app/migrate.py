"""Bring the database up to the latest schema: python -m app.migrate

Safe to run on every start: it only applies migrations that haven't been applied, and never drops data.
"""

from __future__ import annotations

import sys
from pathlib import Path

from alembic import command
from alembic.config import Config

BACKEND = Path(__file__).resolve().parents[1]


def alembic_config(url: str | None = None) -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    if url:
        cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    return cfg


def upgrade(url: str | None = None) -> None:
    command.upgrade(alembic_config(url), "head")


if __name__ == "__main__":
    from .config import Settings

    Settings()  # the same safety checks as the app: a production start with a missing secret or database stops here
    upgrade()
    print("database is up to date", file=sys.stderr)
