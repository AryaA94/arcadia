import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

ROOT = Path(__file__).resolve().parents[2]


def fake_google(token: str) -> dict:
    """Stands in for Google: 'sub:email' tokens are valid, anything else is rejected."""
    if ":" not in token:
        raise ValueError("bad token")
    sub, email = token.split(":", 1)
    return {"sub": sub, "email": email, "email_verified": True, "name": email.split("@")[0], "iss": "accounts.google.com"}


def make_settings(tmp_path, games_dir=None, **kw) -> Settings:
    # TEST_DATABASE_URL runs the same suite against PostgreSQL (the database must end in _test).
    url = os.environ.get("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/test.db")
    kw.setdefault("catalog_cache_seconds", 0)  # tests want to see their own plays at once
    kw.setdefault("admin_emails", frozenset({"boss@dev.local"}))  # signing in as "Boss" with the dev login makes an administrator
    return Settings(database_url=url, env="test", games_dir=games_dir or ROOT / "games", static_dir=tmp_path / "no-frontend",
                    google_client_id="test-client", strict_registry=True, **kw)


@pytest.fixture(autouse=True)
def close_engines(monkeypatch):
    """Every app a test builds gets its own database engine; close them all afterwards so a long run (against
    PostgreSQL especially) never holds hundreds of connections open."""
    import app.main as main

    made = []
    original = main.make_engine

    def tracking(url):
        engine = original(url)
        made.append(engine)
        return engine

    monkeypatch.setattr(main, "make_engine", tracking)
    yield
    from app.db import Base

    for engine in made:
        if engine.dialect.name == "postgresql" and engine.url.host in ("localhost", "127.0.0.1"):
            Base.metadata.drop_all(engine)  # tests that build their own app would otherwise leave their rows behind
        engine.dispose()


@pytest.fixture()
def app(tmp_path):
    app = create_app(make_settings(tmp_path), google_verifier=fake_google)
    yield app
    if str(app.state.settings.database_url).startswith("postgresql"):
        from app.db import Base
        Base.metadata.drop_all(app.state.engine)


@pytest.fixture()
def client(app):
    with TestClient(app) as c:
        yield c


def login(app, name: str) -> TestClient:
    """A separate client signed in as `name` (dev login)."""
    c = TestClient(app)
    c.__enter__()
    assert c.post("/api/auth/dev", json={"name": name}).status_code == 200
    return c


@pytest.fixture()
def alice(app, client):
    c = login(app, "Alice")
    yield c
    c.__exit__(None, None, None)


@pytest.fixture()
def bob(app, client):
    c = login(app, "Bob")
    yield c
    c.__exit__(None, None, None)
