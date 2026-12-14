"""Playing without an account, and what happens to those plays when the person signs in."""

from datetime import UTC, date, datetime, timedelta

import pytest
from conftest import fake_google, make_settings
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings, UnsafeDatabase
from app.db import ArcadeRun, GameSession, LoginSession, Score, User
from app.main import create_app
from tools.prune_guests import prune

DAY = date(2026, 12, 1)


def add_score(app, user_id, game, points, verified, play_key=None, day=DAY):
    with app.state.Session() as s, s.begin():
        s.add(Score(user_id=user_id, game_key=game, play_key=play_key or day.isoformat(), played_on=day, raw=points, points=points, verified=verified))


def scores(app, user_id):
    with app.state.Session() as s:
        return sorted((r.game_key, r.play_key, r.points) for r in s.scalars(select(Score).where(Score.user_id == user_id)))


def test_a_guest_can_play_straight_away(client):
    assert client.get("/api/games/dummy-verified/play").status_code == 401
    g = client.post("/api/auth/guest").json()["user"]
    assert g["isGuest"] is True and g["name"].startswith("Guest ") and g["email"] is None  # no fake email shown
    assert client.get("/api/games/dummy-verified/play").status_code == 200
    assert client.post("/api/arcade/dummy-arcade/runs").status_code == 200
    assert client.get("/api/me").json()["user"]["id"] == g["id"]


def test_asking_again_keeps_the_same_guest(client):
    a = client.post("/api/auth/guest").json()["user"]
    b = client.post("/api/auth/guest").json()["user"]
    assert a["id"] == b["id"]


def test_guests_cannot_use_leagues_or_friends(client):
    client.post("/api/auth/guest")
    assert client.post("/api/leagues", json={"name": "x"}).status_code == 403
    assert client.post("/api/leagues/join", json={"code": "ABCDEF"}).status_code == 403
    assert client.get("/api/leagues").status_code == 403
    assert client.get("/api/friends").status_code == 403
    assert client.post("/api/friends/request", json={"code": "ABCDEF"}).status_code == 403
    assert "account" in client.get("/api/friends").json()["detail"]


def test_a_guest_cannot_be_befriended(client, app):
    guest = client.post("/api/auth/guest").json()["user"]
    client.post("/api/auth/logout")
    client.post("/api/auth/dev", json={"name": "Ann"})
    assert client.post("/api/friends/request", json={"code": guest["friendCode"]}).status_code == 404


def test_guest_creation_is_rate_limited_per_address(tmp_path):
    app = create_app(make_settings(tmp_path, guest_limit_per_hour=3), google_verifier=fake_google)
    with TestClient(app) as c:
        codes = []
        for _ in range(5):
            c.cookies.clear()  # a new browser each time, same address
            codes.append(c.post("/api/auth/guest").status_code)
        assert codes == [200, 200, 200, 429, 429]


def test_guest_who_signs_in_for_the_first_time_keeps_everything(client, app):
    g = client.post("/api/auth/guest").json()["user"]
    add_score(app, g["id"], "dummy-verified", 40, True)
    client.get("/api/games/dummy-verified/play")
    u = client.post("/api/auth/google", json={"credential": "sub-new:new@x.com"}).json()["user"]
    assert u["id"] == g["id"] and u["isGuest"] is False and u["email"] == "new@x.com"  # the guest row became the account
    assert scores(app, u["id"]) == [("dummy-verified", DAY.isoformat(), 40)]
    assert client.get("/api/leagues").status_code == 200  # now a full member


def test_guest_signing_in_to_an_existing_account_merges(client, app):
    first = client.post("/api/auth/google", json={"credential": "sub-ann:ann@x.com"}).json()["user"]
    add_score(app, first["id"], "dummy-verified", 70, True, day=DAY)  # Ann already played this day
    client.post("/api/auth/logout")

    g = client.post("/api/auth/guest").json()["user"]
    add_score(app, g["id"], "dummy-verified", 10, True, day=DAY)                       # same game and day: Ann's stays
    add_score(app, g["id"], "dummy-verified", 55, True, day=DAY + timedelta(days=1))   # new day: moves across
    add_score(app, g["id"], "dummy-arcade", 33, False, play_key="run-1")               # unverified: moves, stays unverified
    with app.state.Session() as s, s.begin():
        s.add(ArcadeRun(user_id=g["id"], game_key="dummy-arcade"))

    back = client.post("/api/auth/google", json={"credential": "sub-ann:ann@x.com"}).json()["user"]
    assert back["id"] == first["id"]
    assert scores(app, first["id"]) == [
        ("dummy-arcade", "run-1", 33),
        ("dummy-verified", DAY.isoformat(), 70),
        ("dummy-verified", (DAY + timedelta(days=1)).isoformat(), 55),
    ]
    with app.state.Session() as s:
        assert s.get(User, g["id"]) is None, "the guest is gone"
        assert s.scalar(select(LoginSession).where(LoginSession.user_id == g["id"])) is None
        assert all(r.user_id == first["id"] for r in s.scalars(select(ArcadeRun)))
        assert not any(r.verified for r in s.scalars(select(Score).where(Score.game_key == "dummy-arcade")))


def test_merge_prefers_a_finished_game_over_an_unfinished_one(client, app):
    first = client.post("/api/auth/google", json={"credential": "sub-ben:ben@x.com"}).json()["user"]
    with app.state.Session() as s, s.begin():
        s.add(GameSession(user_id=first["id"], game_key="dummy-verified", day=DAY, state={"x": 1}, done=False))
    client.post("/api/auth/logout")
    g = client.post("/api/auth/guest").json()["user"]
    with app.state.Session() as s, s.begin():
        s.add(GameSession(user_id=g["id"], game_key="dummy-verified", day=DAY, state={"x": 2}, done=True))
    add_score(app, g["id"], "dummy-verified", 60, True)
    client.post("/api/auth/google", json={"credential": "sub-ben:ben@x.com"})
    with app.state.Session() as s:
        rows = list(s.scalars(select(GameSession).where(GameSession.user_id == first["id"])))
        assert [(r.state, r.done) for r in rows] == [({"x": 2}, True)]
    assert scores(app, first["id"]) == [("dummy-verified", DAY.isoformat(), 60)]


def test_guest_scores_never_reach_a_league(client, app):
    client.post("/api/auth/dev", json={"name": "Ann"})
    code = client.post("/api/leagues", json={"name": "L"}).json()["code"]
    client.post("/api/auth/logout")
    g = client.post("/api/auth/guest").json()["user"]
    add_score(app, g["id"], "dummy-verified", 90, True)
    assert client.post("/api/leagues/join", json={"code": code}).status_code == 403


def test_prune_removes_only_idle_guests(client, app):
    now = datetime.now(UTC)
    old = now - timedelta(days=90)
    with app.state.Session() as s, s.begin():
        def user(tag, guest, created):
            u = User(google_sub=tag, email=f"{tag}@x.test", name=tag, is_guest=guest, created_at=created)
            s.add(u)
            s.flush()
            return u
        idle = user("idle", True, old)
        live = user("live", True, old)
        s.add(LoginSession(token_hash="h1", user_id=live.id, expires_at=now + timedelta(days=5)))
        recent = user("recent", True, old)
        s.add(Score(user_id=recent.id, game_key="g", play_key="p", played_on=now.date(), raw=1, points=1, verified=False, created_at=now))
        new = user("new", True, now)
        member = user("member", False, old)
        s.add(Score(user_id=idle.id, game_key="g", play_key="p", played_on=DAY, raw=1, points=1, verified=False, created_at=old))
        ids = {u.google_sub: u.id for u in (idle, live, recent, new, member)}
    with app.state.Session() as s, s.begin():
        assert prune(s, 60) == 1  # dry run
    with app.state.Session() as s:
        assert s.get(User, ids["idle"]) is not None
    with app.state.Session() as s, s.begin():
        assert prune(s, 60, apply=True) == 1
    with app.state.Session() as s:
        assert s.get(User, ids["idle"]) is None
        assert s.scalar(select(Score).where(Score.user_id == ids["idle"])) is None
        assert all(s.get(User, ids[k]) is not None for k in ("live", "recent", "new", "member"))


# --- production settings ------------------------------------------------------------------------


def test_prod_requires_an_explicit_database_and_secret(monkeypatch):
    monkeypatch.delenv("ARCADIA_DATABASE_URL", raising=False)
    good = "postgresql://u:p@ep-x.neon.tech/arcadia?sslmode=require"
    long = "x" * 40
    with pytest.raises(UnsafeDatabase, match="DATABASE_URL"):
        Settings(env="prod", secret=long)
    monkeypatch.setenv("ARCADIA_DATABASE_URL", good)
    Settings(env="prod", database_url=good, secret=long)
    for bad in ("dev-secret-change-me", "short"):
        with pytest.raises(UnsafeDatabase, match="SECRET"):
            Settings(env="prod", database_url=good, secret=bad)


def test_prod_refuses_westerndles_database():
    with pytest.raises(UnsafeDatabase, match="Westerndle"):
        Settings(env="prod", database_url="postgresql://u:p@ep-x.neon.tech/westerndle", secret="x" * 40)


def test_the_daily_sweep_removes_idle_guests_with_everything_they_own(client, app):
    from app.db import AuditLog, Favorite, Launch, LoginSession, PlaySession
    from app.housekeeping import sweep

    now = datetime.now(UTC)
    old = now - timedelta(days=90)
    with app.state.Session() as s, s.begin():
        idle = User(google_sub="i", email="i@x.test", name="idle", is_guest=True, created_at=old)
        keep = User(google_sub="k", email="k@x.test", name="keep", is_guest=True, created_at=now)
        s.add_all([idle, keep])
        s.flush()
        s.add_all([Favorite(user_id=idle.id, game_key="westerndle"), Launch(user_id=idle.id, game_key="westerndle"),
                   PlaySession(id="s1", code_hash="h" * 64, user_id=idle.id, game_key="westerndle", created_at=old, expires_at=old),
                   LoginSession(token_hash="gone", user_id=keep.id, expires_at=now - timedelta(days=1)),
                   Favorite(user_id=keep.id, game_key="westerndle")])
        keep_id = keep.id
    with app.state.Session() as s, s.begin():
        assert sweep(s, 60) == {"guests": 1, "playSessions": 0, "loginSessions": 1}  # the guest's own session rows went with the guest
    with app.state.Session() as s:
        assert [u.name for u in s.scalars(select(User).where(User.is_guest.is_(True)))] == ["keep"]
        assert s.scalar(select(Favorite.user_id)) == keep_id
        audits = list(s.scalars(select(AuditLog.action)))
        assert audits == ["guests.prune"]  # one summary line, not one per guest


def test_the_sweep_runs_on_a_timer_but_never_in_tests(app, client):
    import asyncio

    from app.housekeeping import run_forever

    assert app.state.settings.housekeeping is False  # tests start no background work
    old = datetime.now(UTC) - timedelta(days=90)
    with app.state.Session() as s, s.begin():
        s.add(User(google_sub="i", email="i@x.test", name="idle", is_guest=True, created_at=old))

    async def go():
        task = asyncio.create_task(run_forever(app, first_in=0, every=3600))
        await asyncio.sleep(1.0)
        task.cancel()

    asyncio.run(go())
    with app.state.Session() as s:
        assert s.scalar(select(User).where(User.name == "idle")) is None
