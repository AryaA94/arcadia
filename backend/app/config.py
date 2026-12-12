"""Settings, and the guard that keeps development away from any real database."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db", "postgres"}
DEFAULT_DEV_URL = "postgresql://noisefloor:noisefloor@localhost:5433/noisefloor_dev"


class UnsafeDatabase(RuntimeError):
    pass


def normalize_url(url: str) -> str:
    """Accept the plain postgres:// URLs most hosts hand out."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def assert_safe_database(url: str, env: str, allow_remote: bool = False) -> None:
    """Outside production, only a local database named *_dev or *_test is accepted.

    This is what keeps a pasted production connection string (Westerndle's Neon database,
    say) from being written to while developing. SQLite files are always fine.
    """
    if env == "prod" or url.startswith("sqlite"):
        return
    parsed = urlparse(url.replace("postgresql+psycopg://", "postgresql://", 1))
    name = (parsed.path or "").lstrip("/")
    if not allow_remote and parsed.hostname not in LOCAL_HOSTS:
        raise UnsafeDatabase(
            f"Refusing to use database host '{parsed.hostname}' in env '{env}'. "
            "Development uses a local database; set NOISEFLOOR_ALLOW_REMOTE_DB=1 to override."
        )
    if not (name.endswith("_dev") or name.endswith("_test")):
        raise UnsafeDatabase(f"Refusing database '{name}' in env '{env}': dev and test databases must end in _dev or _test.")


@dataclass
class Settings:
    database_url: str = field(default_factory=lambda: os.environ.get("NOISEFLOOR_DATABASE_URL", DEFAULT_DEV_URL))
    env: str = field(default_factory=lambda: os.environ.get("NOISEFLOOR_ENV", "dev"))
    secret: str = field(default_factory=lambda: os.environ.get("NOISEFLOOR_SECRET", "dev-secret-change-me"))
    google_client_id: str | None = field(default_factory=lambda: os.environ.get("GOOGLE_CLIENT_ID") or None)
    timezone: str = field(default_factory=lambda: os.environ.get("NOISEFLOOR_TZ", "America/Toronto"))
    games_dir: Path = field(default_factory=lambda: Path(os.environ.get("NOISEFLOOR_GAMES_DIR", ROOT / "games")))
    sdk_dir: Path = field(default_factory=lambda: ROOT / "sdk")
    static_dir: Path = field(default_factory=lambda: Path(os.environ.get("NOISEFLOOR_STATIC", ROOT / "frontend" / "dist")))
    dev_login: bool | None = None  # None = on in dev, off elsewhere
    allow_remote_db: bool = field(default_factory=lambda: os.environ.get("NOISEFLOOR_ALLOW_REMOTE_DB") == "1")
    strict_registry: bool = False  # raise on a broken game folder instead of skipping it

    def __post_init__(self):
        if self.dev_login is None:
            self.dev_login = self.env != "prod"
        self.database_url = normalize_url(self.database_url)
        assert_safe_database(self.database_url, self.env, self.allow_remote_db)
        if self.env == "prod" and self.dev_login:
            raise UnsafeDatabase("dev login must be off in production")
