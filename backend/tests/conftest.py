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
    return Settings(database_url=url, env="test", games_dir=games_dir or ROOT / "games", static_dir=tmp_path / "no-frontend",
                    google_client_id="test-client", strict_registry=True, **kw)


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
