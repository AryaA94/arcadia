"""XP, levels and achievements: awarded only by server code, from verified results."""

import json
from datetime import timedelta

import pytest
from conftest import ROOT, login, make_settings
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from test_catalog import game_dir
from test_leagues import app_today
from test_partners import app, report, token_for  # noqa: F401  (the partner-keyed app fixture)

from app.db import Score, User, UserAchievement, XpEvent
from app.main import create_app
from app.progress import level_for, xp_for
from app.registry import RegistryError, load_registry


def put(app, name, game, points, *, verified=True, on=None, key=None):
    on = on or app_today()
    with app.state.Session() as s, s.begin():
        u = s.scalar(select(User).where(User.name == name))
        s.add(Score(user_id=u.id, game_key=game, play_key=key or f"{game}-{on}-{points}-{name}", played_on=on, raw=points, points=points, verified=verified, details={}))


def sync(app, name):
    from app.progress import sync_progress

    class R:  # sync only needs the registry from the request
        pass

    r = R()
    r.app = app
    with app.state.Session() as s, s.begin():
        return sync_progress(s, s.scalar(select(User.id).where(User.name == name)), r)


def progress(c):
    return c.get("/api/me/progress").json()


def earned(c):
    return {a["id"] for a in progress(c)["achievements"] if a["earned"]}


@pytest.fixture()
def boss(app, client):
    c = login(app, "Boss")
    yield c
    c.__exit__(None, None, None)


def test_xp_and_level_math():
    assert [xp_for(p) for p in (0, 4, 5, 100)] == [10, 10, 11, 30]
    assert level_for(0) == {"level": 1, "levelStartXp": 0, "nextLevelXp": 100}
    assert level_for(99)["level"] == 1 and level_for(100)["level"] == 2 and level_for(300)["level"] == 3
    assert level_for(300) == {"level": 3, "levelStartXp": 300, "nextLevelXp": 600}


def play_number_hunt(c):
    """Win Number Hunt by bisecting on the server's higher/lower hints. Returns the final response."""
    lo, hi, out = 1, 100, None
    while True:
        mid = (lo + hi) // 2
        out = c.post("/api/games/dummy-verified/act", json={"action": {"value": mid}}).json()
        if out["done"]:
            return out
        hint = next(g["hint"] for g in out["view"]["guesses"] if g["value"] == mid)
        lo, hi = (mid + 1, hi) if hint == "higher" else (lo, mid - 1)


def test_a_verified_play_awards_xp_and_unlocks_achievements_in_the_response(alice):
    out = play_number_hunt(alice)
    assert out["points"] > 0 and out["progress"]["xp"] >= 10
    names = {u["name"] for u in out["progress"]["unlocked"]}
    assert {"First steps", "First hunt"} <= names
    p = progress(alice)
    assert p["eligible"] and p["xp"] == out["progress"]["xp"] and p["level"] == 1
    assert "global:first-steps" in earned(alice) and "dummy-verified:first-hunt" in earned(alice)


def test_nothing_is_awarded_twice(app, alice):
    play_number_hunt(alice)
    before = progress(alice)["xp"]
    assert sync(app, "Alice") == {"xp": 0, "unlocked": [], "revoked": []}
    assert progress(alice)["xp"] == before
    with app.state.Session() as s:
        assert s.scalar(select(func.count()).select_from(UserAchievement)) == len(earned(alice))


def test_unverified_scores_earn_nothing(app, alice):
    put(app, "Alice", "dummy-arcade", 90, verified=False)
    put(app, "Alice", "noise-floor", 100, verified=False)
    p = progress(alice)
    assert p["xp"] == 0 and p["earned"] == 0


def test_guests_earn_nothing_until_they_sign_in_and_then_it_all_counts(app):
    with TestClient(app) as g:
        g.post("/api/auth/guest")
        play_number_hunt(g)
        assert g.get("/api/me/progress").json() == {"eligible": False, "xp": 0, "level": 1, "levelStartXp": 0, "nextLevelXp": 100, "achievements": [], "earned": 0, "total": 0}
        assert g.post("/api/auth/dev", json={"name": "Gina"}).status_code == 200  # the guest becomes this account
        p = g.get("/api/me/progress").json()
        assert p["eligible"] and p["xp"] > 0 and p["earned"] >= 2


def test_there_is_no_way_to_grant_yourself_progress(alice):
    for path in ("/api/me/progress", "/api/me/achievements", "/api/me/xp"):
        for method in ("post", "put", "patch"):
            assert getattr(alice, method)(path, json={"xp": 9999, "achievements": ["global:perfect"]}).status_code in (404, 405)
    assert progress(alice)["xp"] == 0


def test_score_based_and_streak_achievements(app, alice):
    today = app_today()
    for i in range(3):
        put(app, "Alice", "westerndle", 90, on=today - timedelta(days=i))
    got = earned(alice)
    assert {"westerndle:first-guess", "westerndle:sharp", "westerndle:three-days"} <= got
    assert "westerndle:first-try" not in got and "global:perfect" not in got
    put(app, "Alice", "westerndle", 100, on=today - timedelta(days=5))
    got = earned(alice)
    assert {"westerndle:first-try", "global:perfect"} <= got


def test_invalidating_a_score_takes_its_xp_and_achievements_and_restoring_gives_them_back(app, alice, boss):
    put(app, "Alice", "westerndle", 100, key="the-one")
    before = progress(alice)
    assert "global:perfect" in earned(alice) and before["xp"] > 0
    with app.state.Session() as s:
        sid = s.scalar(select(Score.id))
    assert boss.post(f"/api/admin/scores/{sid}/invalidate", json={"reason": "tested cheat"}).status_code == 200
    after = progress(alice)
    assert after["xp"] == 0 and after["earned"] == 0
    with app.state.Session() as s:
        assert s.scalar(select(func.count()).select_from(XpEvent)) == 0
    assert boss.post(f"/api/admin/scores/{sid}/restore").status_code == 200
    assert progress(alice)["xp"] == before["xp"] and earned(alice) == {a["id"] for a in before["achievements"] if a["earned"]}


def test_partner_results_earn_xp_too(app, alice):
    r = report(alice, token_for(alice), raw=7)  # a 1-guess solve is 100 points
    assert r.status_code == 200 and r.json()["points"] == 100
    p = progress(alice)
    assert p["xp"] >= 30 and "westerndle:first-try" in earned(alice)


def test_game_achievement_list_with_real_earn_counts(app, alice, bob, client):
    put(app, "Alice", "dummy-verified", 80)
    put(app, "Bob", "dummy-verified", 20)
    progress(alice), progress(bob)  # results written straight to the database are picked up the first time progress is read
    d = client.get("/api/games/dummy-verified/achievements").json()
    by = {a["id"]: a for a in d["achievements"]}
    assert d["players"] == 2 and by["dummy-verified:first-hunt"]["earnedBy"] == 2 and by["dummy-verified:quick"]["earnedBy"] == 1
    mine = alice.get("/api/games/dummy-verified/achievements").json()["achievements"]
    assert {a["id"] for a in mine if a["earned"]} == {"dummy-verified:first-hunt", "dummy-verified:quick"}
    assert client.get("/api/games/nope/achievements").status_code == 404


def test_deleting_an_account_removes_progress_favorites_and_opens(app, alice):
    play_number_hunt(alice)
    alice.put("/api/favorites/westerndle")
    alice.post("/api/games/westerndle/launch")
    assert alice.post("/api/me/delete", json={"confirm": "DELETE"}).status_code == 200
    with app.state.Session() as s:
        from app.db import Favorite, Launch
        for model in (XpEvent, UserAchievement, Favorite, Launch, Score):
            assert s.scalar(select(func.count()).select_from(model)) == 0, model


def test_a_guest_merging_into_an_account_brings_favorites(app):
    with login(app, "Alice") as a:
        a.put("/api/favorites/westerndle")
        with TestClient(app) as g:
            g.post("/api/auth/guest")
            g.put("/api/favorites/westerndle")
            g.put("/api/favorites/noise-floor")
            g.post("/api/auth/dev", json={"name": "Alice"})  # signing in as Alice merges the guest into her
            favs = sorted(f["key"] for f in g.get("/api/library").json()["favorites"])
            assert favs == ["noise-floor", "westerndle"]


def test_the_export_includes_progress(app, alice):
    play_number_hunt(alice)
    alice.put("/api/favorites/westerndle")
    d = alice.get("/api/me/export").json()
    assert d["xp"] and d["achievements"] and d["favorites"][0]["game"] == "westerndle"


def test_manifest_achievements_are_checked(tmp_path):
    ok = {"id": "a", "name": "A", "description": "B", "xp": 10, "rule": {"type": "plays_at_least", "value": 1}}
    bad = [
        ({"achievements": [{**ok, "rule": {"type": "magic", "value": 1}}]}, "rule's type"),
        ({"achievements": [{**ok, "xp": 101}]}, "xp"),
        ({"achievements": [{**ok, "rule": {"type": "score_at_least", "value": 101}}]}, "value"),
        ({"achievements": [{**ok, "name": ""}]}, "name"),
        ({"achievements": [ok, ok]}, "unique"),
        ({"achievements": [ok]}, "browser game"),  # the game in game_dir() is a sandboxed one
    ]
    for patch, message in bad:
        with pytest.raises(RegistryError, match=message):
            load_registry(game_dir(tmp_path / message[:4], **patch), strict=True)


def test_repo_manifests_load_with_achievements():
    reg = load_registry(ROOT / "games", strict=True)
    assert len(reg.games["westerndle"].achievements) == 5 and not reg.games["noise-floor"].achievements
    json.dumps(reg.games["westerndle"].meta())
    assert make_settings and create_app  # imported for the fixtures above
