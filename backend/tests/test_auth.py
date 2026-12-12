import pytest
from fastapi.testclient import TestClient

from app.config import Settings, UnsafeDatabase
from app.main import create_app
from conftest import fake_google, make_settings


def test_dev_login_and_me(client):
    assert client.get("/api/me").json() == {"user": None}
    r = client.post("/api/auth/dev", json={"name": "Dana"})
    assert r.status_code == 200 and r.json()["user"]["name"] == "Dana"
    me = client.get("/api/me").json()["user"]
    assert me["name"] == "Dana" and len(me["friendCode"]) == 6
    client.post("/api/auth/logout")
    assert client.get("/api/me").json() == {"user": None}


def test_dev_login_is_off_outside_dev(tmp_path):
    app = create_app(make_settings(tmp_path, dev_login=False), google_verifier=fake_google)
    with TestClient(app) as c:
        assert c.get("/api/auth/config").json()["devLogin"] is False
        assert c.post("/api/auth/dev", json={"name": "x"}).status_code == 404


def test_google_sign_in_same_sub_is_same_user(client):
    a = client.post("/api/auth/google", json={"credential": "sub-1:a@x.com"}).json()["user"]
    client.post("/api/auth/logout")
    b = client.post("/api/auth/google", json={"credential": "sub-1:new@x.com"}).json()["user"]
    assert a["id"] == b["id"] and b["email"] == "new@x.com"


def test_bad_google_token_rejected(client):
    assert client.post("/api/auth/google", json={"credential": "garbage"}).status_code == 401


def test_cross_site_post_refused(client):
    r = client.post("/api/auth/dev", json={"name": "x"}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403


def test_sign_in_required_to_play(client):
    assert client.get("/api/games/dummy-verified/play").status_code == 401
    assert client.post("/api/arcade/dummy-arcade/runs").status_code == 401


def test_session_cookie_is_httponly(client):
    r = client.post("/api/auth/dev", json={"name": "x"})
    assert "httponly" in r.headers["set-cookie"].lower()


@pytest.mark.parametrize("url", [
    "postgresql://u:p@ep-cool-123.us-east-2.aws.neon.tech/westerndle",
    "postgresql://u:p@localhost:5433/westerndle",
    "postgresql://u:p@localhost:5433/noisefloor",
])
def test_dev_refuses_real_looking_databases(url):
    with pytest.raises(UnsafeDatabase):
        Settings(database_url=url, env="dev")


def test_dev_accepts_local_dev_and_test_databases():
    Settings(database_url="postgresql://u:p@localhost:5433/noisefloor_dev", env="dev")
    Settings(database_url="postgres://u:p@127.0.0.1/noisefloor_test", env="test")
    Settings(database_url="sqlite:///x.db", env="dev")


def test_remote_override_still_requires_dev_name():
    Settings(database_url="postgresql://u:p@remote.example/noisefloor_dev", env="dev", allow_remote_db=True)
    with pytest.raises(UnsafeDatabase):
        Settings(database_url="postgresql://u:p@remote.example/westerndle", env="dev", allow_remote_db=True)


def test_prod_cannot_enable_dev_login():
    with pytest.raises(UnsafeDatabase):
        Settings(database_url="postgresql://u:p@h/noisefloor", env="prod", dev_login=True)
