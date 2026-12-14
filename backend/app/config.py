"""Settings, and the guard that keeps development away from any real database."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db", "postgres"}
DEFAULT_DEV_URL = "postgresql://arcadia:arcadia@localhost:5433/arcadia_dev"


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
            "Development uses a local database; set ARCADIA_ALLOW_REMOTE_DB=1 to override."
        )
    if not (name.endswith("_dev") or name.endswith("_test")):
        raise UnsafeDatabase(f"Refusing database '{name}' in env '{env}': dev and test databases must end in _dev or _test.")


def _partner_keys(suffix: str) -> dict[str, str]:
    """ARCADIA_PARTNER_KEY_<GAME> (suffix "") or ARCADIA_PARTNER_KEY_<GAME>_NEXT (suffix "_NEXT"), keyed by game key."""
    out = {}
    for name, value in os.environ.items():
        if not name.startswith("ARCADIA_PARTNER_KEY_") or not value:
            continue
        game = name[len("ARCADIA_PARTNER_KEY_"):]
        if suffix:
            if not game.endswith(suffix):
                continue
            game = game[: -len(suffix)]
        elif game.endswith("_NEXT"):
            continue
        out[game.lower().replace("_", "-")] = value
    return out


@dataclass
class Settings:
    database_url: str = field(default_factory=lambda: os.environ.get("ARCADIA_DATABASE_URL", DEFAULT_DEV_URL))
    env: str = field(default_factory=lambda: os.environ.get("ARCADIA_ENV", "dev"))
    secret: str = field(default_factory=lambda: os.environ.get("ARCADIA_SECRET", "dev-secret-change-me"))
    google_client_id: str | None = field(default_factory=lambda: os.environ.get("GOOGLE_CLIENT_ID") or None)
    timezone: str = field(default_factory=lambda: os.environ.get("ARCADIA_TZ", "America/Toronto"))
    games_dir: Path = field(default_factory=lambda: Path(os.environ.get("ARCADIA_GAMES_DIR", ROOT / "games")))
    sdk_dir: Path = field(default_factory=lambda: ROOT / "sdk")
    static_dir: Path = field(default_factory=lambda: Path(os.environ.get("ARCADIA_STATIC", ROOT / "frontend" / "dist")))
    dev_login: bool | None = None  # None = on in dev, off elsewhere
    allow_remote_db: bool = field(default_factory=lambda: os.environ.get("ARCADIA_ALLOW_REMOTE_DB") == "1")
    guest_limit_per_hour: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_GUESTS_PER_HOUR", "30")))
    # Partner games (type "external") report scores with a shared key each: ARCADIA_PARTNER_KEY_<GAME KEY, upper case>.
    partner_keys: dict[str, str] = field(default_factory=lambda: _partner_keys(""))
    # While rotating a key, set ARCADIA_PARTNER_KEY_<GAME>_NEXT too: either key is accepted until the old one is removed.
    partner_keys_next: dict[str, str] = field(default_factory=lambda: _partner_keys("_NEXT"))
    # Integration API: requests per minute one partner game may make in total (on top of the per-address limit).
    partner_requests_per_minute: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_PARTNER_RPM", "600")))
    # How many proxies sit between the internet and this server. The client's address is read that many entries from
    # the right of X-Forwarded-For (see security.client_ip). Check it at /api/client-ip after deploying.
    proxy_hops: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_PROXY_HOPS", "1")))
    rate_limits: bool = field(default_factory=lambda: os.environ.get("ARCADIA_RATE_LIMITS", "on") != "off")
    max_body_bytes: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_MAX_BODY_BYTES", str(64 * 1024))))
    # Google emails of the platform administrators (comma separated). The only way anyone becomes an admin.
    admin_emails: frozenset[str] = field(default_factory=lambda: frozenset(
        e.strip().lower() for e in os.environ.get("ARCADIA_ADMIN_EMAILS", "").split(",") if e.strip()
    ))
    # Sensitive admin actions (bans, invalidating scores) need a sign-in this recent.
    admin_reauth_minutes: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_ADMIN_REAUTH_MINUTES", "30")))
    # How long the store keeps its popularity numbers before counting again. Tests set 0.
    catalog_cache_seconds: float = field(default_factory=lambda: float(os.environ.get("ARCADIA_CATALOG_CACHE_SECONDS", "60")))
    # Guest accounts idle this long are removed by the daily housekeeping pass (ARCADIA_HOUSEKEEPING=off turns it off).
    guest_prune_days: int = field(default_factory=lambda: int(os.environ.get("ARCADIA_GUEST_PRUNE_DAYS", "60")))
    housekeeping: bool | None = None  # None = on outside tests
    strict_registry: bool = False  # raise on a broken game folder instead of skipping it

    def __post_init__(self):
        if self.housekeeping is None:
            self.housekeeping = self.env != "test" and os.environ.get("ARCADIA_HOUSEKEEPING", "on") != "off"
        if self.dev_login is None:
            self.dev_login = self.env != "prod"
        self.database_url = normalize_url(self.database_url)
        assert_safe_database(self.database_url, self.env, self.allow_remote_db)
        for game, key in [*self.partner_keys.items(), *self.partner_keys_next.items()]:
            if len(key) < 24:
                raise UnsafeDatabase(f"the partner key for '{game}' is too short; use at least 24 random characters")
        if self.env == "prod":
            if self.dev_login:
                raise UnsafeDatabase("dev login must be off in production")
            # A forgotten variable must stop the server, not quietly fall back to a development default.
            if "ARCADIA_DATABASE_URL" not in os.environ and self.database_url == normalize_url(DEFAULT_DEV_URL):
                raise UnsafeDatabase("ARCADIA_DATABASE_URL must be set in production")
            prod_db = (urlparse(self.database_url.replace("postgresql+psycopg://", "postgresql://", 1)).path or "").lstrip("/")
            if "westerndle" in prod_db.lower():
                raise UnsafeDatabase("Arcadia must have its own database; this one looks like Westerndle's. Migrate with tools/migrate_westerndle instead.")
            if self.secret == "dev-secret-change-me" or len(self.secret) < 24:  # noqa: S105 (compares against the known development default)
                raise UnsafeDatabase("ARCADIA_SECRET must be set to a long random value in production")
