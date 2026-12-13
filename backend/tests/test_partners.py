import time
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import select

from app.config import Settings, UnsafeDatabase
from app.db import Score, User
from app.partners import make_token, read_token
from conftest import ROOT, make_settings
from test_leagues import app_today, make_league

KEY = "k" * 32


@pytest.fixture()
def app(tmp_path):
    from app.main import create_app
    from conftest import fake_google
    app = create_app(make_settings(tmp_path, partner_keys={"westerndle": KEY}), google_verifier=fake_google)
    yield app
    if str(app.state.settings.database_url).startswith("postgresql"):
        from app.db import Base
        Base.metadata.drop_all(app.state.engine)


def token_for(alice):
    url = alice.post("/api/games/westerndle/launch").json()["url"]
    return parse_qs(urlsplit(url).query)["arcadia"][0]


def report(c, token, raw=6, day=None, key=KEY, **kw):
    day = (day or app_today()).isoformat()
    return c.post("/api/partner/westerndle/score", json={"token": token, "raw": raw, "playKey": day, **kw},
                  headers={"Authorization": f"Bearer {key}"})


def rows(app):
    with app.state.Session() as s:
        return list(s.scalars(select(Score)))


def test_launch_returns_the_game_address_with_a_token(alice):
    url = alice.post("/api/games/westerndle/launch").json()["url"]
    assert url.startswith("https://westerndle.onrender.com") and "arcadia=" in url


def test_launch_works_for_guests_but_only_for_external_games(app, client):
    assert client.post("/api/auth/guest").status_code == 200
    assert client.post("/api/games/westerndle/launch").status_code == 200
    assert client.post("/api/games/dummy-arcade/launch").status_code == 404
    assert client.post("/api/games/dummy-verified/launch").status_code == 404


def test_launch_needs_a_player(app):
    from fastapi.testclient import TestClient
    with TestClient(app) as c:
        assert c.post("/api/games/westerndle/launch").status_code == 401


def test_a_finished_game_becomes_a_verified_score(app, alice):
    r = report(alice.__class__(app), token_for(alice), raw=6, details={"puzzle": 104})
    assert r.status_code == 200 and r.json() == {"accepted": True, "points": round(6 / 7 * 100), "duplicate": False}
    (row,) = rows(app)
    assert row.game_key == "westerndle" and row.verified and row.raw == 6 and row.play_key == app_today().isoformat()
    status = {g["key"]: g for g in alice.get("/api/games").json()["games"]}["westerndle"]["status"]
    assert status["state"] == "done" and status["points"] == 86


def test_reporting_twice_keeps_the_first_result(app, alice):
    t = token_for(alice)
    c = alice.__class__(app)
    report(c, t, raw=6)
    again = report(c, t, raw=1)
    assert again.status_code == 200 and again.json()["duplicate"] is True and again.json()["points"] == 86
    assert len(rows(app)) == 1


def test_partner_scores_count_in_leagues(app, alice, bob):
    lg = make_league(alice)
    bob.post("/api/leagues/join", json={"code": lg["code"]})
    c = alice.__class__(app)
    report(c, token_for(alice), raw=7)
    report(c, token_for(bob), raw=3)
    board = alice.get(f"/api/leagues/{lg['id']}").json()
    assert [(m["name"], m["points"]) for m in board["standings"]][:2] == [("Alice", 100), ("Bob", 43)]


@pytest.mark.parametrize("key", ["", "wrong", "k" * 31])
def test_the_partner_key_is_required(app, alice, key):
    c = alice.__class__(app)
    assert report(c, token_for(alice), key=key).status_code == 401
    assert rows(app) == []


def test_no_key_configured_means_no_scores(tmp_path):
    from fastapi.testclient import TestClient
    from app.main import create_app
    app = create_app(make_settings(tmp_path))
    with TestClient(app) as c:
        c.post("/api/auth/dev", json={"name": "A"})
        t = parse_qs(urlsplit(c.post("/api/games/westerndle/launch").json()["url"]).query)["arcadia"][0]
        assert report(c, t, key="").status_code == 401
        assert report(c, t, key="anything-at-all-anything-at-all").status_code == 401


def test_bad_tokens_are_refused(app, alice):
    c = alice.__class__(app)
    t = token_for(alice)
    secret = app.state.settings.secret
    for bad in ("", "x", t + "x", t[:-2] + "AA", make_token("other-secret-other-secret-other", 1, "westerndle"),
                make_token(secret, 1, "noise-floor")):
        assert report(c, bad).status_code == 400, bad
    expired = make_token(secret, 1, "westerndle", now=time.time() - 40 * 3600)
    assert report(c, expired).status_code == 400
    assert make_token(secret, 5, "westerndle") and read_token(secret, make_token(secret, 5, "westerndle"), "westerndle") == 5
    assert rows(app) == []


def test_a_token_for_a_missing_player_is_refused(app, alice):
    c = alice.__class__(app)
    assert report(c, make_token(app.state.settings.secret, 99999, "westerndle")).status_code == 400


def test_scores_must_be_in_range_and_for_an_open_day(app, alice):
    c = alice.__class__(app)
    t = token_for(alice)
    assert report(c, t, raw=8).status_code == 400
    assert report(c, t, raw=-1).status_code == 400
    assert report(c, t, day=app_today() + timedelta(days=1)).status_code == 400
    assert report(c, t, day=app_today() - timedelta(days=2)).status_code == 400
    assert c.post("/api/partner/westerndle/score", json={"token": t, "raw": 3, "playKey": "tomorrow"}, headers={"Authorization": f"Bearer {KEY}"}).status_code == 400
    assert rows(app) == []
    assert report(c, t, day=app_today() - timedelta(days=1)).status_code == 200  # the previous day is still open (late finish)


def test_the_score_endpoint_only_serves_external_games(app, alice):
    c = alice.__class__(app)
    r = c.post("/api/partner/dummy-verified/score", json={"token": "x", "raw": 1, "playKey": "2026-01-01"}, headers={"Authorization": f"Bearer {KEY}"})
    assert r.status_code == 404


def test_short_partner_keys_stop_the_server(tmp_path):
    with pytest.raises(UnsafeDatabase, match="too short"):
        Settings(database_url=f"sqlite:///{tmp_path}/x.db", env="test", partner_keys={"westerndle": "short"})


def test_partner_keys_are_read_from_the_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("ARCADIA_PARTNER_KEY_NOISE_FLOOR", "n" * 30)
    s = Settings(database_url=f"sqlite:///{tmp_path}/x.db", env="test")
    assert s.partner_keys == {"noise-floor": "n" * 30}
